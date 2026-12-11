use std::sync::Mutex;
use tauri::{AppHandle, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};

#[derive(Default)]
pub struct PendingUpdate {
    pending: Mutex<Option<Update>>,
    progress: Mutex<DownloadProgress>,
}

#[derive(Clone, Copy, Default)]
pub struct DownloadProgress {
    pub downloaded: u64,
    pub total: Option<u64>,
    pub installing: bool,
}

pub fn download_progress(app: &AppHandle) -> Result<DownloadProgress, String> {
    let state = app.state::<PendingUpdate>();
    let progress = *state.progress.lock().map_err(|error| error.to_string())?;
    Ok(progress)
}

pub async fn check_for_update_direct(app: &AppHandle) -> Result<Option<String>, String> {
    let update = app.updater().map_err(|e| e.to_string())?
        .check().await.map_err(|e| e.to_string())?;
    let version = update.as_ref().map(|item| item.version.clone());
    let pending = app.state::<PendingUpdate>();
    *pending.pending.lock().map_err(|e| e.to_string())? = update;
    Ok(version)
}

pub async fn install_update_direct(app: &AppHandle) -> Result<(), String> {
    let pending = app.state::<PendingUpdate>();
    let update = pending.pending.lock().map_err(|e| e.to_string())?
        .take().ok_or("请先检测更新")?;
    let progress = &pending.progress;
    *progress.lock().map_err(|error| error.to_string())? = DownloadProgress::default();
    update.download_and_install(
        |size, total| {
            if let Ok(mut state) = progress.lock() {
                state.downloaded += size as u64;
                state.total = total;
            }
        },
        || {
            if let Ok(mut state) = progress.lock() {
                state.installing = true;
            }
        },
    ).await.map_err(|error| error.to_string())
}
