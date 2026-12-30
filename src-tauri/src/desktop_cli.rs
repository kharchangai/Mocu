use ring::{
    hmac,
    rand::{SecureRandom, SystemRandom},
};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs::{self, OpenOptions},
    io::{self, Read, Write},
    net::{Ipv4Addr, TcpListener, TcpStream},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        mpsc, Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};

const LIMIT: usize = 8 * 1024 * 1024;
const DEADLINE: Duration = Duration::from_secs(5);
const DISPATCH_TIMEOUT: Duration = Duration::from_secs(30);

struct Call {
    request: Option<Value>,
    sender: mpsc::SyncSender<Value>,
}

type Pending = Arc<Mutex<HashMap<String, Call>>>;

#[derive(Default)]
pub struct DesktopCli {
    ready: Arc<AtomicBool>,
    pending: Pending,
}

fn publish_session(directory: &Path, port: u16, token: &str) -> io::Result<()> {
    fs::create_dir_all(directory)?;
    let staged = directory.join(format!(".desktop-cli-{}.tmp", uuid::Uuid::new_v4()));
    let mut options = OpenOptions::new();
    options.create_new(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(&staged)?;
    let written = serde_json::to_writer(&mut file, &json!({ "port": port, "token": token }));
    drop(file);
    let result = written
        .map_err(io::Error::from)
        .and_then(|()| fs::rename(&staged, directory.join("desktop-cli.json")));
    if result.is_err() {
        let _ = fs::remove_file(&staged);
    }
    result
}

fn denied() -> io::Error {
    io::Error::new(
        io::ErrorKind::PermissionDenied,
        "Desktop CLI authentication failed",
    )
}

fn read_exact(stream: &mut TcpStream, mut bytes: &mut [u8], deadline: Instant) -> io::Result<()> {
    while !bytes.is_empty() {
        let time_left = deadline.saturating_duration_since(Instant::now());
        if time_left.is_zero() {
            return Err(io::ErrorKind::TimedOut.into());
        }
        stream.set_read_timeout(Some(time_left))?;
        let count = stream.read(bytes)?;
        if count == 0 {
            return Err(io::ErrorKind::UnexpectedEof.into());
        }
        bytes = &mut bytes[count..];
    }
    Ok(())
}

fn reply(
    stream: &mut TcpStream,
    key: &hmac::Key,
    challenge: &[u8],
    result: Value,
) -> io::Result<()> {
    let mut bytes = serde_json::to_vec(&result)?;
    if bytes.len() > LIMIT {
        bytes = br#"{"ok":false,"error":"Response exceeds the desktop CLI size limit"}"#.to_vec();
    }
    let proof = hmac::sign(
        key,
        &[b"mocu-desktop-v1/response", challenge, &bytes].concat(),
    );
    stream.write_all(&(bytes.len() as u32).to_be_bytes())?;
    stream.write_all(&bytes)?;
    stream.write_all(proof.as_ref())
}

fn handle(
    mut stream: TcpStream,
    key: &hmac::Key,
    app: &AppHandle,
    ready: &AtomicBool,
    pending: &Pending,
) -> io::Result<()> {
    let deadline = Instant::now() + DEADLINE;
    stream.set_write_timeout(Some(DEADLINE))?;
    stream.set_nodelay(true)?;
    let mut client_nonce = [0; 32];
    read_exact(&mut stream, &mut client_nonce, deadline)?;
    let mut server_nonce = [0; 32];
    SystemRandom::new()
        .fill(&mut server_nonce)
        .map_err(|_| denied())?;
    let challenge = [&client_nonce[..], &server_nonce[..]].concat();
    let proof = hmac::sign(key, &[b"mocu-desktop-v1/server", &challenge[..]].concat());
    stream.write_all(&server_nonce)?;
    stream.write_all(proof.as_ref())?;
    let mut client_proof = [0; 32];
    read_exact(&mut stream, &mut client_proof, deadline)?;
    let mut length = [0; 4];
    read_exact(&mut stream, &mut length, deadline)?;
    let size = u32::from_be_bytes(length) as usize;
    if size == 0 || size > LIMIT {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let mut bytes = vec![0; size];
    read_exact(&mut stream, &mut bytes, deadline)?;
    hmac::verify(
        key,
        &[b"mocu-desktop-v1/client".as_slice(), &challenge, &bytes].concat(),
        &client_proof,
    )
    .map_err(|_| denied())?;
    let request: Value = match serde_json::from_slice(&bytes) {
        Ok(value) => value,
        Err(_) => {
            return reply(
                &mut stream,
                key,
                &challenge,
                json!({"ok":false,"error":"Invalid request JSON"}),
            )
        }
    };
    if !ready.load(Ordering::Acquire) {
        return reply(
            &mut stream,
            key,
            &challenge,
            json!({"ok":false,"error":"Mocu is still starting. Open its main window and finish initial setup if prompted."}),
        );
    }
    let id = uuid::Uuid::new_v4().to_string();
    let (send, receive) = mpsc::sync_channel(1);
    pending.lock().map_err(|_| denied())?.insert(
        id.clone(),
        Call {
            request: Some(request),
            sender: send,
        },
    );
    let result = if app
        .get_webview_window("main")
        .is_some_and(|window| window.emit_to("main", "mocu-desktop-cli", &id).is_ok())
    {
        receive.recv_timeout(DISPATCH_TIMEOUT).unwrap_or_else(|_| {
            json!({"ok":false,"error":"Desktop response timed out; the operation may still finish. Check its state before retrying."})
        })
    } else {
        json!({"ok":false,"error":"Mocu's main window is unavailable"})
    };
    pending.lock().map_err(|_| denied())?.remove(&id);
    reply(&mut stream, key, &challenge, result)
}

pub fn start(app: &AppHandle, directory: PathBuf) -> io::Result<()> {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
    let mut secret = [0; 32];
    SystemRandom::new()
        .fill(&mut secret)
        .map_err(|_| denied())?;
    let token: String = secret.iter().map(|byte| format!("{byte:02x}")).collect();
    publish_session(&directory, listener.local_addr()?.port(), &token)?;
    let key = Arc::new(hmac::Key::new(hmac::HMAC_SHA256, token.as_bytes()));
    let state = app.state::<DesktopCli>();
    let ready = state.ready.clone();
    let pending = state.pending.clone();
    let app = app.clone();
    std::thread::spawn(move || {
        let count = Arc::new(AtomicUsize::new(0));
        for stream in listener.incoming().flatten() {
            if count.load(Ordering::Relaxed) >= 8 {
                continue;
            }
            count.fetch_add(1, Ordering::Relaxed);
            let (key, app, ready, pending, count) = (
                key.clone(),
                app.clone(),
                ready.clone(),
                pending.clone(),
                count.clone(),
            );
            std::thread::spawn(move || {
                let _ = handle(stream, &key, &app, &ready, &pending);
                count.fetch_sub(1, Ordering::Relaxed);
            });
        }
    });
    Ok(())
}

#[tauri::command]
pub fn desktop_cli_example() -> Result<String, String> {
    let app = std::env::current_exe().map_err(|error| error.to_string())?;
    let client = app.with_file_name(format!("mocu-cli{}", std::env::consts::EXE_SUFFIX));
    if !client.is_file() && cfg!(debug_assertions) {
        return Ok("npm run mocu -- desktop commands".into());
    }
    let path = client.to_string_lossy();
    if cfg!(windows) {
        Ok(format!("& '{}' commands", path.replace('\'', "''")))
    } else {
        Ok(format!("'{}' commands", path.replace('\'', "'\"'\"'")))
    }
}

#[tauri::command]
pub fn desktop_mcp_launch(app: AppHandle) -> Result<Value, String> {
    let mut bridge = app
        .path()
        .resolve(
            "install-resources/mcp/bridge.cjs",
            tauri::path::BaseDirectory::Resource,
        )
        .map_err(|error| error.to_string())?;
    if cfg!(debug_assertions) && !bridge.is_file() {
        bridge = Path::new(env!("CARGO_MANIFEST_DIR")).join("../plugins/mocu/dist/bridge.cjs");
    }
    if !bridge.is_file() {
        return Err("The desktop MCP bridge is missing. Rebuild or update Mocu.".into());
    }
    Ok(json!({ "command": "node", "args": [bridge] }))
}

#[tauri::command]
pub fn desktop_cli_ready(
    window: WebviewWindow,
    state: State<'_, DesktopCli>,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Only the main window can receive desktop CLI requests".into());
    }
    state.ready.store(true, Ordering::Release);
    Ok(())
}

#[tauri::command]
pub fn desktop_cli_take(
    window: WebviewWindow,
    state: State<'_, DesktopCli>,
    id: String,
) -> Result<Option<Value>, String> {
    if window.label() != "main" {
        return Err("Only the main window can take desktop CLI requests".into());
    }
    Ok(state
        .pending
        .lock()
        .map_err(|error| error.to_string())?
        .get_mut(&id)
        .and_then(|call| call.request.take()))
}

#[tauri::command]
pub fn desktop_cli_finish(
    window: WebviewWindow,
    state: State<'_, DesktopCli>,
    id: String,
    result: Value,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Only the main window can answer desktop CLI requests".into());
    }
    if let Some(call) = state
        .pending
        .lock()
        .map_err(|error| error.to_string())?
        .remove(&id)
    {
        let _ = call.sender.try_send(result);
    }
    Ok(())
}
