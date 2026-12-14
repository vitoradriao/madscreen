mod engine;
mod foreground;
#[cfg(windows)]
mod foreground_sys;
#[cfg(any(windows, test))]
mod migration;
mod miniplayer;
mod renderer_recovery;
#[cfg(windows)]
#[allow(unsafe_code)]
mod renderer_recovery_sys;
mod settings;
#[cfg(any(windows, target_os = "linux"))]
mod shortcuts;
mod sources;
mod tray;
#[cfg(windows)]
mod video_playout;
mod window_guard;

use engine::{Engine, ShareState};
use madscreen_audio::AudioApp;
use madscreen_ipc::{
    AudioRequest, CloudflareTarget, EncoderLimits, OutputOption, Quality, SourceList, SourceSpec,
    StartRequest, resolution,
};
use settings::Settings;
use tauri::{AppHandle, Manager, State, WindowEvent};

/// Mesmos argumentos WebView2 do `main` no Windows; janelas secundárias precisam coincidir.
#[cfg(windows)]
pub(crate) struct WebviewBrowserArgs(pub(crate) String);

#[tauri::command]
fn take_renderer_recovery(
    window: tauri::WebviewWindow,
    app: AppHandle,
    recovery: State<'_, renderer_recovery::RendererRecovery>,
) -> bool {
    if window.label() != "main" || !recovery.take() {
        return false;
    }
    miniplayer::destroy_all(&app);
    true
}

#[tauri::command]
fn get_state(engine: State<'_, Engine>) -> ShareState {
    engine.snapshot()
}

#[tauri::command]
fn get_publisher_diagnostics(
    app: AppHandle,
    engine: State<'_, Engine>,
) -> madscreen_ipc::diagnostics::PublisherReport {
    engine.publisher_diagnostics(app.package_info().version.to_string())
}

#[tauri::command]
fn get_settings(app: AppHandle) -> Settings {
    settings::load(&app)
}

#[tauri::command]
fn hide_to_tray(app: AppHandle) -> Result<(), String> {
    settings::update(&app, |s| s.tray_notice_seen = true)?;
    if let Some(window) = app.get_webview_window("main") {
        if tray::available(&app) {
            window.hide()
        } else {
            window.minimize()
        }
        .map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn set_software_video_decode(app: AppHandle, enabled: bool) -> Result<(), String> {
    settings::update(&app, |s| s.software_video_decode = enabled)
}

/// O updater encerra o processo diretamente no Windows; libere o sidecar antes.
#[tauri::command]
async fn prepare_update_install(app: AppHandle, engine: State<'_, Engine>) -> Result<(), String> {
    let engine = engine.inner().clone();
    tauri::async_runtime::spawn_blocking(move || engine.prepare_update(&app))
        .await
        .map_err(|error| format!("falha ao encerrar o compartilhamento: {error}"))
}

#[tauri::command]
fn set_av1_enabled(app: AppHandle, enabled: bool) -> Result<(), String> {
    settings::update(&app, |s| s.av1_enabled = enabled)
}

/// Compartilha pelo SFU da Cloudflare (Worker de sinalizaÃ§Ã£o). `url`/`token` vÃªm da sessÃ£o do
/// app; sem eles o engine lÃª `MADSCREEN_CF_URL`/`MADSCREEN_CF_TOKEN` do ambiente ou do
/// `server.env`. O token nunca Ã© gravado nem logado aqui.
#[allow(clippy::too_many_arguments)]
fn build_cloudflare_start_request(
    height: u32,
    fps: u32,
    source: Option<SourceSpec>,
    url: Option<String>,
    token: Option<String>,
    audio: Option<AudioRequest>,
    channel_id: Option<String>,
    direct_session_id: Option<String>,
    ultra: Option<bool>,
    av1: Option<bool>,
    measured_upload_bps: Option<u32>,
) -> StartRequest {
    StartRequest {
        source: source.unwrap_or(SourceSpec::Picker),
        quality: Quality { height, fps },
        bitrate_bps: None,
        measured_upload_bps,
        livekit: None,
        cloudflare: Some(CloudflareTarget {
            url,
            token,
            channel_id,
            direct_session_id,
            profile_level_id: None,
        }),
        audio: audio.map(with_own_process),
        ultra: ultra == Some(true),
        av1: av1 == Some(true),
    }
}

#[tauri::command]
// Cada argumento é um campo nomeado da chamada vinda do frontend.
#[allow(clippy::too_many_arguments)]
fn start_share_cloudflare(
    app: AppHandle,
    engine: State<'_, Engine>,
    height: u32,
    fps: u32,
    source: Option<SourceSpec>,
    url: Option<String>,
    token: Option<String>,
    audio: Option<AudioRequest>,
    channel_id: Option<String>,
    direct_session_id: Option<String>,
    selection_id: Option<u64>,
    fps_chosen: Option<bool>,
    ultra: Option<bool>,
    av1: Option<bool>,
    measured_upload_bps: Option<u32>,
) -> Result<(), String> {
    window_guard::validate(&app, &source, selection_id)?;
    let _ = settings::update(&app, |saved| {
        saved.quality_height = height;
        saved.quality_fps = fps;
        saved.quality_fps_chosen |= fps_chosen == Some(true);
        saved.ultra_enabled = ultra.unwrap_or(false);
    });
    engine.start(
        &app,
        build_cloudflare_start_request(
            height,
            fps,
            source,
            url,
            token,
            audio,
            channel_id,
            direct_session_id,
            ultra,
            av1,
            measured_upload_bps,
        ),
    )
}

/// Aplica qualidade/fonte no canal da sessão atual; cancelar ou sair impede reinício tardio.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn change_share(
    app: AppHandle,
    engine: State<'_, Engine>,
    height: u32,
    fps: u32,
    source: Option<SourceSpec>,
    audio: Option<AudioRequest>,
    selection_id: Option<u64>,
    fps_chosen: Option<bool>,
) -> Result<(), String> {
    window_guard::validate(&app, &source, selection_id)?;
    let engine = engine.inner().clone();
    let operation_app = app.clone();
    let applied = tauri::async_runtime::spawn_blocking(move || {
        engine.change(
            &operation_app,
            Quality { height, fps },
            source,
            audio.map(with_own_process),
        )
    })
    .await
    .map_err(|error| format!("falha ao alterar o compartilhamento: {error}"))??;
    if applied {
        let _ = settings::update(&app, |saved| {
            saved.quality_height = height;
            saved.quality_fps = fps;
            saved.quality_fps_chosen |= fps_chosen == Some(true);
        });
    }
    Ok(())
}

/// O som do PC todo nunca inclui o prÃ³prio madscreen (evita eco com o que ele reproduz).
fn with_own_process(mut audio: AudioRequest) -> AudioRequest {
    audio.exclude_pid = Some(std::process::id());
    audio
}

/// Aplicativos que estÃ£o tocando (ou tocaram) som, sem o prÃ³prio madscreen, para o seletor de Ã¡udio.
#[tauri::command]
async fn list_audio_apps() -> Result<Vec<AudioApp>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        madscreen_audio::list_audio_apps(Some(std::process::id())).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("falha interna: {e}"))?
}

/// Janelas e monitores capturÃ¡veis, com Ã­cone e miniatura, para o seletor do app.
#[tauri::command]
async fn list_sources(app: AppHandle) -> Result<SourceList, String> {
    window_guard::synchronize(&app)?;
    let guards = app.state::<window_guard::WindowGuard>().inner().clone();
    let epoch = guards
        .0
        .lock()
        .map_err(|_| "Não foi possível conferir as janelas.")?
        .epoch();
    let mut list = sources::list().await?;
    window_guard::synchronize(&app)?;
    let mut state = guards
        .0
        .lock()
        .map_err(|_| "Não foi possível conferir as janelas.")?;
    if !state.ready {
        return Err("A lista de janelas mudou ou o observador não iniciou. Atualize a seleção ou use o seletor do Windows.".into());
    }
    list.windows.retain_mut(|window| {
        window.selection_id = state.bind(window.hwnd, epoch);
        window.selection_id.is_some()
    });
    Ok(list)
}

/// Telas e limites do encoder (sem janelas nem miniaturas), para as opÃ§Ãµes de resoluÃ§Ã£o.
#[tauri::command]
async fn list_monitors() -> Result<SourceList, String> {
    sources::list_monitors().await
}

/// OpÃ§Ãµes de resoluÃ§Ã£o para uma fonte: sÃ³ as que cabem nela (sem ampliar), com as dimensÃµes reais
/// de saÃ­da (proporÃ§Ã£o mantida, reduzidas se passarem dos limites do encoder).
#[tauri::command]
fn output_options(
    width: u32,
    height: u32,
    fps: u32,
    limits: Option<EncoderLimits>,
) -> Vec<OutputOption> {
    resolution::output_options((width, height), f64::from(fps), limits.unwrap_or_default())
}

/// Bitrate previsto para a qualidade escolhida, antes de uma live real.
#[tauri::command]
fn estimate_bitrate(width: u32, height: u32, fps: u32) -> u32 {
    madscreen_ipc::resolution::auto_bitrate_bps(width, height, f64::from(fps))
}

#[tauri::command]
fn request_end(app: AppHandle, engine: State<'_, Engine>) {
    engine.request_end(&app);
}
#[tauri::command]
fn cancel_end(app: AppHandle, engine: State<'_, Engine>) {
    engine.cancel_end(&app);
}
#[tauri::command]
fn retry_end(app: AppHandle, engine: State<'_, Engine>) {
    engine.retry_end(&app);
}

#[tauri::command]
fn stop_share(app: AppHandle, engine: State<'_, Engine>) {
    engine.stop(&app);
}

#[tauri::command]
fn set_share_privacy(
    app: AppHandle,
    engine: State<'_, Engine>,
    pause: Option<bool>,
    muted: Option<bool>,
) -> Result<(), String> {
    engine.privacy(&app, pause, muted)
}

#[tauri::command]
fn update_package() -> Option<&'static str> {
    #[cfg(target_os = "linux")]
    {
        if std::env::var_os("APPIMAGE").is_none() {
            if let Ok(exe) = std::env::current_exe() {
                for (program, arg, package) in [("dpkg-query", "-S", "deb"), ("rpm", "-qf", "rpm")]
                {
                    if std::process::Command::new(program)
                        .arg(arg)
                        .arg(&exe)
                        .output()
                        .is_ok_and(|output| output.status.success())
                    {
                        return Some(package);
                    }
                }
            }
            return Some("manual");
        }
    }
    None
}

pub fn run() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()),
        )
        .init();
    let builder = tauri::Builder::default();
    #[cfg(any(windows, target_os = "linux"))]
    let builder = shortcuts::install(builder);
    builder
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            tray::show_main(app);
        }))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_deep_link::init())
        .manage(Engine::default())
        .manage(foreground::Foreground::default())
        .manage(window_guard::WindowGuard::default())
        .manage(miniplayer::MiniPlayer::default())
        .manage(renderer_recovery::RendererRecovery::default())
        .invoke_handler(tauri::generate_handler![
            take_renderer_recovery,
            update_package,
            tray::close_live_controls,
            tray::open_share_from_tray,
            tray::show_live_controls,
            tray::tray_live_action,
            #[cfg(any(windows, target_os = "linux"))]
            shortcuts::configure_live_shortcuts,
            #[cfg(any(windows, target_os = "linux"))]
            shortcuts::shortcut_platform,
            #[cfg(any(windows, target_os = "linux"))]
            shortcuts::desktop_name,
            set_software_video_decode,
            get_state,
            get_publisher_diagnostics,
            get_settings,
            hide_to_tray,
            prepare_update_install,
            set_av1_enabled,
            start_share_cloudflare,
            change_share,
            list_sources,
            list_audio_apps,
            list_monitors,
            output_options,
            estimate_bitrate,
            stop_share,
            request_end,
            cancel_end,
            retry_end,
            set_share_privacy,
            foreground::get_foreground_suggestion,
            miniplayer::prepare_miniplayer,
            miniplayer::control_miniplayer,
        ])
        .setup(|app| {
            #[cfg(windows)]
            migration::migrate(app.handle())?;
            let config = app
                .config()
                .app
                .windows
                .first()
                .ok_or("configuracao da janela principal ausente")?;
            foreground::start(app.handle());
            let builder = tauri::WebviewWindowBuilder::from_config(app.handle(), config)?;
            let popup_app = app.handle().clone();
            let builder = builder.on_new_window(move |url, features| {
                miniplayer::new_window(&popup_app, url, features)
            });
            #[cfg(windows)]
            let builder = {
                let browser_args =
                    video_playout::browser_args(settings::load(app.handle()).software_video_decode);
                app.manage(WebviewBrowserArgs(browser_args.clone()));
                builder.additional_browser_args(&browser_args)
            };
            let window = builder.build()?;
            #[cfg(windows)]
            renderer_recovery_sys::install(
                &window,
                app.state::<renderer_recovery::RendererRecovery>()
                    .inner()
                    .clone(),
            )?;
            #[cfg(target_os = "linux")]
            {
                app.manage(tray::TrayHost::default());
                tray::probe_host(app.handle());
            }
            if let Err(error) = tray::build(app.handle()) {
                tracing::warn!(%error, "bandeja indisponível");
            }
            if std::env::args().any(|arg| arg == "--tray") && tray::available(app.handle()) {
                let _ = window.hide();
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }
            // Fechar envia para a bandeja; minimizar mantém a janela na barra de tarefas.
            // O engine (se ao vivo) segue em outro processo nos dois casos.
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                if settings::load(window.app_handle()).tray_notice_seen {
                    if tray::available(window.app_handle()) {
                        let _ = window.hide();
                    } else {
                        let _ = window.minimize();
                    }
                } else {
                    let _ = tauri::Emitter::emit(
                        window,
                        "tray-close-requested",
                        tray::available(window.app_handle()),
                    );
                }
            }
        })
        .build(tauri::generate_context!())
        .map(|app| {
            app.run(|handle, event| {
                if let tauri::RunEvent::Exit = event {
                    handle.state::<Engine>().shutdown();
                }
            });
        })
        .unwrap_or_else(|e| {
            eprintln!("falha ao iniciar o madscreen: {e}");
            std::process::exit(1);
        });
}

#[cfg(test)]
mod tests {
    use super::build_cloudflare_start_request;

    #[test]
    fn cloudflare_start_request_carries_ultra_only_when_true() {
        for (input, expected) in [(None, false), (Some(false), false), (Some(true), true)] {
            let req = build_cloudflare_start_request(
                1080,
                60,
                None,
                None,
                None,
                None,
                None,
                None,
                input,
                None,
                Some(8_000_000),
            );
            assert_eq!(req.ultra, expected);
            assert_eq!(req.measured_upload_bps, Some(8_000_000));
        }
    }

    #[test]
    fn cloudflare_start_request_carries_av1_only_when_true() {
        for (input, expected) in [(None, false), (Some(false), false), (Some(true), true)] {
            let req = build_cloudflare_start_request(
                1080, 60, None, None, None, None, None, None, None, input, None,
            );
            assert_eq!(req.av1, expected);
        }
    }
}
