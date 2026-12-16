use serde::{de::DeserializeOwned, Serialize};
use std::{ffi::c_void, fs, io::ErrorKind, path::PathBuf, ptr};
use tauri::{AppHandle, Manager};

#[repr(C)]
struct Blob {
    len: u32,
    data: *mut u8,
}

#[link(name = "crypt32")]
extern "system" {
    fn CryptProtectData(
        input: *const Blob,
        description: *const u16,
        entropy: *const Blob,
        reserved: *mut c_void,
        prompt: *mut c_void,
        flags: u32,
        output: *mut Blob,
    ) -> i32;
    fn CryptUnprotectData(
        input: *const Blob,
        description: *mut *mut u16,
        entropy: *const Blob,
        reserved: *mut c_void,
        prompt: *mut c_void,
        flags: u32,
        output: *mut Blob,
    ) -> i32;
}

#[link(name = "kernel32")]
extern "system" {
    fn LocalFree(memory: *mut c_void) -> *mut c_void;
}

fn protect(bytes: &mut [u8], encrypt: bool) -> Result<Vec<u8>, String> {
    let input = Blob {
        len: bytes
            .len()
            .try_into()
            .map_err(|_| "ChatGPT session is too large.")?,
        data: bytes.as_mut_ptr(),
    };
    let mut output = Blob {
        len: 0,
        data: ptr::null_mut(),
    };
    // DPAPI uses the current Windows user and suppresses system prompts.
    unsafe {
        let success = if encrypt {
            CryptProtectData(
                &input,
                ptr::null(),
                ptr::null(),
                ptr::null_mut(),
                ptr::null_mut(),
                1,
                &mut output,
            )
        } else {
            CryptUnprotectData(
                &input,
                ptr::null_mut(),
                ptr::null(),
                ptr::null_mut(),
                ptr::null_mut(),
                1,
                &mut output,
            )
        };
        if success == 0 || output.data.is_null() || output.len == 0 {
            if !output.data.is_null() {
                LocalFree(output.data.cast());
            }
            return Err("Windows could not unlock or protect the ChatGPT session.".into());
        }
        let result = std::slice::from_raw_parts(output.data, output.len as usize).to_vec();
        LocalFree(output.data.cast());
        Ok(result)
    }
}

fn session_path(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_local_data_dir()
        .map(|dir| dir.join("chatgpt-session.dpapi"))
        .map_err(|_| "Could not locate the ChatGPT session directory.".into())
}

pub(super) fn load<T: DeserializeOwned>(app: &AppHandle) -> Result<Option<T>, String> {
    match fs::read(session_path(app)?) {
        Ok(mut encrypted) => serde_json::from_slice(&protect(&mut encrypted, false)?)
            .map(Some)
            .map_err(|_| "The saved ChatGPT session is invalid.".into()),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(None),
        Err(_) => Err("Could not read the saved ChatGPT session.".into()),
    }
}

pub(super) fn save(app: &AppHandle, session: &impl Serialize) -> Result<(), String> {
    let path = session_path(app)?;
    let temp = path.with_extension("tmp");
    let mut json =
        serde_json::to_vec(session).map_err(|_| "Could not encode the ChatGPT session.")?;
    let encrypted = protect(&mut json, true)?;
    fs::create_dir_all(path.parent().ok_or("Missing ChatGPT session directory.")?)
        .and_then(|_| fs::write(&temp, encrypted))
        .and_then(|_| fs::rename(&temp, &path))
        .map_err(|_| "Could not save the encrypted ChatGPT session.".into())
}

pub(super) fn clear(app: &AppHandle) -> Result<(), String> {
    for path in [session_path(app)?.with_extension("tmp"), session_path(app)?] {
        match fs::remove_file(path) {
            Ok(()) => {}
            Err(error) if error.kind() == ErrorKind::NotFound => {}
            Err(_) => return Err("Could not remove the saved ChatGPT session.".into()),
        }
    }
    Ok(())
}
