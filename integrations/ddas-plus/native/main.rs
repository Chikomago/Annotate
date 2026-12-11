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

const PORT: &str = "45389";
type Backend = Mutex<Option<Child>>;

#[derive(Default)]
struct Starting(Mutex<()>);

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(updates::PendingUpdate::default())
        .invoke_handler(tauri::generate_handler![ddas_pick_path, retry_local_service, anno_sync_todo, anno_sticky])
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
async fn anno_sticky(
    window: tauri::WebviewWindow,
    action: String,
    id: String,
    frame: Option<serde_json::Value>,
    focus: Option<bool>,
    pinned: Option<bool>,
) -> Result<serde_json::Value, String> {
    let url = window.url().map_err(|error| error.to_string())?;
    if url.scheme() != "http" || url.host_str() != Some("127.0.0.1")
        || url.port().map(|port| port.to_string()).as_deref() != Some(PORT)
    {
        return Err("请从 Anno 管理桌面便签".into());
    }
    let id = Uuid::parse_str(&id).map_err(|_| "便签编号无效".to_string())?;
    let label = format!("sticky-{id}");
    let app = window.app_handle();
    let requested_focus = focus.unwrap_or(true);
    match action.as_str() {
        "open" if window.label() == "main" => {
            if let Some(note) = app.get_webview_window(&label) {
                let docked = note.inner_size().ok().zip(note.scale_factor().ok())
                    .is_some_and(|(size, scale)| f64::from(size.width) / scale < 100.0);
                note.set_always_on_top(docked || pinned.unwrap_or(false)).map_err(|error| error.to_string())?;
                note.show().map_err(|error| error.to_string())?;
                if requested_focus {
                    focus_sticky(&note)?;
                    let _ = note.eval("window.dispatchEvent(new Event('anno-sticky-reveal'));");
                }
                return Ok(serde_json::Value::Null);
            }
            let note_url = format!("http://127.0.0.1:{PORT}/assets/sticky-note.html?id={id}")
                .parse().map_err(|_| "无法生成便签地址".to_string())?;
            let note = WebviewWindowBuilder::new(app, &label, WebviewUrl::External(note_url))
                .title("Anno 便签")
                .initialization_script(STICKY_BRIDGE)
                .decorations(false)
                .always_on_top(pinned.unwrap_or(false))
                .skip_taskbar(true)
                .visible(false)
                .focused(requested_focus)
                .inner_size(300.0, 260.0)
                .min_inner_size(200.0, 150.0)
                .on_navigation(|url| url.scheme() == "http"
                    && url.host_str() == Some("127.0.0.1")
                    && url.port().map(|port| port.to_string()).as_deref() == Some(PORT)
                    && url.path() == "/assets/sticky-note.html")
                .build().map_err(|error| error.to_string())?;
            #[cfg(target_os = "macos")]
            note.with_webview(|webview| unsafe {
                extern "C" { fn anno_round_sticky_window(window: *mut std::ffi::c_void); }
                anno_round_sticky_window(webview.ns_window());
            }).map_err(|error| error.to_string())?;
            if !frame.as_ref().is_some_and(|frame| restore_sticky_frame(&note, frame)) {
                if let (Ok(Some(monitor)), Ok(size)) = (window.current_monitor(), note.outer_size()) {
                    let area = monitor.work_area();
                    let inset = (24.0 * monitor.scale_factor()).round() as i32;
                    let x = area.position.x + (area.size.width as i32 - size.width as i32 - inset).max(0);
                    let y = area.position.y + (area.size.height as i32 - size.height as i32 - inset).max(0);
                    let _ = note.set_position(tauri::PhysicalPosition::new(x, y));
                }
            }
            let events_note = note.clone();
            note.on_window_event(move |event| {
                if matches!(event, tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_)) {
                    let (Ok(position), Ok(size)) = (events_note.outer_position(), events_note.inner_size()) else { return; };
                    let frame = serde_json::json!({"x": position.x, "y": position.y, "width": size.width, "height": size.height, "moved": matches!(event, tauri::WindowEvent::Moved(_))});
                    let _ = events_note.eval(format!(
                        "window.dispatchEvent(new CustomEvent('anno-sticky-frame', {{detail:{frame}}}));"
                    ));
                }
            });
            note.show().map_err(|error| error.to_string())?;
            if requested_focus {
                focus_sticky(&note)?;
            }
            Ok(serde_json::Value::Null)
        }
        "hide" if window.label() == "main" || window.label() == label => {
            if let Some(note) = app.get_webview_window(&label) {
                note.close().map_err(|error| error.to_string())?;
            }
            Ok(serde_json::Value::Null)
        }
        "drag" if window.label() == label => {
            window.start_dragging().map_err(|error| error.to_string())?;
            Ok(serde_json::Value::Null)
        }
        "pin" if window.label() == label => {
            window.set_always_on_top(pinned.unwrap_or(false)).map_err(|error| error.to_string())?;
            Ok(serde_json::Value::Null)
        }
        "dock" if window.label() == label => dock_sticky(&window, frame.as_ref().and_then(|frame| frame["edge"].as_str())),
        "move-tab" if window.label() == label => {
            move_sticky_tab(&window, frame.as_ref().ok_or("缺少把手位置")?)
        }
        "expand" if window.label() == label => {
            if let Some(frame) = frame {
                restore_sticky_frame(&window, &frame);
            }
            window.set_always_on_top(pinned.unwrap_or(false)).map_err(|error| error.to_string())?;
            set_sticky_docked_style(&window, false);
            window.set_min_size(Some(tauri::LogicalSize::new(200.0, 150.0))).map_err(|error| error.to_string())?;
            Ok(serde_json::Value::Null)
        }
        _ => Err("无法操作这张便签".into()),
    }
}

const STICKY_BRIDGE: &str = "window.__annoStickyEdge = true; window.__annoStickyPin = true; window.__annoSticky = (action, payload) => window.__TAURI_INTERNALS__.invoke('anno_sticky', { action, ...payload });";

fn set_sticky_docked_style(note: &tauri::WebviewWindow, docked: bool) {
    #[cfg(target_os = "macos")]
    let _ = note.with_webview(move |webview| unsafe {
        extern "C" { fn anno_sticky_window_alpha(window: *mut std::ffi::c_void, alpha: f64); }
        anno_sticky_window_alpha(webview.ns_window(), if docked { 0.62 } else { 1.0 });
    });
    #[cfg(not(target_os = "macos"))]
    let _ = (note, docked);
}

fn dock_sticky(note: &tauri::WebviewWindow, edge: Option<&str>) -> Result<serde_json::Value, String> {
    let monitor = note.current_monitor().map_err(|error| error.to_string())?;
    let Some(monitor) = monitor else { return Ok(serde_json::Value::Null); };
    let area = monitor.work_area();
    let scale = monitor.scale_factor();
    let px = |logical: f64| (logical * scale).round() as i32;
    let position = note.outer_position().map_err(|error| error.to_string())?;
    let size = note.outer_size().map_err(|error| error.to_string())?;
    let width = size.width as i32;
    let height = size.height as i32;
    if width < px(180.0) { return Ok(serde_json::Value::Null); }
    let left = area.position.x;
    let right = left + area.size.width as i32;
    let left_gap = position.x - left;
    let right_gap = right - position.x - width;
    let overflow_threshold = -(f64::from(width) * 0.30);
    let dock_left = match edge {
        Some("left") => true,
        Some("right") => false,
        Some("auto") => left_gap <= right_gap,
        _ if f64::from(left_gap.min(right_gap)) < overflow_threshold => left_gap <= right_gap,
        _ => return Ok(serde_json::Value::Null),
    };
    let top = area.position.y;
    let bottom = top + area.size.height as i32;
    let tab_width = px(22.0);
    let tab_height = px(48.0);
    let x = if dock_left { left } else { right - tab_width };
    let y = (position.y + (height - tab_height) / 2).clamp(top, (bottom - tab_height).max(top));
    let expanded_x = if dock_left { left } else { (right - width).max(left) };
    let expanded_y = position.y.clamp(top, (bottom - height).max(top));
    note.set_min_size(None::<tauri::LogicalSize<f64>>).map_err(|error| error.to_string())?;
    note.set_size(tauri::PhysicalSize::new(tab_width as u32, tab_height as u32)).map_err(|error| error.to_string())?;
    note.set_position(tauri::PhysicalPosition::new(x, y)).map_err(|error| error.to_string())?;
    note.set_always_on_top(true).map_err(|error| error.to_string())?;
    set_sticky_docked_style(note, true);
    Ok(serde_json::json!({
        "edge": if dock_left { "left" } else { "right" },
        "frame": {"x": expanded_x, "y": expanded_y, "width": width, "height": height}
    }))
}

fn move_sticky_tab(note: &tauri::WebviewWindow, frame: &serde_json::Value) -> Result<serde_json::Value, String> {
    let monitor = note.current_monitor().map_err(|error| error.to_string())?
        .ok_or("无法读取便签所在屏幕")?;
    let position = note.outer_position().map_err(|error| error.to_string())?;
    let size = note.outer_size().map_err(|error| error.to_string())?;
    let scale = monitor.scale_factor();
    if f64::from(size.width) / scale >= 100.0 {
        return Err("便签尚未收起".into());
    }
    let area = monitor.work_area();
    let top = area.position.y;
    let bottom = top + area.size.height as i32;
    let tab_height = size.height as i32;
    let delta = (frame["dy"].as_f64().unwrap_or(0.0) * scale).round() as i32;
    let y = position.y.saturating_add(delta).clamp(top, (bottom - tab_height).max(top));
    let expanded_height = frame["height"].as_i64().and_then(|n| i32::try_from(n).ok()).unwrap_or(0).max(0);
    let expanded_y = (y + (tab_height - expanded_height) / 2).clamp(top, (bottom - expanded_height).max(top));
    note.set_position(tauri::PhysicalPosition::new(position.x, y)).map_err(|error| error.to_string())?;
    Ok(serde_json::json!({"y": expanded_y}))
}

fn focus_sticky(note: &tauri::WebviewWindow) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    return note.with_webview(|webview| unsafe {
        extern "C" { fn anno_show_sticky_window(window: *mut std::ffi::c_void); }
        anno_show_sticky_window(webview.ns_window());
    }).map_err(|error| error.to_string());
    #[cfg(not(target_os = "macos"))]
    note.set_focus().map_err(|error| error.to_string())
}

fn restore_sticky_frame(note: &tauri::WebviewWindow, frame: &serde_json::Value) -> bool {
    let coord = |key: &str| frame[key].as_i64().and_then(|value| i32::try_from(value).ok());
    let (Some(x), Some(y), Some(w), Some(h)) = (coord("x"), coord("y"), coord("width"), coord("height")) else { return false; };
    let Ok(monitors) = note.available_monitors() else { return false; };
    for monitor in monitors {
        let area = monitor.work_area();
        let right = area.position.x.saturating_add(area.size.width as i32);
        let bottom = area.position.y.saturating_add(area.size.height as i32);
        if x < area.position.x || x >= right || y < area.position.y || y >= bottom {
            continue;
        }
        let width = w.max(200).min(area.size.width as i32);
        let height = h.max(150).min(area.size.height as i32);
        if note.set_size(tauri::PhysicalSize::new(width as u32, height as u32)).is_err() { return false; }
        return note.set_position(tauri::PhysicalPosition::new(x.min(right - width), y.min(bottom - height))).is_ok();
    }
    false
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
        .env("ANNOTATE_PORT", PORT)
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
