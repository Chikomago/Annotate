#[path = "../../../src-tauri/src/runtime_bridge.rs"]
mod runtime_bridge;
#[path = "../../../src-tauri/src/updates.rs"]
mod updates;

use std::{
    fs,
    io::{BufRead, BufReader, Write},
    net::TcpStream,
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::Mutex,
};
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_dialog::DialogExt;
use uuid::Uuid;

const PORT: u16 = 45389;

#[path = "../../../src-tauri/src/sticky.rs"]
mod sticky;
use sticky::STICKY_BRIDGE;
type Backend = Mutex<Option<Child>>;

#[derive(Default)]
struct Starting(Mutex<()>);

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(updates::PendingUpdate::default())
        .invoke_handler(tauri::generate_handler![ddas_pick_path, retry_local_service, anno_sync_todo, sticky::anno_sticky])
        .manage(Backend::default())
        .manage(Starting::default())
        .setup(move |app| {
            if let Err(error) = runtime_bridge::start(app.handle().clone(), !cfg!(debug_assertions)) {
                eprintln!("Anno updater startup failed: {error}");
            }
            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("");
            #[cfg(target_os = "macos")]
            let window = window
                .title_bar_style(tauri::TitleBarStyle::Overlay)
                .hidden_title(true)
                .initialization_script("window.__annoTitleOverlay = true;");
            window
                .initialization_script(
                    "window.__annoNativePickPath = (kind, suggestedName) => window.__TAURI_INTERNALS__.invoke('ddas_pick_path', { kind, suggestedName });
                    window.__annoSyncTodo = task => window.__TAURI_INTERNALS__.invoke('anno_sync_todo', { task });",
                )
                .initialization_script(STICKY_BRIDGE)
                .inner_size(1280.0, 882.0)
                .maximized(true)
                .on_navigation(|url| url.scheme() == "tauri"
                    || (url.scheme() == "http" && url.host_str() == Some("127.0.0.1")
                        && url.port() == Some(45389)))
                .build()?;
            Ok(())
        })
        .on_window_event(|window, event| {
            use tauri::{DragDropEvent, WindowEvent};
            let WindowEvent::DragDrop(DragDropEvent::Drop { paths, position, .. }) = event else {
                return;
            };
            let Some(webview) = window.get_webview_window(window.label()) else {
                return;
            };
            // WKWebView supplies NSPoint coordinates in logical points.
            #[cfg(target_os = "macos")]
            let scale = 1.0;
            #[cfg(not(target_os = "macos"))]
            let scale = window.scale_factor().unwrap_or(1.0);
            let detail = serde_json::json!({
                "x": f64::from(position.x) / scale,
                "y": f64::from(position.y) / scale,
                "paths": paths.iter().map(|path| path.to_string_lossy()).collect::<Vec<_>>(),
            });
            let _ = webview.eval(format!(
                "window.dispatchEvent(new CustomEvent('anno-native-file-drop', {{detail:{detail}}}));"
            ));
        })
        .build(tauri::generate_context!())
        .expect("Could not initialize Annotate Tauri")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                if let Ok(mut state) = app.state::<Backend>().lock() {
                    if let Some(mut child) = state.take() {
                        let _ = child.kill();
                        let _ = child.wait();
                    }
                }
            }
        });
}

fn launch_workbench(window: tauri::WebviewWindow) {
    let app = window.app_handle();
    let start = app.state::<Starting>();
    let Ok(_guard) = start.0.try_lock() else {
        return;
    };

    let address = format!("127.0.0.1:{PORT}");
    let occupied = || TcpStream::connect(&address).is_ok();
    let mut attempted = false;
    let result = (|| -> Result<(), Box<dyn std::error::Error>> {
        if occupied() {
            return Err("Local port already in use".into());
        }
        let backend = app.path().resource_dir()?.join("backend");
        let data = app.path().data_dir()?.join("Anno");
        fs::create_dir_all(&data)?;
        let token = Uuid::new_v4().simple().to_string();
        attempted = true;
        start_backend(app, backend, data, &token)?;
        window.navigate(format!("http://{address}/desktop-login?token={token}").parse()?)?;
        Ok(())
    })();
    if let Err(error) = result {
        eprintln!("Anno backend startup failed: {error}");
        if attempted {
            if let Ok(mut state) = app.state::<Backend>().lock() {
                if let Some(mut child) = state.take() {
                    let _ = child.kill();
                    let _ = child.wait();
                }
            }
        }
        let state = if occupied() { "occupied" } else { "failed" };
        let _ = window.eval(format!("showFailure('{state}');"));
    }
}

#[tauri::command]
fn retry_local_service(window: tauri::WebviewWindow) -> Result<(), String> {
    let url = window.url().map_err(|error| error.to_string())?;
    if window.label() != "main" || url.scheme() != "tauri" {
        return Err("请从 Anno 启动页重试".into());
    }
    std::thread::spawn(move || launch_workbench(window));
    Ok(())
}

#[tauri::command]
async fn ddas_pick_path(
    window: tauri::WebviewWindow,
    kind: String,
    suggested_name: Option<String>,
) -> Result<serde_json::Value, String> {
    use serde_json::json;
    let url = window.url().map_err(|error| error.to_string())?;
    if window.label() != "main"
        || url.scheme() != "http"
        || url.host_str() != Some("127.0.0.1")
        || url.port() != Some(45389)
    {
        return Err("请在 Anno 中打开文件选择器".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let dialog = window.dialog().file().set_parent(&window);
        let selected = match kind.as_str() {
            "directory" => dialog.set_title("选择文件夹").blocking_pick_folder(),
            "script-input" => dialog.set_title("选择输入文件").blocking_pick_file(),
            "script-output" => {
                let dialog = dialog.set_title("选择输出文件");
                let dialog = match suggested_name.as_deref() {
                    Some(name) if !name.is_empty() && !name.contains(['/', '\\', ':']) => dialog.set_file_name(name),
                    _ => dialog,
                };
                dialog.blocking_save_file()
            }
            "image_sources" => {
                let files = dialog
                    .set_title("选择图片")
                    .add_filter("图片", &["png", "jpg", "jpeg", "gif"])
                    .blocking_pick_files()
                    .unwrap_or_default();
                let paths: Vec<_> = files
                    .into_iter()
                    .filter_map(|path| path.into_path().ok())
                    .collect();
                return Ok(json!(paths));
            }
            "excel" => dialog
                .set_title("选择配置文件")
                .add_filter("Excel", &["xlsx"])
                .blocking_pick_file(),
            "browser" => {
                let dialog = dialog.set_title("选择 Chrome");
                #[cfg(target_os = "macos")]
                let dialog = dialog.add_filter("应用程序", &["app"]);
                #[cfg(target_os = "windows")]
                let dialog = dialog.add_filter("应用程序", &["exe"]);
                dialog.blocking_pick_file()
            }
            _ => return Err("无法打开这个文件选择器".into()),
        };
        let Some(selected) = selected else {
            return Ok(json!(""));
        };
        let path = selected.into_path().map_err(|error| error.to_string())?;
        #[cfg(target_os = "macos")]
        let path = if kind == "browser" && path.extension().is_some_and(|ext| ext == "app") {
            path.join("Contents/MacOS/Google Chrome")
        } else {
            path
        };
        Ok(json!(path))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn anno_sync_todo(
    window: tauri::WebviewWindow,
    task: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let url = window.url().map_err(|error| error.to_string())?;
    if window.label() != "main"
        || url.scheme() != "http"
        || url.host_str() != Some("127.0.0.1")
        || url.port() != Some(45389)
    {
        return Err("请在 Anno 中使用待办同步".into());
    }
    let id = task
        .get("id")
        .and_then(serde_json::Value::as_str)
        .unwrap_or_default();
    if !id.starts_with("todo_")
        || id.len() > 80
        || !id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
    {
        return Err("待办标识无效".into());
    }
    #[cfg(target_os = "macos")]
    {
        tauri::async_runtime::spawn_blocking(move || macos_sync_todo(task))
            .await
            .map_err(|error| error.to_string())?
    }
    #[cfg(not(target_os = "macos"))]
    Err("此系统暂不支持通知和日历同步".into())
}

#[cfg(target_os = "macos")]
fn macos_sync_todo(task: serde_json::Value) -> Result<serde_json::Value, String> {
    use std::ffi::{c_char, c_void, CStr, CString};
    use std::sync::mpsc::{self, Sender};
    use std::time::Duration;

    extern "C" {
        fn anno_sync_todo(
            payload: *const c_char,
            context: *mut c_void,
            callback: extern "C" fn(*mut c_void, *const c_char),
        );
    }

    extern "C" fn complete(context: *mut c_void, json: *const c_char) {
        // The native bridge calls back once while its response string is alive.
        let sender = unsafe { Box::from_raw(context.cast::<Sender<String>>()) };
        let response = unsafe { CStr::from_ptr(json) }
            .to_string_lossy()
            .into_owned();
        let _ = sender.send(response);
    }

    let payload = CString::new(task.to_string()).map_err(|error| error.to_string())?;
    let (sender, receiver) = mpsc::channel::<String>();
    // Native code copies the payload before returning and owns the callback context.
    unsafe {
        anno_sync_todo(
            payload.as_ptr(),
            Box::into_raw(Box::new(sender)).cast(),
            complete,
        );
    }
    let reply = receiver
        .recv_timeout(Duration::from_secs(180))
        .map_err(|_| "请处理系统权限提示后重新保存待办".to_string())?;
    serde_json::from_str(&reply).map_err(|error| error.to_string())
}

fn start_backend(
    app: &tauri::AppHandle,
    backend: PathBuf,
    data: PathBuf,
    token: &str,
) -> Result<(), Box<dyn std::error::Error>> {
    let python = if cfg!(target_os = "windows") { "python/python.exe" } else { "python/bin/python3" };
    let log_path = data.join("backend-runtime.log");
    let mut runtime_log = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&log_path)?;
    let stderr_log = runtime_log.try_clone()?;
    let mut child = Command::new(backend.join(python))
        .args(["-B", "-u"])
        .arg(backend.join("app/tauri_test_backend.py"))
        .env("ANNOTATE_DESKTOP_TOKEN", token)
        .env("ANNOTATE_PORT", PORT.to_string())
        .env("ANNOTATE_DATA_DIR", &data)
        .env("ANNOTATE_LOG_FILE", &log_path)
        .env("ANNOTATE_IMAGE_DIR", data.join("images"))
        .env("ANNOTATE_TEMPLATE_DIR", &data)
        .env(
            "ANNOTATE_FILE_LIBRARY_CONFIG",
            data.join("file-library.json"),
        )
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::from(stderr_log))
        .spawn()?;
    let stdout = child.stdout.take().ok_or("Python stdout is unavailable")?;
    let mut log = BufReader::new(stdout);
    app.state::<Backend>()
        .lock()
        .map_err(|_| "Backend lock failed")?
        .replace(child);
    let mut line = Vec::new();
    while log.read_until(b'\n', &mut line)? != 0 {
        if line == b"ANNOTATE_READY\n" || line == b"ANNOTATE_READY\r\n" {
            std::thread::spawn(move || {
                let _ = std::io::copy(&mut log, &mut runtime_log);
            });
            return Ok(());
        }
        let _ = runtime_log.write_all(&line);
        line.clear();
    }
    Err("Python exited before startup".into())
}
