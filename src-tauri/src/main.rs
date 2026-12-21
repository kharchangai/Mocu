// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // OpenSSH's password prompt launches this executable with a private,
    // short-lived child environment and reads its redirected stdout.
    if let Some(secret) = std::env::var_os("MOCU_SSH_ASKPASS_SECRET") {
        use std::io::Write;
        let mut output = std::io::stdout().lock();
        let _ = writeln!(output, "{}", secret.to_string_lossy());
        return;
    }
    mocu_lib::run()
}
