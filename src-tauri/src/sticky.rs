use super::PORT;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
use uuid::Uuid;

#[tauri::command]
pub(crate) async fn anno_sticky(
    window: tauri::WebviewWindow,
    action: String,
    id: String,
    frame: Option<serde_json::Value>,
    focus: Option<bool>,
    pinned: Option<bool>,
) -> Result<serde_json::Value, String> {
    let url = window.url().map_err(|error| error.to_string())?;
    if url.scheme() != "http" || url.host_str() != Some("127.0.0.1") || url.port() != Some(PORT) {
        return Err("请从 Anno 管理桌面便签".into());
    }
    let id = Uuid::parse_str(&id).map_err(|_| "便签编号无效".to_string())?;
    let label = format!("sticky-{id}");
    let app = window.app_handle();
    let requested_focus = focus.unwrap_or(true);
    match action.as_str() {
        "open" if window.label() == "main" => {
            if let Some(note) = app.get_webview_window(&label) {
                let docked = note
                    .inner_size()
                    .ok()
                    .zip(note.scale_factor().ok())
                    .is_some_and(|(size, scale)| f64::from(size.width) / scale < 100.0);
                note.set_always_on_top(docked || pinned.unwrap_or(false))
                    .map_err(|error| error.to_string())?;
                note.show().map_err(|error| error.to_string())?;
                if requested_focus {
                    focus_sticky(&note)?;
                    let _ = note.eval("window.dispatchEvent(new Event('anno-sticky-reveal'));");
                }
                return Ok(serde_json::Value::Null);
            }
            let note_url = format!("http://127.0.0.1:{PORT}/assets/sticky-note.html?id={id}")
                .parse()
                .map_err(|_| "无法生成便签地址".to_string())?;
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
                .on_navigation(|url| {
                    url.scheme() == "http"
                        && url.host_str() == Some("127.0.0.1")
                        && url.port() == Some(PORT)
                        && url.path() == "/assets/sticky-note.html"
                })
                .build()
                .map_err(|error| error.to_string())?;
            #[cfg(target_os = "macos")]
            note.with_webview(|webview| unsafe {
                extern "C" {
                    fn anno_round_sticky_window(window: *mut std::ffi::c_void);
                }
                anno_round_sticky_window(webview.ns_window());
            })
            .map_err(|error| error.to_string())?;
            if !frame
                .as_ref()
                .is_some_and(|frame| restore_sticky_frame(&note, frame))
            {
                if let (Ok(Some(monitor)), Ok(size)) = (window.current_monitor(), note.outer_size())
                {
                    let area = monitor.work_area();
                    let inset = (24.0 * monitor.scale_factor()).round() as i32;
                    let x = area.position.x
                        + (area.size.width as i32 - size.width as i32 - inset).max(0);
                    let y = area.position.y
                        + (area.size.height as i32 - size.height as i32 - inset).max(0);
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
            window
                .set_always_on_top(pinned.unwrap_or(false))
                .map_err(|error| error.to_string())?;
            Ok(serde_json::Value::Null)
        }
        "dock" if window.label() == label => dock_sticky(
            &window,
            frame.as_ref().and_then(|frame| frame["edge"].as_str()),
        ),
        "move-tab" if window.label() == label => {
            move_sticky_tab(&window, frame.as_ref().ok_or("缺少把手位置")?)
        }
        "expand" if window.label() == label => {
            if let Some(frame) = frame {
                restore_sticky_frame(&window, &frame);
            }
            window
                .set_always_on_top(pinned.unwrap_or(false))
                .map_err(|error| error.to_string())?;
            set_sticky_docked_style(&window, false);
            window
                .set_min_size(Some(tauri::LogicalSize::new(200.0, 150.0)))
                .map_err(|error| error.to_string())?;
            Ok(serde_json::Value::Null)
        }
        _ => Err("无法操作这张便签".into()),
    }
}

pub(crate) const STICKY_BRIDGE: &str = "window.__annoStickyEdge = true; window.__annoStickyPin = true; window.__annoSticky = (action, payload) => window.__TAURI_INTERNALS__.invoke('anno_sticky', { action, ...payload });";

fn set_sticky_docked_style(note: &tauri::WebviewWindow, docked: bool) {
    #[cfg(target_os = "macos")]
    let _ = note.with_webview(move |webview| unsafe {
        extern "C" {
            fn anno_sticky_window_alpha(window: *mut std::ffi::c_void, alpha: f64);
        }
        anno_sticky_window_alpha(webview.ns_window(), if docked { 0.62 } else { 1.0 });
    });
    #[cfg(not(target_os = "macos"))]
    let _ = (note, docked);
}

fn dock_sticky(
    note: &tauri::WebviewWindow,
    edge: Option<&str>,
) -> Result<serde_json::Value, String> {
    let monitor = note.current_monitor().map_err(|error| error.to_string())?;
    let Some(monitor) = monitor else {
        return Ok(serde_json::Value::Null);
    };
    let area = monitor.work_area();
    let scale = monitor.scale_factor();
    let px = |logical: f64| (logical * scale).round() as i32;
    let position = note.outer_position().map_err(|error| error.to_string())?;
    let size = note.outer_size().map_err(|error| error.to_string())?;
    let width = size.width as i32;
    let height = size.height as i32;
    if width < px(180.0) {
        return Ok(serde_json::Value::Null);
    }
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
    let expanded_x = if dock_left {
        left
    } else {
        (right - width).max(left)
    };
    let expanded_y = position.y.clamp(top, (bottom - height).max(top));
    note.set_min_size(None::<tauri::LogicalSize<f64>>)
        .map_err(|error| error.to_string())?;
    note.set_size(tauri::PhysicalSize::new(
        tab_width as u32,
        tab_height as u32,
    ))
    .map_err(|error| error.to_string())?;
    note.set_position(tauri::PhysicalPosition::new(x, y))
        .map_err(|error| error.to_string())?;
    note.set_always_on_top(true)
        .map_err(|error| error.to_string())?;
    set_sticky_docked_style(note, true);
    Ok(serde_json::json!({
        "edge": if dock_left { "left" } else { "right" },
        "frame": {"x": expanded_x, "y": expanded_y, "width": width, "height": height}
    }))
}

fn move_sticky_tab(
    note: &tauri::WebviewWindow,
    frame: &serde_json::Value,
) -> Result<serde_json::Value, String> {
    let monitor = note
        .current_monitor()
        .map_err(|error| error.to_string())?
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
    let y = position
        .y
        .saturating_add(delta)
        .clamp(top, (bottom - tab_height).max(top));
    let expanded_height = frame["height"]
        .as_i64()
        .and_then(|n| i32::try_from(n).ok())
        .unwrap_or(0)
        .max(0);
    let expanded_y =
        (y + (tab_height - expanded_height) / 2).clamp(top, (bottom - expanded_height).max(top));
    note.set_position(tauri::PhysicalPosition::new(position.x, y))
        .map_err(|error| error.to_string())?;
    Ok(serde_json::json!({"y": expanded_y}))
}

fn focus_sticky(note: &tauri::WebviewWindow) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    return note
        .with_webview(|webview| unsafe {
            extern "C" {
                fn anno_show_sticky_window(window: *mut std::ffi::c_void);
            }
            anno_show_sticky_window(webview.ns_window());
        })
        .map_err(|error| error.to_string());
    #[cfg(not(target_os = "macos"))]
    note.set_focus().map_err(|error| error.to_string())
}

fn restore_sticky_frame(note: &tauri::WebviewWindow, frame: &serde_json::Value) -> bool {
    let coord = |key: &str| {
        frame[key]
            .as_i64()
            .and_then(|value| i32::try_from(value).ok())
    };
    let (Some(x), Some(y), Some(w), Some(h)) =
        (coord("x"), coord("y"), coord("width"), coord("height"))
    else {
        return false;
    };
    let Ok(monitors) = note.available_monitors() else {
        return false;
    };
    for monitor in monitors {
        let area = monitor.work_area();
        let right = area.position.x.saturating_add(area.size.width as i32);
        let bottom = area.position.y.saturating_add(area.size.height as i32);
        if x < area.position.x || x >= right || y < area.position.y || y >= bottom {
            continue;
        }
        let width = w.max(200).min(area.size.width as i32);
        let height = h.max(150).min(area.size.height as i32);
        if note
            .set_size(tauri::PhysicalSize::new(width as u32, height as u32))
            .is_err()
        {
            return false;
        }
        return note
            .set_position(tauri::PhysicalPosition::new(
                x.min(right - width),
                y.min(bottom - height),
            ))
            .is_ok();
    }
    false
}
