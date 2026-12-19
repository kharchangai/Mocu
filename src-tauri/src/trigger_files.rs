use std::{collections::BTreeMap, fs, path::PathBuf, time::UNIX_EPOCH};

// A single IPC call per watched folder. Never read file contents or follow symlinks.
#[tauri::command]
pub async fn trigger_files(folder: PathBuf) -> Result<BTreeMap<String, String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if !folder.is_absolute() {
            return Err("Choose an absolute folder path".to_owned());
        }
        let mut files = BTreeMap::new();
        for entry in fs::read_dir(folder).map_err(|e| e.to_string())? {
            let item = entry.map_err(|e| e.to_string())?;
            if !item.file_type().map_err(|e| e.to_string())?.is_file() {
                continue;
            }
            let meta = item.metadata().map_err(|e| e.to_string())?;
            let time = meta
                .modified()
                .map_err(|e| e.to_string())?
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos();
            files.insert(
                item.path().to_string_lossy().into_owned(),
                format!("{}:{}", time, meta.len()),
            );
        }
        Ok(files)
    })
    .await
    .map_err(|e| e.to_string())?
}
