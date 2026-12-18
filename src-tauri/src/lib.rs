mod models;
mod runtime_bridge;
mod server;
#[cfg(target_os = "macos")]
mod menu_bar;
mod updates;
mod sticky;
mod password_vault;

const PORT: u16 = 45387;

use models::AppState;
use server::{is_flask_running, is_port_in_use, spawn_flask, get_app_dir, cleanup_flask};
use tauri::Manager;
use tauri_plugin_autostart::ManagerExt as AutostartExt;
use std::path::PathBuf;
use std::sync::Mutex;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // 设置 panic hook 写日志
    std::panic::set_hook(Box::new(|info| {
        let msg = format!("PANIC: {:?}", info);
        log_to_file(&msg);
    }));

    let port = PORT;

    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_autostart::Builder::new().app_name("Annotate").build())
        .plugin(tauri_plugin_dialog::init())
        .manage(updates::PendingUpdate::default())
        .manage(AppState::new(port))
        .invoke_handler(tauri::generate_handler![autostart_enabled, set_autostart, sticky::anno_sticky, password_vault::anno_vault_touch_id, password_vault::anno_vault_forget_device_key])
        .on_page_load(|webview, payload| {
            if webview.label() != "main" || payload.url().host_str() == Some("127.0.0.1") {
                return;
            }
            if let Ok(directory) = webview.app_handle().path().data_dir() {
                let path = directory.join("Annotate").join("appearance.txt");
                if let Ok(mode) = std::fs::read_to_string(path) {
                    let script = match mode.as_str() {
                        "light" => "document.documentElement.dataset.theme = 'light'",
                        "dark" => "document.documentElement.dataset.theme = 'dark'",
                        _ => return,
                    };
                    let _ = webview.eval(script);
                }
            }
        })
        .setup(move |app| {
            let handle = app.handle().clone();
            if let Ok(log_dir) = app.path().app_log_dir() {
                let _ = std::fs::create_dir_all(&log_dir);
                std::env::set_var("ANNOTATE_LOG_FILE", log_dir.join("annotate-debug.log"));
            }
            if let Ok(data_dir) = app.path().data_dir() {
                let data_dir = data_dir.join("Annotate");
                std::env::set_var("ANNOTATE_DATA_DIR", &data_dir);
                std::env::set_var("ANNOTATE_IMAGE_DIR", data_dir.join("images"));
                std::env::set_var("ANNOTATE_TEMPLATE_DIR", &data_dir);
            }
            if let Err(error) = runtime_bridge::start(handle.clone(), !cfg!(debug_assertions)) {
                log_to_file(&format!("更新服务未启动：{}", error));
            }

            if let Err(error) = initialize_autostart(&handle) {
                log_to_file(&format!("无法开启开机自启：{}", error));
            }

            if let Err(error) = ensure_tray(&handle) {
                log_to_file(&format!("无法显示 Anno 托盘图标：{}", error));
            }

            std::thread::spawn(move || start_service(&handle, port));

            // 注册 SIGTERM 信号处理器，确保进程被杀时清理端口
            #[cfg(unix)]
            {
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    let mut sigterm = match signal_hook::consts::SIGTERM {
                        sig => signal_hook::iterator::Signals::new(&[sig]),
                    };
                    if let Ok(ref mut signals) = sigterm {
                        for _sig in signals.forever() {
                            println!("[annotate] Received SIGTERM, cleaning up...");
                            let state = handle.state::<AppState>();
                            cleanup_flask(&state);
                            std::process::exit(0);
                        }
                    }
                });
            }

            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" && window.app_handle().tray_by_id("anno-controls").is_some() {
                    api.prevent_close();
                    hide_window(window.app_handle());
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|app_handle, event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { has_visible_windows: false, .. } = event {
                show_window(app_handle);
            }

            if let tauri::RunEvent::Exit = event {
                let state = app_handle.state::<AppState>();
                cleanup_flask(&state);
            }
        });
}

fn autostart_marker(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|error| error.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    Ok(dir.join("autostart-initialized"))
}

fn initialize_autostart(app: &tauri::AppHandle) -> Result<(), String> {
    let marker = autostart_marker(app)?;
    if !marker.exists() {
        app.autolaunch().enable().map_err(|error| error.to_string())?;
        std::fs::write(marker, b"1").map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn autostart_enabled(app: tauri::AppHandle) -> Result<bool, String> {
    app.autolaunch().is_enabled().map_err(|error| error.to_string())
}

#[tauri::command]
fn set_autostart(app: tauri::AppHandle, enabled: bool) -> Result<bool, String> {
    let marker = autostart_marker(&app)?;
    std::fs::write(marker, b"1").map_err(|error| error.to_string())?;
    let manager = app.autolaunch();
    if enabled { manager.enable() } else { manager.disable() }.map_err(|error| error.to_string())?;
    manager.is_enabled().map_err(|error| error.to_string())
}

static SERVICE_ACTION: Mutex<()> = Mutex::new(());

fn start_service(app: &tauri::AppHandle, port: u16) {
    let Ok(_action) = SERVICE_ACTION.try_lock() else { return };
    let state = app.state::<AppState>();
    *state.flask_state.lock().unwrap() = models::FlaskState::Starting;
    auto_start_flask(app, port);
    for _ in 0..60 {
        if matches!(*state.flask_state.lock().unwrap(), models::FlaskState::Error(_)) {
            return;
        }
        if is_flask_running(port) {
            *state.flask_state.lock().unwrap() = models::FlaskState::Running;
            log_to_file("本地服务已就绪");
            let handle = app.clone();
            let _ = app.run_on_main_thread(move || show_workspace(&handle, port));
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(500));
    }
    let error = "服务启动超时，请查看运行日志".to_string();
    log_to_file(&error);
    *state.flask_state.lock().unwrap() = models::FlaskState::Error(error);
}

fn show_workspace(app: &tauri::AppHandle, port: u16) {
    let url = format!("http://127.0.0.1:{}", port);
    let Ok(url) = tauri::Url::parse(&url) else {
        log_to_file(&format!("工作区地址无效：{}", url));
        return;
    };
    if let Some(window) = app.get_webview_window("main") {
        let already_there = window.url().map(|current| current == url).unwrap_or(false);
        if !already_there {
            if let Err(error) = window.navigate(url) {
                log_to_file(&format!("无法打开 Anno 工作区：{}", error));
                return;
            }
        }
        show_window(app);
    }
}

fn show_window(app: &tauri::AppHandle) {
    #[cfg(target_os = "macos")]
    let _ = app.set_activation_policy(tauri::ActivationPolicy::Regular);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn hide_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
    }
    #[cfg(target_os = "macos")]
    let _ = app.set_activation_policy(tauri::ActivationPolicy::Accessory);
}

#[cfg(target_os = "macos")]
use menu_bar::ensure_tray;

#[cfg(not(target_os = "macos"))]
fn ensure_tray(app: &tauri::AppHandle) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
    use tauri::tray::TrayIconBuilder;

    if app.tray_by_id("anno-controls").is_some() {
        return Ok(());
    }
    let show = MenuItem::with_id(app, "show", "显示 Anno", true, None::<&str>)?;
    let divider = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "退出 Anno", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &divider, &quit])?;
    let builder = TrayIconBuilder::with_id("anno-controls")
        .menu(&menu)
        .tooltip("Anno")
        .on_menu_event(|app, event| {
            match event.id().as_ref() {
                "show" => show_window(app),
                "quit" => app.exit(0),
                _ => {}
            }
        });
    let builder = match app.default_window_icon() {
        Some(icon) => builder.icon(icon.clone()),
        None => builder,
    };
    builder.build(app)?;
    Ok(())
}

pub fn log_to_file(msg: &str) {
    use std::io::Write;
    let log_path = std::env::var_os("ANNOTATE_LOG_FILE")
        .map(std::path::PathBuf::from)
        .or_else(|| std::env::current_exe()
        .map(|p| p.parent().unwrap_or(std::path::Path::new(".")).join("annotate-debug.log"))
        .ok())
        .unwrap_or_else(|| std::path::PathBuf::from("annotate-debug.log"));

    // 确保日志目录存在
    if let Some(parent) = log_path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }

    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&log_path) {
        let _ = writeln!(f, "[{}] {}", chrono::Local::now().format("%Y-%m-%d %H:%M:%S%.3f"), msg);
        let _ = f.flush();
    }
    eprintln!("[annotate] {}", msg);
}

/// 清理 Windows UNC 路径前缀 (\\?\)
pub fn clean_path(p: &PathBuf) -> PathBuf {
    let s = p.to_string_lossy();
    if s.starts_with(r"\\?\") {
        PathBuf::from(&s[4..])
    } else {
        p.clone()
    }
}

/// 自动启动 Flask：如果已有实例运行则复用，否则启动新进程
fn auto_start_flask(app: &tauri::AppHandle, port: u16) {
    let state = app.state::<AppState>();
    let app_dir = clean_path(&get_app_dir(app));

    log_to_file(&format!("准备启动服务，端口 {}，资源目录：{}", port, app_dir.display()));

    // 已有 Flask 在运行 → 复用
    log_to_file(&format!("检查端口 {} 上的服务", port));
    if is_flask_running(port) {
        *state.flask_state.lock().unwrap() = models::FlaskState::Running;
        log_to_file(&format!("Flask already running on port {}, reusing", port));
        return;
    }

    if is_port_in_use(port) {
        let message = format!("端口 {} 已被其他程序占用", port);
        log_to_file(&message);
        *state.flask_state.lock().unwrap() = models::FlaskState::Error(message);
        return;
    }

    // 启动 Flask 子进程
    log_to_file("检查 Python 与 app.py，准备启动子进程");
    match spawn_flask(&app_dir, port) {
        Ok(child) => {
            let pgid = child.id() as i32;
            *state.flask_pgid.lock().unwrap() = Some(pgid);
            *state.flask_process.lock().unwrap() = Some(child);
            *state.flask_state.lock().unwrap() = models::FlaskState::Starting;
            log_to_file(&format!("Flask subprocess started, pgid={}", pgid));
        }
        Err(e) => {
            *state.flask_state.lock().unwrap() = models::FlaskState::Error(e.clone() as String);
            log_to_file(&format!("Flask start failed: {}", e));
        }
    }
}
