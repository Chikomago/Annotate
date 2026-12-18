#[tauri::command]
pub(crate) async fn anno_vault_touch_id(
    window: tauri::WebviewWindow,
    public_key: String,
    create: bool,
) -> Result<String, String> {
    let url = window.url().map_err(|error| error.to_string())?;
    if window.label() != "main"
        || url.scheme() != "http"
        || url.host_str() != Some("127.0.0.1")
        || url.port() != Some(super::PORT)
    {
        return Err("请从 Anno 桌面版打开密码本".into());
    }
    if public_key.len() > 512 || public_key.is_empty() {
        return Err("密码本密钥请求无效".into());
    }
    #[cfg(target_os = "macos")]
    {
        use tauri::Manager;
        let key_path = window
            .app_handle()
            .path()
            .data_dir()
            .map_err(|error| error.to_string())?
            .join("Annotate")
            .join("vault-enclave-key-v1");
        tauri::async_runtime::spawn_blocking(move || {
            use std::ffi::{CStr, CString};
            extern "C" {
                fn anno_vault_touch_id(
                    public_key: *const libc::c_char,
                    key_path: *const libc::c_char,
                    create: bool,
                ) -> *mut libc::c_char;
            }
            let public_key = CString::new(public_key).map_err(|_| "密码本密钥请求无效")?;
            use std::os::unix::ffi::OsStrExt;
            let key_path =
                CString::new(key_path.as_os_str().as_bytes()).map_err(|_| "密码本路径无效")?;
            let result =
                unsafe { anno_vault_touch_id(public_key.as_ptr(), key_path.as_ptr(), create) };
            if result.is_null() {
                return Err("无法访问密码本钥匙串".into());
            }
            let value = unsafe { CStr::from_ptr(result).to_string_lossy().into_owned() };
            unsafe { libc::free(result.cast()) };
            match value.strip_prefix("error:") {
                Some(error) => Err(error.into()),
                None => Ok(value),
            }
        })
        .await
        .map_err(|error| error.to_string())?
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = create;
        Err("此设备不支持 Touch ID".into())
    }
}

#[tauri::command]
pub(crate) async fn anno_vault_forget_device_key(
    window: tauri::WebviewWindow,
) -> Result<(), String> {
    let url = window.url().map_err(|error| error.to_string())?;
    if window.label() != "main"
        || url.scheme() != "http"
        || url.host_str() != Some("127.0.0.1")
        || url.port() != Some(super::PORT)
    {
        return Err("请从 Anno 桌面版打开密码本".into());
    }
    #[cfg(target_os = "macos")]
    {
        use tauri::Manager;
        let key_path = window
            .app_handle()
            .path()
            .data_dir()
            .map_err(|error| error.to_string())?
            .join("Annotate")
            .join("vault-enclave-key-v1");
        tauri::async_runtime::spawn_blocking(move || {
            extern "C" {
                fn anno_vault_forget_device_key() -> bool;
            }
            match std::fs::remove_file(key_path) {
                Ok(()) => {}
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(error) => return Err(error.to_string()),
            }
            if unsafe { anno_vault_forget_device_key() } {
                Ok(())
            } else {
                Err("无法清理旧设备密钥".into())
            }
        })
        .await
        .map_err(|error| error.to_string())?
    }
    #[cfg(not(target_os = "macos"))]
    Ok(())
}
