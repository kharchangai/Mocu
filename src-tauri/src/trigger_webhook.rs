use std::{
    io::{BufRead, BufReader, Read, Write},
    net::{TcpListener, TcpStream},
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::{Emitter, Manager};

static SESSION: Mutex<Option<(String, String)>> = Mutex::new(None);

fn receive(stream: &TcpStream, token: &str) -> Option<serde_json::Value> {
    let deadline = Instant::now() + Duration::from_secs(3);
    let mut reader = BufReader::new(stream);
    let mut authenticated = false;
    let mut size = None;
    for i in 0..32 {
        stream
            .set_read_timeout(Some(deadline.checked_duration_since(Instant::now())?))
            .ok()?;
        let mut line = String::new();
        (&mut reader).take(2048).read_line(&mut line).ok()?;
        if !line.ends_with("\r\n") {
            return None;
        }
        if i == 0 {
            if line != "POST /events HTTP/1.1\r\n" {
                return None;
            }
            continue;
        }
        if line == "\r\n" {
            let length: usize = size?;
            if !authenticated || length > 65536 {
                return None;
            }
            let mut data = vec![0; length];
            let mut offset = 0;
            while offset < length {
                stream
                    .set_read_timeout(Some(deadline.checked_duration_since(Instant::now())?))
                    .ok()?;
                let count = reader.read(&mut data[offset..]).ok()?;
                if count == 0 {
                    return None;
                }
                offset += count;
            }
            return serde_json::from_slice(&data).ok();
        }
        let (key, value) = line.split_once(':')?;
        match key.to_ascii_lowercase().as_str() {
            "authorization" => authenticated = value.trim() == format!("Bearer {token}"),
            "content-length" if size.is_none() => size = Some(value.trim().parse().ok()?),
            "content-length" | "transfer-encoding" | "origin" => return None,
            _ => {}
        }
    }
    None
}

// Opt-in loopback endpoint. Credentials expire when the application exits.
#[tauri::command]
pub fn trigger_webhook(
    window: tauri::Window,
    action: String,
) -> Result<Option<(String, String)>, String> {
    if window.label() != "main" {
        return Err("Only the main window can manage webhooks".into());
    }
    let mut session = SESSION.lock().map_err(|e| e.to_string())?;
    if action == "stop" {
        *session = None;
    }
    if action != "start" || session.is_some() {
        return Ok(session.clone());
    }
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let url = format!(
        "http://{}/events",
        listener.local_addr().map_err(|e| e.to_string())?
    );
    let token = uuid::Uuid::new_v4().to_string();
    *session = Some((url, token.clone()));
    let app = window.app_handle().clone();
    let label = window.label().to_owned();
    std::thread::spawn(move || {
        let active = || {
            SESSION
                .lock()
                .is_ok_and(|s| s.as_ref().is_some_and(|(_, key)| key == &token))
        };
        while active() {
            if let Ok((mut stream, _)) = listener.accept() {
                let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
                let _ = stream.set_write_timeout(Some(Duration::from_secs(1)));
                let status = match receive(&stream, &token) {
                    Some(data)
                        if active()
                            && app.emit_to(label.as_str(), "mocu-webhook", &data).is_ok() =>
                    {
                        "202 Accepted"
                    }
                    _ => "400 Bad Request",
                };
                let _ = write!(
                    stream,
                    "HTTP/1.1 {status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n"
                );
            }
            std::thread::sleep(Duration::from_millis(150));
        }
    });
    Ok(session.clone())
}
