use tauri::{AppHandle, Builder, Emitter, Manager, Wry};
use tauri_plugin_global_shortcut::{Shortcut, ShortcutState};

const ACTIONS: [(&str, &str); 3] = [
    ("pause", "Pausar e voltar a imagem"),
    ("audio", "Ligar e desligar o som do jogo"),
    ("end", "Encerrar a live"),
];

#[derive(Default)]
pub struct Shortcuts {
    native: std::sync::Mutex<[Option<Shortcut>; 3]>,
    #[cfg(target_os = "linux")]
    portal: tokio::sync::Mutex<Option<tokio::sync::oneshot::Sender<()>>>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum BindingState {
    Registered,
    InUse,
    Refused,
    Unavailable,
}

fn wayland() -> bool {
    cfg!(target_os = "linux")
        && std::env::var("XDG_SESSION_TYPE").is_ok_and(|kind| kind == "wayland")
}

pub fn install(builder: Builder<Wry>) -> Builder<Wry> {
    let builder = builder.manage(Shortcuts::default());
    if wayland() {
        builder
    } else {
        builder.plugin(tauri_plugin_global_shortcut::Builder::new().build())
    }
}

#[tauri::command]
pub async fn shortcut_platform(app: AppHandle) -> &'static str {
    if !wayland() {
        return if app
            .try_state::<tauri_plugin_global_shortcut::GlobalShortcut<Wry>>()
            .is_some()
        {
            "native"
        } else {
            "unavailable"
        };
    }
    #[cfg(target_os = "linux")]
    if ashpd::desktop::global_shortcuts::GlobalShortcuts::new()
        .await
        .is_ok()
    {
        return "portal";
    }
    "unavailable"
}

#[tauri::command]
pub fn desktop_name() -> Option<String> {
    let raw = std::env::var("XDG_CURRENT_DESKTOP").ok()?;
    let first = raw.split(':').next()?.trim();
    if first.is_empty() {
        return None;
    }
    Some(if first == "KDE" {
        "KDE Plasma".to_string()
    } else {
        first.to_string()
    })
}

fn emit(app: &AppHandle, action: &str) {
    let _ = app.emit_to("main", "live-shortcut", action);
}

#[tauri::command]
pub async fn configure_live_shortcuts(app: AppHandle, bindings: [String; 3]) -> [BindingState; 3] {
    #[cfg(target_os = "linux")]
    if wayland() {
        return bind_portal(app, bindings).await;
    }
    let Some(manager) = app.try_state::<tauri_plugin_global_shortcut::GlobalShortcut<Wry>>() else {
        return [BindingState::Unavailable; 3];
    };
    let shortcuts = app.state::<Shortcuts>();
    let Ok(mut current) = shortcuts.native.lock() else {
        return [BindingState::Unavailable; 3];
    };
    std::array::from_fn(|index| {
        let Ok(new) = bindings[index].parse::<Shortcut>() else {
            return BindingState::Refused;
        };
        if new.mods.is_empty() {
            return BindingState::Refused;
        }
        if current[index] == Some(new) {
            return BindingState::Registered;
        }
        if current.contains(&Some(new)) {
            return BindingState::InUse;
        }
        match manager.on_shortcut(new, move |app, _, event| {
            if event.state() == ShortcutState::Pressed {
                emit(app, ACTIONS[index].0);
            }
        }) {
            Ok(()) => {
                if let Some(old) = current[index]
                    && let Err(error) = manager.unregister(old)
                {
                    let _ = manager.unregister(new);
                    tracing::warn!(%error, "falha ao substituir atalho");
                    return BindingState::Refused;
                }
                current[index] = Some(new);
                BindingState::Registered
            }
            Err(error) => {
                tracing::debug!(%error, "atalho recusado");
                let reason = error.to_string().to_ascii_lowercase();
                if reason.contains("already") || reason.contains("register hotkey") {
                    BindingState::InUse
                } else {
                    BindingState::Refused
                }
            }
        }
    })
}

#[cfg(any(target_os = "linux", test))]
fn portal_binding_states(granted: impl Fn(&str) -> bool) -> [BindingState; 3] {
    let state = if ACTIONS.iter().all(|(id, _)| granted(id)) {
        BindingState::Registered
    } else {
        BindingState::Refused
    };
    [state; ACTIONS.len()]
}

#[cfg(target_os = "linux")]
async fn bind_portal(app: AppHandle, bindings: [String; 3]) -> [BindingState; 3] {
    use ashpd::desktop::global_shortcuts::{GlobalShortcuts, NewShortcut};
    use futures_util::StreamExt;

    let state = app.state::<Shortcuts>();
    let mut previous = state.portal.lock().await;
    let Ok(portal) = GlobalShortcuts::new().await else {
        return [BindingState::Unavailable; 3];
    };
    let Ok(session) = portal.create_session().await else {
        return [BindingState::Unavailable; 3];
    };
    let shortcuts = ACTIONS
        .iter()
        .zip(&bindings)
        .map(|((id, name), keys)| {
            let trigger = keys
                .replace("Ctrl+", "CTRL+")
                .replace("Shift+", "SHIFT+")
                .replace("Alt+", "ALT+")
                .replace("Super+", "LOGO+");
            NewShortcut::new(*id, *name).preferred_trigger(Some(trigger.as_str()))
        })
        .collect::<Vec<_>>();
    let response = match portal
        .bind_shortcuts(&session, &shortcuts, None)
        .await
        .and_then(|request| request.response())
    {
        Ok(response) => response,
        Err(error) => {
            let _ = session.close().await;
            tracing::debug!(%error, "portal de atalhos recusou o registro");
            return [BindingState::Refused; 3];
        }
    };
    let result = portal_binding_states(|id| {
        response
            .shortcuts()
            .iter()
            .any(|shortcut| shortcut.id() == id)
    });
    if result[0] != BindingState::Registered {
        let _ = session.close().await;
        return result;
    }
    // ashpd serializa a sessão como o caminho usado nos sinais do portal.
    let path = serde_json::to_value(&session)
        .ok()
        .and_then(|value| value.as_str().map(str::to_owned));
    let Some(path) = path else {
        let _ = session.close().await;
        return [BindingState::Unavailable; 3];
    };
    let (stop, mut stopped) = tokio::sync::oneshot::channel();
    if let Some(old) = previous.replace(stop) {
        let _ = old.send(());
    }
    drop(previous);
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Ok(activations) = portal.receive_activated().await {
            futures_util::pin_mut!(activations);
            loop {
                tokio::select! {
                    _ = &mut stopped => break,
                    event = activations.next() => {
                        let Some(event) = event else { break };
                        if event.session_handle().as_str() == path {
                            emit(&handle, event.shortcut_id());
                        }
                    }
                }
            }
        }
        let _ = session.close().await;
    });
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn partial_portal_candidate_is_refused_and_full_candidate_is_accepted() {
        assert_eq!(
            portal_binding_states(|id| matches!(id, "pause" | "audio")),
            [BindingState::Refused; 3]
        );
        assert_eq!(
            portal_binding_states(|_| true),
            [BindingState::Registered; 3]
        );
    }
}
