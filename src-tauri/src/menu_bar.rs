use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, PhysicalPosition, Rect, WebviewUrl, WebviewWindowBuilder};

const PANEL: &str = "menu-bar-todos";
const PANEL_WIDTH: f64 = 300.0;
const PANEL_HEIGHT: f64 = 220.0;
const PANEL_PATH: &str = "/assets/menu-bar-todos.html";

pub fn ensure_tray(app: &AppHandle) -> tauri::Result<()> {
    if app.tray_by_id("anno-controls").is_some() {
        return Ok(());
    }
    TrayIconBuilder::with_id("anno-controls")
        .icon(tauri::image::Image::from_bytes(include_bytes!(
            "../icons/menu-bar-template.png"
        ))?)
        .icon_as_template(true)
        .tooltip("今日待办")
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                rect,
                ..
            } = event
            {
                let app = tray.app_handle().clone();
                let _ = tray.app_handle().run_on_main_thread(move || {
                    if let Err(error) = show_panel(&app, rect) {
                        crate::log_to_file(&format!("无法打开今日待办：{error}"));
                    }
                });
            }
        })
        .build(app)?;
    Ok(())
}

fn show_panel(app: &AppHandle, anchor: Rect) -> tauri::Result<()> {
    let Some(main) = app.get_webview_window("main") else {
        return Ok(());
    };
    let port = app.state::<crate::AppState>().flask_port;
    let url = tauri::Url::parse(&format!("http://127.0.0.1:{port}{PANEL_PATH}"))
        .map_err(tauri::Error::InvalidUrl)?;
    let panel = if let Some(panel) = app.get_webview_window(PANEL) {
        if panel.is_visible()? {
            return panel.hide();
        }
        panel
    } else {
        let handle = app.clone();
        let origin = url.origin();
        let panel = WebviewWindowBuilder::new(app, PANEL, WebviewUrl::External(url))
            .title("今日待办")
            .inner_size(PANEL_WIDTH, PANEL_HEIGHT)
            .decorations(false)
            .transparent(true)
            .shadow(false)
            .resizable(false)
            .always_on_top(true)
            .visible_on_all_workspaces(true)
            .visible(false)
            .accept_first_mouse(true)
            .on_navigation(move |destination| {
                if destination.origin() != origin {
                    return false;
                }
                let action = match destination.path() {
                    PANEL_PATH => return true,
                    "/menu-bar/close" => "close",
                    "/menu-bar/show" => "show",
                    "/menu-bar/open" => "todos",
                    "/menu-bar/plugins" => "plugins",
                    "/menu-bar/quit" => "quit",
                    _ => return false,
                };
                let app = handle.clone();
                let _ = handle.run_on_main_thread(move || {
                    if let Some(panel) = app.get_webview_window(PANEL) {
                        let _ = panel.hide();
                    }
                    if action == "quit" {
                        app.exit(0);
                    } else if action != "close" {
                        crate::show_window(&app);
                        if matches!(action, "todos" | "plugins") {
                            if let Some(main) = app.get_webview_window("main") {
                                let _ = main.eval(format!("window.location.hash = '{action}'"));
                            }
                        }
                    }
                });
                false
            })
            .build()?;
        let window = panel.clone();
        panel.on_window_event(move |event| {
            if matches!(event, tauri::WindowEvent::Focused(false)) {
                let _ = window.hide();
            }
        });
        panel
    };

    let scale = panel.scale_factor()?;
    let position = anchor.position.to_physical::<f64>(scale);
    let size = anchor.size.to_physical::<f64>(scale);
    if let Some(monitor) = main.monitor_from_point(position.x, position.y)? {
        let area = monitor.work_area();
        let width = PANEL_WIDTH * monitor.scale_factor();
        let height = PANEL_HEIGHT * monitor.scale_factor();
        let left = f64::from(area.position.x);
        let top = f64::from(area.position.y);
        let right = (left + f64::from(area.size.width) - width).max(left);
        let bottom = (top + f64::from(area.size.height) - height).max(top);
        let x = (position.x + (size.width - width) / 2.0).clamp(left, right);
        let y = (position.y + size.height + 4.0).clamp(top, bottom);
        panel.set_position(PhysicalPosition::new(x, y))?;
    }
    panel.show()?;
    panel.set_focus()
}
