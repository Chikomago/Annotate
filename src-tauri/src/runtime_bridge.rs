use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::time::Duration;
use tauri::AppHandle;

pub fn start(app: AppHandle, allow_install: bool) -> Result<(), String> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|error| error.to_string())?;
    let port = listener.local_addr().map_err(|error| error.to_string())?.port();
    let token = uuid::Uuid::new_v4().to_string();
    std::env::set_var("ANNOTATE_BRIDGE_PORT", port.to_string());
    std::env::set_var("ANNOTATE_BRIDGE_TOKEN", &token);
    std::env::set_var("ANNOTATE_UPDATE_INSTALL", if allow_install { "1" } else { "0" });

    std::thread::spawn(move || {
        for incoming in listener.incoming() {
            if let Ok(stream) = incoming {
                let app = app.clone();
                let token = token.clone();
                std::thread::spawn(move || handle(stream, &app, &token, allow_install));
            }
        }
    });
    Ok(())
}

fn handle(mut stream: TcpStream, app: &AppHandle, token: &str, allow_install: bool) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
    let request = {
        let mut reader = BufReader::new(&mut stream);
        let mut line = String::new();
        if reader.read_line(&mut line).is_err() || line.len() > 256 {
            return;
        }
        let request_line = line.trim_end().to_string();
        let mut authorized = false;
        for _ in 0..40 {
            line.clear();
            if reader.read_line(&mut line).is_err() || line.len() > 8192 {
                return;
            }
            if line == "\r\n" || line == "\n" {
                break;
            }
            if let Some(value) = line.split_once(':') {
                if value.0.eq_ignore_ascii_case("x-annotate-token") {
                    authorized = value.1.trim() == token;
                }
            }
        }
        (request_line, authorized)
    };

    let (status, body) = if !request.1 {
        (403, serde_json::json!({"error": "访问被拒绝"}))
    } else {
        match request.0.as_str() {
            "POST /check HTTP/1.1" => match tauri::async_runtime::block_on(crate::updates::check_for_update_direct(app)) {
                Ok(version) => (200, serde_json::json!({"version": version})),
                Err(error) => (502, serde_json::json!({"error": error})),
            },
            "POST /progress HTTP/1.1" => match crate::updates::download_progress(app) {
                Ok(progress) => (200, serde_json::json!({
                    "downloaded": progress.downloaded,
                    "total": progress.total,
                    "installing": progress.installing,
                })),
                Err(error) => (502, serde_json::json!({"error": error})),
            },
            "POST /install HTTP/1.1" if allow_install => match tauri::async_runtime::block_on(crate::updates::install_update_direct(app)) {
                Ok(()) => (200, serde_json::json!({"installed": true})),
                Err(error) => (502, serde_json::json!({"error": error})),
            },
            "POST /install HTTP/1.1" => (403, serde_json::json!({"error": "请在发布版中安装更新"})),
            _ => (404, serde_json::json!({"error": "未知操作"})),
        }
    };
    let body = body.to_string();
    let response = format!(
        "HTTP/1.1 {status} {}\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        if status == 200 { "OK" } else { "Error" },
        body.len()
    );
    let _ = stream.write_all(response.as_bytes());
}
