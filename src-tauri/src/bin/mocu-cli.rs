use ring::{
    hmac,
    rand::{SecureRandom, SystemRandom},
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    env, fs,
    io::{self, Read, Write},
    net::{Ipv4Addr, SocketAddr, TcpStream},
    path::PathBuf,
    process::ExitCode,
    time::Duration,
};

const USAGE: &str = "Usage: mocu-cli <command> [--json <object> | --file <path> | --stdin]\nDiscover commands and input schemas: mocu-cli commands";
const LIMIT: usize = 8 * 1024 * 1024;

#[derive(Deserialize)]
struct Session {
    port: u16,
    token: String,
}

fn load_session() -> Result<Session, String> {
    let path = env::var_os("MOCU_DESKTOP_SESSION_FILE")
        .map(PathBuf::from)
        .or_else(|| dirs::data_dir().map(|path| path.join("com.mocu.app").join("desktop-cli.json")))
        .ok_or("Could not find the Mocu desktop data directory.")?;
    let bytes = fs::read(path).map_err(|error| match error.kind() {
        io::ErrorKind::NotFound => "Open Mocu to use the desktop CLI.",
        _ => "Could not read the Mocu desktop session.",
    })?;
    let session: Session =
        serde_json::from_slice(&bytes).map_err(|_| "Invalid Mocu desktop session.")?;
    if session.port == 0
        || session.token.len() != 64
        || !session.token.bytes().all(|byte| byte.is_ascii_hexdigit())
    {
        return Err("Invalid Mocu desktop session.".into());
    }
    Ok(session)
}

fn proof(key: &hmac::Key, label: &[u8], challenge: &[u8], body: &[u8]) -> hmac::Tag {
    let mut context = hmac::Context::with_key(key);
    context.update(label);
    context.update(challenge);
    context.update(body);
    context.sign()
}

fn request(payload: &[u8], session: Session) -> Result<Value, Box<dyn std::error::Error>> {
    let address = SocketAddr::from((Ipv4Addr::LOCALHOST, session.port));
    let mut stream =
        TcpStream::connect_timeout(&address, Duration::from_secs(3)).map_err(|error| {
            if error.kind() == io::ErrorKind::ConnectionRefused {
                io::Error::new(error.kind(), "Open Mocu to use the desktop CLI.")
            } else {
                error
            }
        })?;
    stream.set_nodelay(true)?;
    stream.set_write_timeout(Some(Duration::from_secs(5)))?;
    stream.set_read_timeout(Some(Duration::from_secs(5)))?;
    let key = hmac::Key::new(hmac::HMAC_SHA256, session.token.as_bytes());
    let mut challenge = [0; 64];
    let (client_nonce, server_nonce) = challenge.split_at_mut(32);
    SystemRandom::new()
        .fill(client_nonce)
        .map_err(|_| "Could not create the desktop challenge.")?;
    stream.write_all(client_nonce)?;
    stream.read_exact(server_nonce)?;
    let mut digest = [0; 32];
    stream.read_exact(&mut digest)?;
    hmac::verify(
        &key,
        &[b"mocu-desktop-v1/server".as_slice(), &challenge].concat(),
        &digest,
    )
    .map_err(|_| {
        "Could not authenticate the Mocu desktop session. Try again if Mocu just restarted."
    })?;
    stream.write_all(proof(&key, b"mocu-desktop-v1/client", &challenge, payload).as_ref())?;
    stream.write_all(&(payload.len() as u32).to_be_bytes())?;
    stream.write_all(payload)?;
    stream.set_read_timeout(Some(Duration::from_secs(35)))?;
    let mut length = [0; 4];
    stream.read_exact(&mut length)?;
    let size = u32::from_be_bytes(length) as usize;
    if size == 0 || size > LIMIT {
        return Err("Invalid desktop CLI response size.".into());
    }
    let mut response = vec![0; size];
    stream.read_exact(&mut response)?;
    stream.read_exact(&mut digest)?;
    hmac::verify(
        &key,
        &[
            b"mocu-desktop-v1/response".as_slice(),
            &challenge,
            &response,
        ]
        .concat(),
        &digest,
    )
    .map_err(|_| "Invalid Mocu desktop response signature.")?;
    let envelope: Value = serde_json::from_slice(&response)?;
    if envelope["ok"] != true {
        return Err(envelope["error"]
            .as_str()
            .unwrap_or("Desktop CLI operation failed.")
            .to_owned()
            .into());
    }
    Ok(envelope["result"].clone())
}

fn run() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = env::args().skip(1).collect();
    let args = match args.first().map(String::as_str) {
        Some("desktop") => &args[1..],
        _ => &args[..],
    };
    let Some(command) = args
        .first()
        .map(String::as_str)
        .filter(|name| !matches!(*name, "--help" | "-h" | "help"))
    else {
        println!("{USAGE}");
        return Ok(());
    };
    let raw = match &args[1..] {
        [] => "{}".into(),
        [flag, value] if flag == "--json" => value.clone(),
        [flag, path] if flag == "--file" => {
            let mut raw = String::new();
            fs::File::open(path)?
                .take((LIMIT + 1) as u64)
                .read_to_string(&mut raw)?;
            raw
        }
        [flag] if flag == "--stdin" => {
            let mut raw = String::new();
            io::stdin()
                .take((LIMIT + 1) as u64)
                .read_to_string(&mut raw)?;
            raw
        }
        _ => return Err(USAGE.into()),
    };
    if raw.len() > LIMIT {
        return Err("Desktop CLI request is too large.".into());
    }
    let input: Value = serde_json::from_str(raw.trim_start_matches('\u{feff}'))?;
    if !input.is_object() {
        return Err("Arguments must be a JSON object.".into());
    }
    let payload = serde_json::to_vec(&json!({ "command": command, "args": input }))?;
    if payload.len() > LIMIT {
        return Err("Desktop CLI request is too large.".into());
    }
    let result = request(&payload, load_session()?)?;
    let mut stdout = io::stdout().lock();
    serde_json::to_writer_pretty(&mut stdout, &result)?;
    writeln!(stdout)?;
    Ok(())
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("{error}");
            ExitCode::FAILURE
        }
    }
}
