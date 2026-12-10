//! Configurações do app em JSON na pasta de configuração do usuário.
use serde::{Deserialize, Serialize};
use std::{
    fs, io,
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{AppHandle, Manager};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    /// Último perfil escolhido na tela principal.
    pub quality_height: u32,
    pub quality_fps: u32,
    /// O usuário escolheu o FPS no seletor; sem isso, PC sem NVENC começa em 30 FPS.
    pub quality_fps_chosen: bool,
    /// Contorno para freezes no decoder acelerado do WebView2. Requer reinício.
    pub software_video_decode: bool,
    pub tray_notice_seen: bool,
    #[serde(default)]
    pub ultra_enabled: bool,
    #[serde(default)]
    pub av1_enabled: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            quality_height: 1080,
            quality_fps: 60,
            quality_fps_chosen: false,
            software_video_decode: false,
            tray_notice_seen: false,
            ultra_enabled: false,
            av1_enabled: false,
        }
    }
}

fn path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("pasta de configuração indisponível: {e}"))?;
    fs::create_dir_all(&dir)
        .map_err(|e| format!("não foi possível criar {}: {e}", dir.display()))?;
    Ok(dir.join("settings.json"))
}

pub fn load(app: &AppHandle) -> Settings {
    path(app)
        .ok()
        .and_then(|p| read_file(&p).ok())
        .unwrap_or_default()
}

fn read_file(path: &Path) -> io::Result<Settings> {
    match fs::read(path) {
        Ok(bytes) => Ok(serde_json::from_slice(&bytes).unwrap_or_default()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(Settings::default()),
        Err(e) => Err(e),
    }
}

pub fn update(app: &AppHandle, edit: impl FnOnce(&mut Settings)) -> Result<(), String> {
    update_file(&path(app)?, edit).map_err(|e| format!("falha ao atualizar configurações: {e}"))
}

fn update_file(path: &Path, edit: impl FnOnce(&mut Settings)) -> io::Result<()> {
    static WRITER: Mutex<()> = Mutex::new(());
    let _guard = WRITER.lock().unwrap_or_else(|e| e.into_inner());
    let mut settings = read_file(path)?;
    edit(&mut settings);
    let mut tmp =
        tempfile::NamedTempFile::new_in(path.parent().ok_or(io::ErrorKind::InvalidInput)?)?;
    serde_json::to_writer_pretty(tmp.as_file_mut(), &settings)?;
    tmp.persist(path)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn concurrent_preference_changes_keep_each_field() -> io::Result<()> {
        let directory = tempfile::tempdir()?;
        let path = directory.path().join("settings.json");
        fs::write(&path, br#"{"quality_height":720}"#)?;
        std::thread::scope(|scope| -> io::Result<()> {
            let codec = scope.spawn(|| update_file(&path, |saved| saved.av1_enabled = true));
            update_file(&path, |saved| saved.software_video_decode = true)?;
            codec
                .join()
                .map_err(|_| io::Error::other("thread de teste interrompida"))?
        })?;
        let saved: Settings = serde_json::from_slice(&fs::read(&path)?)?;
        assert!(saved.av1_enabled && saved.software_video_decode);
        assert_eq!(saved.quality_height, 720);
        Ok(())
    }

    #[test]
    fn existing_preferences_keep_hardware_decode_until_opt_in() -> Result<(), serde_json::Error> {
        let old: Settings = serde_json::from_str(r#"{"quality_height":720,"quality_fps":30}"#)?;
        assert!(!old.software_video_decode);
        assert!(!old.ultra_enabled);
        assert!(!old.av1_enabled);
        // O 60 FPS salvo por versões anteriores era só o último usado, não escolha explícita.
        assert!(!old.quality_fps_chosen);
        assert_eq!((old.quality_height, old.quality_fps), (720, 30));
        let enabled = Settings {
            software_video_decode: true,
            ultra_enabled: true,
            av1_enabled: true,
            ..old
        };
        let restored: Settings = serde_json::from_slice(&serde_json::to_vec(&enabled)?)?;
        assert!(restored.software_video_decode);
        assert!(restored.ultra_enabled);
        assert!(restored.av1_enabled);
        assert_eq!((restored.quality_height, restored.quality_fps), (720, 30));
        Ok(())
    }
}
