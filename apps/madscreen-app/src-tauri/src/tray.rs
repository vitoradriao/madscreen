//! Controles do compartilhamento fora da janela principal.
use crate::engine::{EndingState, Engine, Phase, ShareState};
use madscreen_ipc::privacy::VideoState;
use tauri::{
    AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent,
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem},
    tray::TrayIconBuilder,
};

const TRAY_ID: &str = "main";
const LIVE_CONTROLS: &str = "live-controls";

pub fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
    let state = app.state::<Engine>().snapshot();
    let _ = app.emit_to("main", "share-state", &state);
}

#[tauri::command]
pub fn close_live_controls(app: AppHandle) {
    if let Some(window) = app.get_webview_window(LIVE_CONTROLS) {
        let _ = window.hide();
    }
}

#[tauri::command]
pub fn show_live_controls(app: AppHandle) -> Result<(), String> {
    show_controls(&app, None).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn open_share_from_tray(app: AppHandle) {
    close_live_controls(app.clone());
    show_main(&app);
    let _ = app.emit_to("main", "tray-open-share", ());
}

fn control_action(app: &AppHandle, action: &str) -> Result<(), String> {
    let engine = app.state::<Engine>();
    let state = engine.snapshot();
    match action {
        "pause" => engine.privacy(
            app,
            Some(state.privacy_video != Some(VideoState::Paused)),
            None,
        ),
        "audio" => engine.privacy(app, None, Some(!state.audio_muted)),
        "stop" => {
            match state
                .ending
                .as_ref()
                .map(|ending| (ending.state, ending.deadline_ms))
            {
                Some((EndingState::Ending, Some(_))) => engine.cancel_end(app),
                Some((EndingState::Failed, _)) => engine.retry_end(app),
                _ => engine.request_end(app),
            }
            Ok(())
        }
        _ => Err("Ação indisponível.".into()),
    }
}

#[tauri::command]
pub fn tray_live_action(app: AppHandle, action: String) -> Result<(), String> {
    control_action(&app, &action)
}

fn controls_window(app: &AppHandle) -> tauri::Result<tauri::WebviewWindow> {
    if let Some(window) = app.get_webview_window(LIVE_CONTROLS) {
        return Ok(window);
    }
    let builder =
        WebviewWindowBuilder::new(app, LIVE_CONTROLS, WebviewUrl::App("tray.html".into()))
            .title("Controle da live, madscreen")
            .inner_size(
                if cfg!(windows) { 360. } else { 300. },
                if cfg!(windows) { 416. } else { 360. },
            )
            .decorations(!cfg!(windows))
            .skip_taskbar(cfg!(windows))
            .resizable(false)
            .visible(false);
    #[cfg(windows)]
    let builder = builder.additional_browser_args(&app.state::<crate::WebviewBrowserArgs>().0);
    let window = builder.build()?;
    let handle = window.clone();
    window.on_window_event(move |event| {
        if matches!(event, WindowEvent::Focused(false)) && cfg!(windows) {
            let _ = handle.hide();
        }
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            let _ = handle.hide();
        }
    });
    Ok(window)
}

fn show_controls(
    app: &AppHandle,
    anchor: Option<(tauri::Rect, tauri::PhysicalPosition<f64>)>,
) -> tauri::Result<()> {
    let window = controls_window(app)?;
    if let Some((rect, pointer)) = anchor
        && let Some(monitor) = app.monitor_from_point(pointer.x, pointer.y)?
    {
        let scale = monitor.scale_factor();
        let area = monitor.work_area();
        let corner = rect.position.to_physical::<i32>(scale);
        let icon = rect.size.to_physical::<i32>(scale);
        let panel = window.outer_size()?;
        let width = panel.width as i32;
        let height = panel.height as i32;
        let max_x = area.position.x + (area.size.width as i32 - width).max(0);
        let max_y = area.position.y + (area.size.height as i32 - height).max(0);
        let gap = (8.0 * scale).round() as i32;
        let x = (corner.x + icon.width / 2 - width / 2).clamp(area.position.x, max_x);
        let y = if corner.y >= area.position.y + area.size.height as i32 / 2 {
            corner.y - height - gap
        } else {
            corner.y + icon.height + gap
        }
        .clamp(area.position.y, max_y);
        window.set_position(tauri::PhysicalPosition::new(x, y))?;
    }
    window.unminimize()?;
    window.show()?;
    window.set_focus()?;
    let _ = app.emit_to(
        LIVE_CONTROLS,
        "share-state",
        app.state::<Engine>().snapshot(),
    );
    Ok(())
}

pub fn build(app: &AppHandle) -> tauri::Result<()> {
    let state = MenuItem::with_id(app, "state", "Você não está ao vivo", false, None::<&str>)?;
    let open = MenuItem::with_id(app, "open", "Abrir madscreen", true, None::<&str>)?;
    let panel = MenuItem::with_id(app, "panel", "Abrir controle da live", true, None::<&str>)?;
    let pause = MenuItem::with_id(app, "pause", "Pausar imagem", false, None::<&str>)?;
    let audio = CheckMenuItem::with_id(app, "audio", "Som do jogo", false, false, None::<&str>)?;
    let stop = MenuItem::with_id(app, "stop", "Encerrar live", false, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Sair", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &state,
            &pause,
            &audio,
            &stop,
            &PredefinedMenuItem::separator(app)?,
            &panel,
            &open,
            &quit,
        ],
    )?;
    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("madscreen")
        .menu(&menu)
        .show_menu_on_left_click(!cfg!(windows))
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => show_main(app),
            "panel" => {
                if let Err(error) = show_controls(app, None) {
                    tracing::warn!(%error, "falha ao abrir controle da live");
                    show_main(app);
                }
            }
            action @ ("pause" | "audio" | "stop") => {
                if let Err(error) = control_action(app, action) {
                    tracing::warn!(%error, "ação da bandeja recusada");
                    update(app, &app.state::<Engine>().snapshot());
                }
            }
            "quit" => {
                app.state::<Engine>().shutdown();
                app.exit(0);
            }
            _ => {}
        });
    #[cfg(windows)]
    {
        use tauri::tray::{MouseButton, MouseButtonState, TrayIconEvent};
        builder = builder.on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                rect,
                position,
                ..
            } = event
                && let Err(error) = show_controls(tray.app_handle(), Some((rect, position)))
            {
                tracing::warn!(%error, "falha ao abrir controle da live junto à bandeja");
                show_main(tray.app_handle());
            }
        });
    }
    let base = app
        .default_window_icon()
        .cloned()
        .map(tauri::image::Image::to_owned);
    if let Some(icon) = &base {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    let live = base.as_ref().map(live_icon);
    app.manage(TrayItems {
        state,
        pause,
        audio,
        stop,
        base,
        live,
        showing_live: std::sync::atomic::AtomicBool::new(false),
    });
    Ok(())
}

struct TrayItems {
    state: MenuItem<tauri::Wry>,
    pause: MenuItem<tauri::Wry>,
    audio: CheckMenuItem<tauri::Wry>,
    stop: MenuItem<tauri::Wry>,
    base: Option<tauri::image::Image<'static>>,
    live: Option<tauri::image::Image<'static>>,
    showing_live: std::sync::atomic::AtomicBool,
}

fn live_icon(base: &tauri::image::Image<'_>) -> tauri::image::Image<'static> {
    let (width, height) = (base.width(), base.height());
    let mut pixels = base.rgba().to_vec();
    let radius = (width.min(height) as i32 / 5).max(1);
    let (cx, cy) = (width as i32 - radius, height as i32 - radius);
    for y in (cy - radius).max(0)..height as i32 {
        for x in (cx - radius).max(0)..width as i32 {
            if (x - cx).pow(2) + (y - cy).pow(2) < radius.pow(2) {
                let at = (y as usize * width as usize + x as usize) * 4;
                pixels[at..at + 4].copy_from_slice(&[232, 54, 67, 255]);
            }
        }
    }
    tauri::image::Image::new_owned(pixels, width, height)
}

#[cfg(target_os = "linux")]
#[derive(Default)]
pub struct TrayHost(std::sync::atomic::AtomicBool);

#[cfg(target_os = "linux")]
pub fn probe_host(app: &AppHandle) {
    use ashpd::zbus::{Connection, Proxy};
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let result = async {
            let connection = Connection::session().await?;
            let watcher = Proxy::new(
                &connection,
                "org.kde.StatusNotifierWatcher",
                "/StatusNotifierWatcher",
                "org.kde.StatusNotifierWatcher",
            )
            .await?;
            watcher
                .get_property::<bool>("IsStatusNotifierHostRegistered")
                .await
        }
        .await;
        app.state::<TrayHost>().0.store(
            result.unwrap_or(false),
            std::sync::atomic::Ordering::Relaxed,
        );
    });
}

pub fn available(app: &AppHandle) -> bool {
    let available = app.tray_by_id(TRAY_ID).is_some();
    #[cfg(target_os = "linux")]
    let available = available
        && app
            .state::<TrayHost>()
            .0
            .load(std::sync::atomic::Ordering::Relaxed);
    available
}

pub fn update(app: &AppHandle, state: &ShareState) {
    let active =
        state.changing || matches!(state.phase, Phase::Live | Phase::Starting | Phase::Picking);
    let live = state.phase == Phase::Live && state.publishing;
    let paused = state.privacy_video == Some(VideoState::Paused);
    let tip = match state.phase {
        _ if state.changing => "Aplicando alterações",
        Phase::Live if state.publishing_connected == Some(true) => "Você está ao vivo",
        Phase::Live if !state.publishing => "Captura local",
        Phase::Live => "Reconectando transmissão",
        Phase::Stopping => "Encerrando a live",
        Phase::Idle => "Você não está ao vivo",
        _ => "Iniciando transmissão",
    };
    if let Some(items) = app.try_state::<TrayItems>() {
        let _ = items.state.set_text(tip);
        let retry = state
            .ending
            .as_ref()
            .is_some_and(|e| e.state == EndingState::Failed);
        let cancel = state
            .ending
            .as_ref()
            .is_some_and(|e| e.state == EndingState::Ending && e.deadline_ms.is_some());
        let _ = items.stop.set_enabled(active || retry || cancel);
        let _ = items.stop.set_text(if cancel {
            "Desfazer encerramento"
        } else if retry {
            "Tentar encerrar de novo"
        } else {
            "Encerrar live"
        });
        let _ = items
            .pause
            .set_enabled(live && state.privacy_supported && !state.privacy_pending);
        let _ = items.pause.set_text(if paused {
            "Voltar imagem"
        } else {
            "Pausar imagem"
        });
        let _ = items.audio.set_enabled(
            live && state.audio_active.is_some()
                && state.privacy_supported
                && !state.privacy_pending,
        );
        let _ = items
            .audio
            .set_checked(live && state.audio_active.is_some() && !state.audio_muted);
        if let Some(tray) = app.tray_by_id(TRAY_ID) {
            let _ = tray.set_tooltip(Some(format!("madscreen — {tip}")));
            if items
                .showing_live
                .swap(live, std::sync::atomic::Ordering::Relaxed)
                != live
            {
                let _ = tray.set_icon(if live {
                    items.live.clone()
                } else {
                    items.base.clone()
                });
            }
        }
    }
}
