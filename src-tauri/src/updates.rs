use std::{sync::Mutex, time::Duration};
use tauri::{AppHandle, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};

const RELEASE_PREFIX: &str = "https://github.com/Chikomago/Annotate/releases/";
const UPDATE_MANIFEST: &str = "https://github.com/Chikomago/Annotate/releases/latest/download/latest.json";

fn mirror_prefix(value: &str) -> Result<Option<String>, String> {
    let value = value.trim();
    if value.is_empty() {
        return Ok(None);
    }
    let error = "请输入 HTTPS 镜像前缀，例如 https://mirror.example.com";
    let url = tauri::Url::parse(value).map_err(|_| error)?;
    if url.scheme() != "https" || url.host_str().is_none() || !url.username().is_empty()
        || url.password().is_some() || url.query().is_some() || url.fragment().is_some()
    {
        return Err(error.into());
    }
    Ok(Some(url.as_str().trim_end_matches('/').to_owned()))
}

fn mirrored_url(prefix: &str, target: &str) -> Result<tauri::Url, String> {
    tauri::Url::parse(&format!("{prefix}/{target}")).map_err(|error| error.to_string())
}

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

pub async fn check_for_update_direct(app: &AppHandle, prefix: &str) -> Result<serde_json::Value, String> {
    let pending = app.state::<PendingUpdate>();
    pending.pending.lock().map_err(|e| e.to_string())?.take();
    let prefix = mirror_prefix(prefix)?;
    let mut builder = app.updater_builder().timeout(Duration::from_secs(20));
    if let Some(prefix) = &prefix {
        builder = builder.endpoints(vec![mirrored_url(prefix, UPDATE_MANIFEST)?])
            .map_err(|error| error.to_string())?;
    }
    let mut update = builder.build().map_err(|error| error.to_string())?
        .check().await.map_err(|error| error.to_string())?;
    if let Some(item) = &mut update {
        item.timeout = None;
    }
    if let (Some(prefix), Some(item)) = (&prefix, &mut update) {
        let download = item.download_url.as_str();
        if download.to_ascii_lowercase().starts_with(&RELEASE_PREFIX.to_ascii_lowercase()) {
            item.download_url = mirrored_url(prefix, download)?;
        } else if !download.starts_with(&format!("{prefix}/")) {
            return Err("镜像返回的安装包地址与更新通道不匹配".into());
        }
    }
    let result = serde_json::json!({
        "version": update.as_ref().map(|item| &item.version),
        "notes": update.as_ref().and_then(|item| item.body.as_deref()),
    });
    *pending.pending.lock().map_err(|e| e.to_string())? = update;
    Ok(result)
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

#[cfg(test)]
mod tests {
    use super::{mirror_prefix, mirrored_url, UPDATE_MANIFEST};

    #[test]
    fn mirror_prefix_wraps_the_complete_upstream_url() {
        let prefix = mirror_prefix(" https://mirror.example.com/proxy/ ").unwrap().unwrap();
        assert_eq!(
            mirrored_url(&prefix, UPDATE_MANIFEST).unwrap().as_str(),
            "https://mirror.example.com/proxy/https://github.com/Chikomago/Annotate/releases/latest/download/latest.json"
        );
    }

    #[test]
    fn mirror_prefix_defaults_to_github_and_rejects_ambiguous_urls() {
        assert_eq!(mirror_prefix(" ").unwrap(), None);
        for value in [
            "http://mirror.example.com",
            "https://user@mirror.example.com",
            "https://mirror.example.com/?url=",
            "https://mirror.example.com/#proxy",
        ] {
            assert!(mirror_prefix(value).is_err(), "{value}");
        }
    }
}
