use base64::{
    engine::general_purpose::{STANDARD, STANDARD_NO_PAD},
    Engine,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{BufRead, BufReader, Read, Write},
    net::{TcpListener, TcpStream},
    path::{Path, PathBuf},
    process::{Child, Command, Output, Stdio},
    sync::{mpsc, Arc, Mutex, OnceLock},
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, State};

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SshAddress {
    host: String,
    port: u16,
    user: String,
}

impl SshAddress {
    fn validate(&self) -> Result<(), String> {
        let host = &self.host;
        if host.is_empty()
            || host.len() > 253
            || host.starts_with('-')
            || self.port == 0
            || !host
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b".-_:".contains(&c))
            || self.user.is_empty()
            || self.user.len() > 64
            || self.user.starts_with('-')
            || !self
                .user
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"_-.".contains(&c))
        {
            return Err("Enter a valid SSH host, port and Linux username.".into());
        }
        Ok(())
    }
    fn known_host(&self) -> String {
        if self.port == 22 {
            self.host.clone()
        } else {
            format!("[{}]:{}", self.host, self.port)
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostIdentity {
    key: String,
    algorithm: String,
    fingerprint: String,
}

const HOST_KEY_ALGORITHMS: &str = "ssh-ed25519,ecdsa-sha2-nistp256,ecdsa-sha2-nistp384,ecdsa-sha2-nistp521,rsa-sha2-512,rsa-sha2-256";

fn ssh_string<'a>(bytes: &mut &'a [u8]) -> Option<&'a [u8]> {
    let length = u32::from_be_bytes(bytes.get(..4)?.try_into().ok()?) as usize;
    let remaining = bytes.get(4..)?;
    let value = remaining.get(..length)?;
    *bytes = remaining.get(length..)?;
    Some(value)
}

fn key_algorithms(key_type: &str) -> Result<&'static str, String> {
    match key_type {
        "ssh-ed25519" => Ok("ssh-ed25519"),
        "ecdsa-sha2-nistp256" => Ok("ecdsa-sha2-nistp256"),
        "ecdsa-sha2-nistp384" => Ok("ecdsa-sha2-nistp384"),
        "ecdsa-sha2-nistp521" => Ok("ecdsa-sha2-nistp521"),
        // RSA public keys are encoded as ssh-rsa, but OpenSSH signs them using SHA-2.
        "ssh-rsa" => Ok("rsa-sha2-512,rsa-sha2-256"),
        _ => Err("Unsupported SSH host key algorithm.".into()),
    }
}

fn identity(key: &str) -> Result<HostIdentity, String> {
    let decoded = STANDARD.decode(key).map_err(|_| "Invalid SSH host key.")?;
    let mut fields = decoded.as_slice();
    let key_type = ssh_string(&mut fields)
        .and_then(|value| std::str::from_utf8(value).ok())
        .ok_or("Invalid SSH host key type.")?;
    key_algorithms(key_type)?;
    let valid = match key_type {
        "ssh-ed25519" => ssh_string(&mut fields).is_some_and(|value| value.len() == 32),
        "ssh-rsa" => {
            let exponent = ssh_string(&mut fields);
            let modulus = ssh_string(&mut fields);
            exponent.is_some_and(|value| !value.is_empty() && value[0] < 128)
                && modulus.is_some_and(|value| !value.is_empty() && value[0] < 128)
        }
        _ => {
            let curve = ssh_string(&mut fields);
            let point = ssh_string(&mut fields);
            let expected = match key_type {
                "ecdsa-sha2-nistp256" => (b"nistp256".as_slice(), 65),
                "ecdsa-sha2-nistp384" => (b"nistp384".as_slice(), 97),
                _ => (b"nistp521".as_slice(), 133),
            };
            curve == Some(expected.0)
                && point.is_some_and(|value| value.len() == expected.1 && value[0] == 4)
        }
    };
    if !valid || !fields.is_empty() {
        return Err("Invalid SSH host key data.".into());
    }
    Ok(HostIdentity {
        key: key.into(),
        algorithm: key_type.into(),
        fingerprint: format!("SHA256:{}", STANDARD_NO_PAD.encode(Sha256::digest(decoded))),
    })
}

fn known_host_identity(contents: &str) -> Result<HostIdentity, String> {
    let line = contents
        .lines()
        .find(|line| !line.trim().is_empty() && !line.starts_with('#'))
        .ok_or("No SSH host key was received.")?;
    let mut fields = line.split_whitespace();
    let _host = fields.next().ok_or("Invalid SSH host key record.")?;
    let algorithm = fields.next().ok_or("Invalid SSH host key record.")?;
    let host = identity(fields.next().ok_or("Invalid SSH host key record.")?)?;
    if host.algorithm != algorithm {
        return Err("SSH host key type does not match its data.".into());
    }
    Ok(host)
}

#[derive(Deserialize, Serialize)]
struct ModelCredentials {
    name: String,
    base: String,
    key: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallRequest {
    address: SshAddress,
    host_key: String,
    password: Option<String>,
    use_key: bool,
    sudo_password: Option<String>,
    identity_file: Option<String>,
    models: Vec<ModelCredentials>,
    vision: Option<ModelCredentials>,
    extension_profile: Option<serde_json::Value>,
    desktop_worker: bool,
    desktop_model: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepairRequest {
    password: Option<String>,
    use_key: bool,
    sudo_password: Option<String>,
    identity_file: Option<String>,
    desktop_worker: bool,
    desktop_model: Option<String>,
    existing_desktop_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateRequest {
    vision: Option<ModelCredentials>,
    client_id: Option<String>,
    extension_profile: Option<serde_json::Value>,
    password: Option<String>,
    use_key: bool,
    sudo_password: Option<String>,
    identity_file: Option<String>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ManagedVps {
    address: SshAddress,
    local_port: u16,
}
impl ManagedVps {
    fn url(&self) -> String {
        format!("http://127.0.0.1:{}", self.local_port)
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledVps {
    url: String,
    pairing_code: String,
    desktop_pairing_code: Option<String>,
    desktop_model: Option<String>,
}

struct Tunnel {
    process: Child,
    port: u16,
    profile_url: String,
}

#[derive(Default)]
pub struct VpsManager(Arc<Mutex<Option<Tunnel>>>, Arc<Mutex<()>>);
impl VpsManager {
    pub fn stop(&self) {
        if let Ok(mut child) = self.0.lock() {
            stop_child(&mut child);
        }
    }
}

fn stop_child(child: &mut Option<Tunnel>) {
    if let Some(mut old) = child.take() {
        let _ = old.process.kill();
        let _ = old.process.wait();
    }
}

// The saved port identifies the paired profile. A tunnel may use a different local port.
fn reserve_tunnel_port(preferred: u16) -> Result<TcpListener, String> {
    TcpListener::bind(("127.0.0.1", preferred))
        .or_else(|_| TcpListener::bind(("127.0.0.1", 0)))
        .map_err(|e| format!("Could not reserve a private SSH tunnel port: {e}"))
}

fn directory(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_local_data_dir()
        .map(|dir| dir.join("personal-server"))
        .map_err(|e| e.to_string())
}
fn config(dir: &Path) -> Result<Option<ManagedVps>, String> {
    match fs::read(dir.join("connection.json")) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map(Some)
            .map_err(|_| "Saved server connection is invalid.".into()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

fn command(program: &str) -> Command {
    #[cfg(windows)]
    let mut cmd = {
        use std::os::windows::process::CommandExt;
        let system = std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into());
        let path = PathBuf::from(system)
            .join("System32")
            .join("OpenSSH")
            .join(format!("{program}.exe"));
        let mut cmd = Command::new(path);
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
        cmd
    };
    #[cfg(not(windows))]
    let mut cmd = Command::new(program);
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    cmd
}

fn captured(mut cmd: Command, input: Option<Vec<u8>>, timeout: Duration) -> Result<Output, String> {
    if input.is_some() {
        cmd.stdin(Stdio::piped());
    }
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Could not start OpenSSH: {e}"))?;
    let mut stdout = child.stdout.take().ok_or("Missing SSH output")?;
    let mut stderr = child.stderr.take().ok_or("Missing SSH error output")?;
    let out = thread::spawn(move || {
        let mut bytes = Vec::new();
        stdout.read_to_end(&mut bytes).map(|_| bytes)
    });
    let err = thread::spawn(move || {
        let mut bytes = Vec::new();
        stderr.read_to_end(&mut bytes).map(|_| bytes)
    });
    let writer = input.map(|bytes| {
        let mut stdin = child.stdin.take().expect("SSH input pipe");
        thread::spawn(move || stdin.write_all(&bytes))
    });
    let started = Instant::now();
    let status = loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            break status;
        }
        if started.elapsed() > timeout {
            let _ = child.kill();
            let _ = child.wait();
            return Err("SSH operation timed out. Check the VPS and try again.".into());
        }
        thread::sleep(Duration::from_millis(100));
    };
    if let Some(writer) = writer {
        let _ = writer.join();
    }
    let stdout = out
        .join()
        .map_err(|_| "SSH output reader failed")?
        .map_err(|e| e.to_string())?;
    let stderr = err
        .join()
        .map_err(|_| "SSH error reader failed")?
        .map_err(|e| e.to_string())?;
    Ok(Output {
        status,
        stdout,
        stderr,
    })
}

fn ssh(address: &SshAddress, known_hosts: &Path, algorithms: &str, strict: &str) -> Command {
    let mut cmd = command("ssh");
    cmd.args([
        "-F",
        "none",
        "-T",
        "-p",
        &address.port.to_string(),
        "-l",
        &address.user,
        "-o",
        strict,
        "-o",
        "GlobalKnownHostsFile=none",
        "-o",
        "CheckHostIP=no",
        "-o",
        "UpdateHostKeys=no",
        "-o",
        &format!("HostKeyAlgorithms={algorithms}"),
        "-o",
        "ConnectTimeout=15",
        "-o",
        "ServerAliveInterval=15",
        "-o",
        "ServerAliveCountMax=3",
        "-o",
        "ForwardAgent=no",
    ]);
    cmd.arg("-o")
        .arg(format!("UserKnownHostsFile=\"{}\"", known_hosts.display()));
    cmd
}

fn configure_login(
    cmd: &mut Command,
    password: Option<&str>,
    use_key: bool,
    identity_file: Option<&str>,
) -> Result<(), String> {
    if let Some(password) = password.filter(|s| !s.is_empty()) {
        if password.contains(['\n', '\r', '\0']) {
            return Err("Invalid SSH password.".into());
        }
        cmd.env(
            "SSH_ASKPASS",
            std::env::current_exe().map_err(|e| e.to_string())?,
        )
        .env("SSH_ASKPASS_REQUIRE", "force")
        .env("DISPLAY", "mocu")
        .env("MOCU_SSH_ASKPASS_SECRET", password)
        .args([
            "-o",
            if use_key {
                "PreferredAuthentications=publickey"
            } else {
                "PreferredAuthentications=password"
            },
            "-o",
            "NumberOfPasswordPrompts=1",
        ]);
    } else {
        cmd.args(["-o", "BatchMode=yes"]);
    }
    if use_key {
        if let Some(file) = identity_file.filter(|s| !s.is_empty()) {
            cmd.args(["-o", "IdentitiesOnly=yes", "-i"]).arg(file);
        }
    }
    Ok(())
}

fn probe_host(address: &SshAddress, dir: &Path) -> Result<HostIdentity, String> {
    address.validate()?;
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let temporary = dir.join(format!("probe-{}.known_hosts", uuid::Uuid::new_v4()));
    // Let SSH negotiate the key in an isolated file. No login credentials or
    // remote commands are used; the key is only pinned after UI confirmation.
    let mut cmd = ssh(
        address,
        &temporary,
        HOST_KEY_ALGORITHMS,
        "StrictHostKeyChecking=accept-new",
    );
    cmd.args([
        "-N",
        "-o",
        "BatchMode=yes",
        "-o",
        "PreferredAuthentications=none",
        "-o",
        "PubkeyAuthentication=no",
        "-o",
        "PasswordAuthentication=no",
        "-o",
        "KbdInteractiveAuthentication=no",
        "-o",
        "HostbasedAuthentication=no",
        "-o",
        "GSSAPIAuthentication=no",
        "-o",
        "HashKnownHosts=no",
        &address.host,
    ]);
    let result = captured(cmd, None, Duration::from_secs(20));
    let contents = fs::read_to_string(&temporary);
    let _ = fs::remove_file(&temporary);
    if let Ok(contents) = contents {
        return known_host_identity(&contents);
    }
    let output = result?;
    let detail = String::from_utf8_lossy(&output.stderr);
    let detail = detail.trim();
    Err(if detail.is_empty() {
        "Could not obtain an SSH host key. Check the VPS address and SSH port.".into()
    } else {
        format!("Could not obtain an SSH host key. {detail}")
    })
}

fn data_file(script: &mut String, name: &str, data: &[u8]) {
    script.push_str(&format!("base64 -d >\"$stage/{name}\" <<'MOCU_FILE_END'\n"));
    let encoded = STANDARD.encode(data);
    for chunk in encoded.as_bytes().chunks(4096) {
        script.push_str(std::str::from_utf8(chunk).expect("base64 is ASCII"));
        script.push('\n');
    }
    script.push_str("MOCU_FILE_END\n");
}

fn invoke_root_script(script: &mut String, sudo_password: Option<&str>) -> Result<(), String> {
    if let Some(password) = sudo_password.filter(|value| !value.is_empty()) {
        if password.contains(['\n', '\r', '\0']) {
            return Err("Invalid sudo password.".into());
        }
        data_file(script, "sudo-password", format!("{password}\n").as_bytes());
    }
    script.push_str(
        r#"if [ "$(id -u)" = 0 ]; then
  bash "$stage/install.sh" "$stage"
elif [ -s "$stage/sudo-password" ]; then
  exec 4<"$stage/sudo-password"
  rm -f "$stage/sudo-password"
  sudo -S -p '' bash "$stage/install.sh" "$stage" <&4
  exec 4<&-
else
  sudo -n bash "$stage/install.sh" "$stage"
fi
"#,
    );
    Ok(())
}

fn stage_extensions(script: &mut String, profile: &Option<serde_json::Value>) -> Result<(), String> {
    if let Some(value) = profile {
        let bytes = serde_json::to_vec(value).map_err(|e| e.to_string())?;
        if bytes.len() > 2 * 1024 * 1024 {
            return Err("Extension configuration exceeds 2 MiB.".into());
        }
        data_file(script, "extensions.json", &bytes);
    }
    Ok(())
}

fn stage_gui(script: &mut String, vision: Option<&ModelCredentials>) -> Result<(), String> {
    for (name, source) in [
        ("gui-linux.sh", include_str!("../../server/deploy/gui-linux.sh")),
        ("gui-session.sh", include_str!("../../server/deploy/gui-session.sh")),
        ("gui-manifest.json", include_str!("../../server/gui-extension/manifest.json")),
        ("gui-service-worker.js", include_str!("../../server/gui-extension/service-worker.js")),
        ("gui-browser-actions.js", include_str!("../../install-resources/extensions-default/mocu-browser-bridge/chrome-extension/browser-actions.js")),
        ("gui-popup.html", include_str!("../../install-resources/extensions-default/mocu-browser-bridge/chrome-extension/popup.html")),
        ("gui-popup.js", include_str!("../../install-resources/extensions-default/mocu-browser-bridge/chrome-extension/popup.js")),
    ] {
        data_file(
            script,
            name,
            source.trim_start_matches('\u{feff}').replace("\r\n", "\n").as_bytes(),
        );
    }
    if let Some(vision) = vision {
        data_file(script, "gui-vision.json", &serde_json::to_vec(vision).map_err(|e| e.to_string())?);
    }
    Ok(())
}

fn bootstrap(
    app: &AppHandle,
    request: &InstallRequest,
    public_key: &str,
) -> Result<Vec<u8>, String> {
    let resource = app
        .path()
        .resolve(
            "install-resources/server/mocu.mjs",
            tauri::path::BaseDirectory::Resource,
        )
        .map_err(|e| e.to_string())?;
    let bundle =
        fs::read(resource).map_err(|_| "The server bundle is missing. Rebuild or update Mocu.")?;
    let mut script =
        String::from("set -eu\numask 077\nstage=$(mktemp -d)\ntrap 'rm -rf -- \"$stage\"' EXIT\n");
    data_file(&mut script, "mocu.mjs", &bundle);
    data_file(
        &mut script,
        "install.sh",
        include_str!("../../server/deploy/install-linux.sh")
            .replace("\r\n", "\n")
            .as_bytes(),
    );
    data_file(
        &mut script,
        "mocu-coordinator.service",
        include_str!("../../server/deploy/mocu-coordinator.service")
            .replace("\r\n", "\n")
            .as_bytes(),
    );
    data_file(
        &mut script,
        "mocu-worker.service",
        include_str!("../../server/deploy/mocu-worker.service")
            .replace("\r\n", "\n")
            .as_bytes(),
    );
    data_file(
        &mut script,
        "terminal-linux.sh",
        include_str!("../../server/deploy/terminal-linux.sh")
            .replace("\r\n", "\n")
            .as_bytes(),
    );
    stage_gui(&mut script, request.vision.as_ref())?;
    stage_extensions(&mut script, &request.extension_profile)?;
    if !request.models.is_empty() {
        data_file(
            &mut script,
            "models.json",
            &serde_json::to_vec(&request.models).map_err(|e| e.to_string())?,
        );
    }
    if request.desktop_worker {
        data_file(
            &mut script,
            "desktop-worker.json",
            &serde_json::to_vec(&serde_json::json!({"model":request.desktop_model}))
                .map_err(|e| e.to_string())?,
        );
    }
    let key_line = format!(
        "restrict,port-forwarding,permitopen=\"127.0.0.1:8787\",command=\"/bin/false\" {}\n",
        public_key.trim()
    );
    data_file(&mut script, "authorized-key", key_line.as_bytes());
    invoke_root_script(&mut script, request.sudo_password.as_deref())?;
    script.push_str(
        r#"mkdir -p "$HOME/.ssh"
chmod 700 "$HOME/.ssh"
touch "$HOME/.ssh/authorized_keys"
chmod 600 "$HOME/.ssh/authorized_keys"
if ! grep -Fqx -f "$stage/authorized-key" "$HOME/.ssh/authorized_keys"; then
  printf '\n' >>"$HOME/.ssh/authorized_keys"
  cat "$stage/authorized-key" >>"$HOME/.ssh/authorized_keys"
fi
"#,
    );
    Ok(script.into_bytes())
}

fn start_tunnel(dir: &Path, profile: &ManagedVps, child: &mut Option<Tunnel>) -> Result<u16, String> {
    let profile_url = profile.url();
    if let Some(running) = child.as_mut() {
        if running.profile_url == profile_url
            && running.process.try_wait().map_err(|e| e.to_string())?.is_none()
        {
            return Ok(running.port);
        }
    }
    stop_child(child);
    profile.address.validate()?;
    let known_hosts = dir.join("known_hosts");
    let host = known_host_identity(&fs::read_to_string(&known_hosts).map_err(|e| e.to_string())?)?;

    for attempt in 0..3 {
        // Never reuse an unknown listener. Prefer the saved port, but choose another
        // when an older SSH process or a different application already occupies it.
        let listener = reserve_tunnel_port(if attempt == 0 { profile.local_port } else { 0 })?;
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        let mut cmd = ssh(
            &profile.address,
            &known_hosts,
            key_algorithms(&host.algorithm)?,
            "StrictHostKeyChecking=yes",
        );
        cmd.args([
            "-N", "-v",
            "-o", "BatchMode=yes",
            "-o", "IdentitiesOnly=yes",
            "-o", "ExitOnForwardFailure=yes",
            "-o", "ServerAliveInterval=15",
            "-o", "ServerAliveCountMax=2",
            "-o", "ClearAllForwardings=no",
            "-i",
        ])
        .arg(dir.join("tunnel-key"))
        .arg("-L")
        .arg(format!("127.0.0.1:{port}:127.0.0.1:8787"))
        .arg(&profile.address.host)
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
        drop(listener);
        let mut running = cmd.spawn()
            .map_err(|e| format!("Could not start the private SSH connection: {e}"))?;
        let (send, receive) = mpsc::channel();
        let stderr = running.stderr.take().expect("SSH stderr was piped");
        thread::spawn(move || {
            // Wait for OpenSSH itself to announce its authenticated session after
            // local forwarding setup. A TCP connect alone could reach a foreign listener.
            let mut reader = BufReader::new(stderr);
            let mut bytes = Vec::new();
            while reader.read_until(b'\n', &mut bytes).is_ok_and(|count| count > 0) {
                let line = String::from_utf8_lossy(&bytes);
                if line.contains("Entering interactive session.") {
                    let _ = send.send(true);
                } else {
                    let lower = line.to_ascii_lowercase();
                    if lower.contains("address already in use")
                        || lower.contains("cannot listen to port")
                        || lower.contains("could not request local forwarding")
                    {
                        let _ = send.send(false);
                    }
                }
                bytes.clear();
            }
        });
        let started = Instant::now();
        let mut ready = false;
        let mut collision = false;
        loop {
            while let Ok(event) = receive.try_recv() {
                if event { ready = true; } else { collision = true; }
            }
            if collision || running.try_wait().map_err(|e| e.to_string())?.is_some() {
                break;
            }
            if ready
                && TcpStream::connect(("127.0.0.1", port)).is_ok()
                && running.try_wait().map_err(|e| e.to_string())?.is_none()
            {
                *child = Some(Tunnel { process: running, port, profile_url });
                return Ok(port);
            }
            if started.elapsed() > Duration::from_secs(30) {
                let _ = running.kill();
                let _ = running.wait();
                return Err("Could not establish the private SSH connection.".into());
            }
            thread::sleep(Duration::from_millis(100));
        }
        let _ = running.kill();
        let _ = running.wait();
        // The stderr reader may still be draining when the process exits.
        if !collision {
            while let Ok(event) = receive.recv_timeout(Duration::from_millis(250)) {
                if !event { collision = true; break; }
            }
        }
        if !collision {
            return Err("Private SSH connection failed. Check whether the VPS accepts the installed forwarding key and permits TCP forwarding.".into());
        }
    }
    Err("Could not reserve a local port for the private SSH connection. Mocu will retry automatically.".into())
}

async fn blocking<T: Send + 'static>(
    task: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn vps_probe(app: AppHandle, address: SshAddress) -> Result<HostIdentity, String> {
    blocking(move || probe_host(&address, &directory(&app)?)).await
}

#[tauri::command]
pub async fn vps_install(
    app: AppHandle,
    manager: State<'_, VpsManager>,
    request: InstallRequest,
) -> Result<InstalledVps, String> {
    let setup = manager.1.clone();
    let manager = manager.0.clone();
    blocking(move || {
        let _setup = setup.lock().map_err(|_| "Server setup lock unavailable")?;
        request.address.validate()?;
        let host = identity(&request.host_key)?;
        let dir = directory(&app)?;
        if config(&dir)?.is_some() {
            return Err(
                "Disconnect the existing managed server before installing another one.".into(),
            );
        }
        if request.models.len() > 16 {
            return Err("Too many configured models.".into());
        }
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let known_hosts = dir.join("known_hosts");
        fs::write(
            &known_hosts,
            format!(
                "{} {} {}\n",
                request.address.known_host(),
                host.algorithm,
                host.key
            ),
        )
        .map_err(|e| e.to_string())?;
        let key = dir.join("tunnel-key");
        if !key.is_file() || !dir.join("tunnel-key.pub").is_file() {
            let mut cmd = command("ssh-keygen");
            cmd.args([
                "-q",
                "-t",
                "ed25519",
                "-N",
                "",
                "-C",
                "mocu-personal-server",
                "-f",
            ])
            .arg(&key);
            let result = captured(cmd, None, Duration::from_secs(20))?;
            if !result.status.success() {
                return Err("Could not create the private forwarding key.".into());
            }
        }
        let public_key =
            fs::read_to_string(dir.join("tunnel-key.pub")).map_err(|e| e.to_string())?;
        let fields: Vec<_> = public_key.split_whitespace().collect();
        if fields.len() < 2 || fields[0] != "ssh-ed25519" {
            return Err("Invalid local forwarding key.".into());
        }
        if identity(fields[1])?.algorithm != "ssh-ed25519" {
            return Err("Invalid local forwarding key.".into());
        }
        let public_key = format!("ssh-ed25519 {} mocu-personal-server", fields[1]);
        let script = bootstrap(&app, &request, &public_key)?;
        let mut cmd = ssh(
            &request.address,
            &known_hosts,
            key_algorithms(&host.algorithm)?,
            "StrictHostKeyChecking=yes",
        );
        configure_login(
            &mut cmd,
            request.password.as_deref(),
            request.use_key,
            request.identity_file.as_deref(),
        )?;
        cmd.arg(&request.address.host).arg("bash -s");
        let result = captured(cmd, Some(script), Duration::from_secs(1800))?;
        if !result.status.success() {
            let mut detail = String::from_utf8_lossy(&result.stderr).into_owned();
            for secret in request
                .password
                .iter()
                .chain(request.sudo_password.iter())
                .chain(request.models.iter().map(|m| &m.key))
            {
                if !secret.is_empty() {
                    detail = detail.replace(secret, "[redacted]");
                }
            }
            let tail: String = detail
                .chars()
                .rev()
                .take(1800)
                .collect::<Vec<_>>()
                .into_iter()
                .rev()
                .collect();
            return Err(format!("VPS installation failed. {}", tail.trim()));
        }
        let stdout = String::from_utf8_lossy(&result.stdout);
        let code = stdout
            .lines()
            .find_map(|line| line.strip_prefix("MOCU_PAIRING_CODE="))
            .filter(|code| code.len() == 48 && code.bytes().all(|b| b.is_ascii_hexdigit()))
            .ok_or("Server did not return a pairing code.")?;
        let desktop_pairing_code = stdout
            .lines()
            .find_map(|line| line.strip_prefix("MOCU_DESKTOP_PAIRING_CODE="))
            .filter(|code| code.len() == 48 && code.bytes().all(|b| b.is_ascii_hexdigit()))
            .map(str::to_owned);
        if request.desktop_worker && desktop_pairing_code.is_none() {
            return Err("Server did not return the desktop worker pairing code.".into());
        }
        let local_port = TcpListener::bind(("127.0.0.1", 0))
            .and_then(|socket| socket.local_addr())
            .map_err(|e| e.to_string())?
            .port();
        let profile = ManagedVps {
            address: request.address,
            local_port,
        };
        let mut child = manager
            .lock()
            .map_err(|_| "Server connection lock unavailable")?;
        start_tunnel(&dir, &profile, &mut child)?;
        let temporary = dir.join("connection.json.tmp");
        if let Err(error) = fs::write(
            &temporary,
            serde_json::to_vec(&profile).map_err(|e| e.to_string())?,
        )
        .and_then(|_| fs::rename(&temporary, dir.join("connection.json")))
        {
            stop_child(&mut child);
            return Err(error.to_string());
        }
        Ok(InstalledVps {
            url: profile.url(),
            pairing_code: code.into(),
            desktop_pairing_code,
            desktop_model: request.desktop_model,
        })
    })
    .await
}

#[tauri::command]
pub async fn vps_repair_pairing(
    app: AppHandle,
    manager: State<'_, VpsManager>,
    request: RepairRequest,
) -> Result<InstalledVps, String> {
    let setup = manager.1.clone();
    let manager = manager.0.clone();
    blocking(move || {
        let _setup=setup.lock().map_err(|_|"Server setup lock unavailable")?;
        let dir=directory(&app)?;
        let profile=config(&dir)?.ok_or("No managed server is configured.")?;
        profile.address.validate()?;
        let known_hosts=dir.join("known_hosts");
        let host=known_host_identity(&fs::read_to_string(&known_hosts).map_err(|e|e.to_string())?)?;
        let mut script=String::from("set -eu\numask 077\nstage=$(mktemp -d)\ntrap 'rm -rf -- \"$stage\"' EXIT\n");
        data_file(&mut script,"install.sh",include_str!("../../server/deploy/repair-pairing-linux.sh").replace("\r\n","\n").as_bytes());
        data_file(&mut script,"recovery.json",&serde_json::to_vec(&serde_json::json!({"desktopWorker":request.desktop_worker,"desktopModel":request.desktop_model,"existingDesktopId":request.existing_desktop_id})).map_err(|e|e.to_string())?);
        invoke_root_script(&mut script,request.sudo_password.as_deref())?;
        let mut cmd=ssh(&profile.address,&known_hosts,key_algorithms(&host.algorithm)?,"StrictHostKeyChecking=yes");
        configure_login(&mut cmd,request.password.as_deref(),request.use_key,request.identity_file.as_deref())?;
        cmd.arg(&profile.address.host).arg("bash -s");
        let result=captured(cmd,Some(script.into_bytes()),Duration::from_secs(60))?;
        if !result.status.success() {
            let mut detail=String::from_utf8_lossy(&result.stderr).into_owned();
            for secret in request.password.iter().chain(request.sudo_password.iter()) {if !secret.is_empty(){detail=detail.replace(secret,"[redacted]");}}
            return Err(format!("Pairing repair failed: {}",detail.trim()));
        }
        let stdout=String::from_utf8_lossy(&result.stdout);
        let find_code=|prefix:&str|stdout.lines().find_map(|line|line.strip_prefix(prefix)).filter(|code|code.len()==48&&code.bytes().all(|b|b.is_ascii_hexdigit())).map(str::to_owned);
        let pairing_code=find_code("MOCU_PAIRING_CODE=").ok_or("Server did not return a fresh pairing code.")?;
        let desktop_pairing_code=find_code("MOCU_DESKTOP_PAIRING_CODE=");
        let mut child=manager.lock().map_err(|_|"Server connection lock unavailable")?;
        start_tunnel(&dir,&profile,&mut child)?;
        Ok(InstalledVps{url:profile.url(),pairing_code,desktop_pairing_code,desktop_model:request.desktop_model})
    }).await
}

#[tauri::command]
pub async fn vps_update_server(
    app: AppHandle,
    manager: State<'_, VpsManager>,
    request: UpdateRequest,
) -> Result<(), String> {
    let setup = manager.1.clone();
    blocking(move || {
        let _setup = setup.lock().map_err(|_| "Server setup lock unavailable")?;
        let dir = directory(&app)?;
        let profile = config(&dir)?.ok_or("No managed server is configured.")?;
        profile.address.validate()?;
        let known_hosts = dir.join("known_hosts");
        let host =
            known_host_identity(&fs::read_to_string(&known_hosts).map_err(|e| e.to_string())?)?;
        let resource = app
            .path()
            .resolve(
                "install-resources/server/mocu.mjs",
                tauri::path::BaseDirectory::Resource,
            )
            .map_err(|e| e.to_string())?;
        let bundle = fs::read(resource)
            .map_err(|_| "The server bundle is missing. Rebuild or update Mocu.")?;
        let mut script = String::from(
            "set -eu\numask 077\nstage=$(mktemp -d)\ntrap 'rm -rf -- \"$stage\"' EXIT\n",
        );
        data_file(&mut script, "mocu.mjs", &bundle);
        data_file(
            &mut script,
            "terminal-linux.sh",
            include_str!("../../server/deploy/terminal-linux.sh")
                .replace("\r\n", "\n")
                .as_bytes(),
        );
        stage_gui(&mut script, request.vision.as_ref())?;
        stage_extensions(&mut script, &request.extension_profile)?;
        if let Some(id) = &request.client_id { data_file(&mut script, "extension-client.json", &serde_json::to_vec(id).map_err(|e| e.to_string())?); }
        data_file(
            &mut script,
            "install.sh",
            include_str!("../../server/deploy/update-linux.sh")
                .replace("\r\n", "\n")
                .as_bytes(),
        );
        invoke_root_script(&mut script, request.sudo_password.as_deref())?;
        let mut cmd = ssh(
            &profile.address,
            &known_hosts,
            key_algorithms(&host.algorithm)?,
            "StrictHostKeyChecking=yes",
        );
        configure_login(
            &mut cmd,
            request.password.as_deref(),
            request.use_key,
            request.identity_file.as_deref(),
        )?;
        cmd.arg(&profile.address.host).arg("bash -s");
        let result = captured(cmd, Some(script.into_bytes()), Duration::from_secs(1800))?;
        if !result.status.success() {
            let mut detail = String::from_utf8_lossy(&result.stderr).into_owned();
            for secret in request.password.iter().chain(request.sudo_password.iter()) {
                if !secret.is_empty() {
                    detail = detail.replace(secret, "[redacted]");
                }
            }
            return Err(format!("Server update failed: {}", detail.trim()));
        }
        if !String::from_utf8_lossy(&result.stdout)
            .lines()
            .any(|line| line == "MOCU_UPDATE_OK")
        {
            return Err("Server did not confirm the update.".into());
        }
        Ok(())
    })
    .await
}

#[tauri::command]
pub fn vps_profile(app: AppHandle) -> Result<Option<ManagedVps>, String> {
    config(&directory(&app)?)
}

async fn ensure_tunnel(app: AppHandle, manager: &VpsManager, url: String) -> Result<String, String> {
    let manager = manager.0.clone();
    blocking(move || {
        let dir = directory(&app)?;
        let mut child = manager.lock().map_err(|_| "Server connection lock unavailable")?;
        let profile = config(&dir)?.ok_or("The personal server was disconnected.")?;
        if profile.url() != url {
            return Err("The personal server connection changed.".into());
        }
        let port = start_tunnel(&dir, &profile, &mut child)?;
        Ok(format!("http://127.0.0.1:{port}"))
    }).await
}

#[tauri::command]
pub async fn vps_ensure(
    app: AppHandle,
    manager: State<'_, VpsManager>,
    url: String,
) -> Result<(), String> {
    ensure_tunnel(app, &manager, url).await.map(|_| ())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VpsHttpRequest {
    url: String,
    path: String,
    method: String,
    token: String,
    body: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VpsHttpResponse {
    status: u16,
    content_type: String,
    body: String,
}

async fn request_local_server(request: VpsHttpRequest) -> Result<VpsHttpResponse, String> {
    use tauri_plugin_http::reqwest::{self, Client, Method};
    static HTTP: OnceLock<Result<Client, String>> = OnceLock::new();
    if !request.path.starts_with('/')
        || request.path.starts_with("//")
        || request.path.contains(['\r', '\n', '\\', '#'])
    {
        return Err("Invalid personal server API path.".into());
    }
    let endpoint = reqwest::Url::parse(&request.url).map_err(|_| "Invalid personal server URL.")?;
    if endpoint.scheme() != "http"
        || endpoint.host_str() != Some("127.0.0.1")
        || endpoint.port().is_none()
        || !endpoint.username().is_empty()
        || endpoint.password().is_some()
    {
        return Err("Personal server requests must use the private local SSH port.".into());
    }
    let method =
        Method::from_bytes(request.method.as_bytes()).map_err(|_| "Invalid HTTP method.")?;
    let client = HTTP
        .get_or_init(|| {
            Client::builder()
                .no_proxy()
                .redirect(reqwest::redirect::Policy::none())
                .connect_timeout(Duration::from_secs(10))
                .timeout(Duration::from_secs(30))
                .build()
                .map_err(|e| e.to_string())
        })
        .as_ref()
        .map_err(Clone::clone)?;
    let mut call = client
        .request(method, format!("{}{}", request.url, request.path))
        .header(reqwest::header::CONTENT_TYPE, "application/json")
        .header(reqwest::header::ACCEPT, "application/json");
    if !request.token.is_empty() {
        call = call.bearer_auth(request.token);
    }
    if let Some(body) = request.body {
        call = call.body(body);
    }
    let response = call
        .send()
        .await
        .map_err(|e| format!("Private server HTTP request failed: {e:#}"))?;
    let status = response.status().as_u16();
    let content_type = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("")
        .to_owned();
    let bytes = response
        .bytes()
        .await
        .map_err(|e| format!("Private server response was interrupted (HTTP {status}): {e}"))?;
    let body = String::from_utf8(bytes.to_vec())
        .map_err(|_| format!("Private server returned invalid UTF-8 (HTTP {status})."))?;
    Ok(VpsHttpResponse {
        status,
        content_type,
        body,
    })
}

#[tauri::command]
pub async fn vps_http(
    app: AppHandle,
    manager: State<'_, VpsManager>,
    mut request: VpsHttpRequest,
) -> Result<VpsHttpResponse, String> {
    // Keep the paired profile and queued job identity stable. Only native transport
    // sees the current private port, and never sends tokens to an occupied saved port.
    request.url = ensure_tunnel(app, &manager, request.url.clone()).await?;
    request_local_server(request).await
}

#[tauri::command]
pub async fn vps_disconnect(app: AppHandle, manager: State<'_, VpsManager>) -> Result<(), String> {
    let setup = manager.1.clone();
    let manager = manager.0.clone();
    blocking(move || {
        let _setup = setup.lock().map_err(|_| "Server setup lock unavailable")?;
        let mut child = manager
            .lock()
            .map_err(|_| "Server connection lock unavailable")?;
        stop_child(&mut child);
        match fs::remove_file(directory(&app)?.join("connection.json")) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(e.to_string()),
        }
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn occupied_saved_port_is_replaced_without_changing_the_profile() {
        let occupied = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let saved_port = occupied.local_addr().unwrap().port();
        let profile = ManagedVps {
            address: SshAddress { host: "example.test".into(), port: 22, user: "user".into() },
            local_port: saved_port,
        };
        let saved_url = profile.url();
        let alternative = reserve_tunnel_port(saved_port).unwrap();
        assert_ne!(alternative.local_addr().unwrap().port(), saved_port);
        assert_eq!(profile.url(), saved_url);
        // The existing listener belongs to someone else and remains open.
        assert!(TcpStream::connect(occupied.local_addr().unwrap()).is_ok());
        assert!(TcpStream::connect(alternative.local_addr().unwrap()).is_ok());
    }

    #[test]
    fn available_saved_port_can_be_reused() {
        let reserved = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = reserved.local_addr().unwrap().port();
        drop(reserved);
        assert_eq!(reserve_tunnel_port(port).unwrap().local_addr().unwrap().port(), port);
    }

    #[test]
    fn private_http_reads_the_complete_chunked_pairing_response() {
        use std::io::{BufRead, BufReader};
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let expected =
            r#"{"id":"fixture","role":"client","scope":"personal","token":"fixture-token"}"#;
        let server = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut reader = BufReader::new(&mut stream);
            let mut line = String::new();
            reader.read_line(&mut line).unwrap();
            assert!(line.starts_with("POST /v1/pairings/redeem HTTP/1.1"));
            let mut length = 0;
            loop {
                line.clear();
                reader.read_line(&mut line).unwrap();
                if line == "\r\n" {
                    break;
                }
                if let Some(value) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                    length = value.trim().parse::<usize>().unwrap();
                }
            }
            let mut body = vec![0; length];
            reader.read_exact(&mut body).unwrap();
            assert_eq!(body, b"{\"code\":\"fixture\"}");
            drop(reader);
            stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n").unwrap();
            for chunk in expected.as_bytes().chunks(13) {
                write!(stream, "{:X}\r\n", chunk.len()).unwrap();
                stream.write_all(chunk).unwrap();
                stream.write_all(b"\r\n").unwrap();
            }
            stream.write_all(b"0\r\n\r\n").unwrap();
        });
        let response = tauri::async_runtime::block_on(request_local_server(VpsHttpRequest {
            url,
            path: "/v1/pairings/redeem".into(),
            method: "POST".into(),
            token: "".into(),
            body: Some(r#"{"code":"fixture"}"#.into()),
        }))
        .unwrap();
        server.join().unwrap();
        assert_eq!(response.status, 200);
        assert_eq!(response.body, expected);
    }

    fn public_key(fields: &[&[u8]]) -> String {
        let mut blob = Vec::new();
        for field in fields {
            blob.extend((field.len() as u32).to_be_bytes());
            blob.extend_from_slice(field);
        }
        STANDARD.encode(blob)
    }

    #[test]
    fn host_key_identity_validates_wire_format() {
        let mut blob = b"\x00\x00\x00\x0bssh-ed25519\x00\x00\x00\x20".to_vec();
        blob.extend([0u8; 32]);
        let host = identity(&STANDARD.encode(blob)).unwrap();
        assert!(host.fingerprint.starts_with("SHA256:"));
        assert_eq!(host.algorithm, "ssh-ed25519");
        assert!(identity("AAAA").is_err());
    }

    #[test]
    fn accepts_rsa_and_ecdsa_host_keys_and_pins_the_negotiated_algorithm() {
        let rsa = public_key(&[b"ssh-rsa", &[1, 0, 1], &[0, 128, 1]]);
        let host = known_host_identity(&format!("[server]:2222 ssh-rsa {rsa}\n")).unwrap();
        assert_eq!(host.algorithm, "ssh-rsa");
        assert_eq!(
            key_algorithms(&host.algorithm).unwrap(),
            "rsa-sha2-512,rsa-sha2-256"
        );
        assert!(known_host_identity(&format!("server ssh-ed25519 {rsa}")).is_err());

        for (algorithm, curve, length) in [
            ("ecdsa-sha2-nistp256", "nistp256", 65),
            ("ecdsa-sha2-nistp384", "nistp384", 97),
            ("ecdsa-sha2-nistp521", "nistp521", 133),
        ] {
            let mut point = vec![0; length];
            point[0] = 4;
            let key = public_key(&[algorithm.as_bytes(), curve.as_bytes(), &point]);
            let host = identity(&key).unwrap();
            assert_eq!(host.algorithm, algorithm);
            assert_eq!(key_algorithms(&host.algorithm).unwrap(), algorithm);
            assert!(identity(&public_key(&[
                algorithm.as_bytes(),
                curve.as_bytes(),
                &point[..length - 1]
            ]))
            .is_err());
        }
        assert!(identity(&public_key(&[b"ssh-dss", &[1]])).is_err());
        assert!(identity(&public_key(&[b"ssh-rsa", &[1]])).is_err());
    }
    #[test]
    fn address_rejects_ssh_option_injection() {
        for host in ["-oProxyCommand", "host; id", "host/name", "host\n"] {
            assert!(SshAddress {
                host: host.into(),
                port: 22,
                user: "root".into()
            }
            .validate()
            .is_err());
        }
        assert!(SshAddress {
            host: "2001:db8::1".into(),
            port: 2222,
            user: "root".into()
        }
        .validate()
        .is_ok());
    }
}
