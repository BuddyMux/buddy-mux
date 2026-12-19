//! 本机隐私优先诊断记录：只写固定事件、稳定错误码、版本、平台与时间。
use crate::{core::errors::AppError, platform_fs};
use serde::{Deserialize, Serialize};
use std::{fs, io::Write, path::{Path, PathBuf}, time::{SystemTime, UNIX_EPOCH}};

const LOG_NAME: &str = "diagnostics.jsonl";
const MAX_LOG_BYTES: u64 = 64 * 1024;
const ROTATIONS: usize = 2;

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Event {
    CommandFailed,
    GatewayFailed,
    CheckFailed,
    DownloadFailed,
    InstallFailed,
}

impl Event {
    fn stable_code(self) -> Option<&'static str> {
        match self {
            Self::CommandFailed | Self::GatewayFailed => None,
            Self::CheckFailed => Some("UPDATE_CHECK_FAILED"),
            Self::DownloadFailed => Some("UPDATE_DOWNLOAD_FAILED"),
            Self::InstallFailed => Some("UPDATE_INSTALL_FAILED"),
        }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
struct Entry {
    timestamp_unix_ms: u128,
    version: String,
    platform: String,
    event: Event,
    error_code: Option<String>,
}

fn platform() -> &'static str {
    if cfg!(target_os = "windows") { "windows" }
    else if cfg!(target_os = "macos") { "macos" }
    else if cfg!(target_os = "linux") { "linux" }
    else { "other" }
}

fn log_path(directory: &Path) -> PathBuf { directory.join(LOG_NAME) }
fn rotated_path(directory: &Path, index: usize) -> PathBuf { directory.join(format!("{LOG_NAME}.{index}")) }

fn rotate(directory: &Path) -> std::io::Result<()> {
    let current = log_path(directory);
    match fs::symlink_metadata(&current) {
        Ok(metadata) => {
            platform_fs::assert_regular_file(&current)?;
            if metadata.len() < MAX_LOG_BYTES { return Ok(()); }
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error),
    }
    let oldest = rotated_path(directory, ROTATIONS);
    match fs::symlink_metadata(&oldest) {
        Ok(_) => { platform_fs::assert_regular_file(&oldest)?; fs::remove_file(&oldest)?; }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(error),
    }
    for index in (1..ROTATIONS).rev() {
        let source = rotated_path(directory, index);
        match fs::symlink_metadata(&source) {
            Ok(_) => { platform_fs::assert_regular_file(&source)?; fs::rename(source, rotated_path(directory, index + 1))?; }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(error),
        }
    }
    fs::rename(current, rotated_path(directory, 1))
}

fn append(directory: &Path, event: Event, error_code: Option<&str>) -> std::io::Result<()> {
    platform_fs::private_directory(directory)?;
    rotate(directory)?;
    let record = Entry {
        timestamp_unix_ms: SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis(),
        version: env!("CARGO_PKG_VERSION").to_owned(),
        platform: platform().to_owned(),
        event,
        error_code: error_code.map(str::to_owned).or_else(|| event.stable_code().map(str::to_owned)),
    };
    let mut file = match fs::symlink_metadata(log_path(directory)) {
        Ok(_) => {
            let path = log_path(directory);
            platform_fs::private_file(&path)?;
            fs::OpenOptions::new().append(true).open(path)?
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => platform_fs::create_private_file(&log_path(directory))?,
        Err(error) => return Err(error),
    };
    serde_json::to_writer(&mut file, &record).map_err(std::io::Error::other)?;
    file.write_all(b"\n")?;
    file.sync_data()
}

/// 记录固定事件和静态错误码；日志故障不得影响原业务操作。
pub(crate) fn record(event: Event, error: Option<&AppError>) {
    let error_code = error.map(AppError::code);
    if let Ok(root) = platform_fs::data_dir() { let _ = append(&root.join("logs"), event, error_code); }
}

fn read_sanitized(path: &Path, output: &mut Vec<Entry>) -> std::io::Result<()> {
    match fs::symlink_metadata(path) {
        Ok(_) => platform_fs::assert_regular_file(path)?,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error),
    }
    let bytes = fs::read(path)?;
    if bytes.len() as u64 > MAX_LOG_BYTES + 4096 { return Ok(()); }
    for line in bytes.split(|byte| *byte == b'\n').filter(|line| !line.is_empty()) {
        let Ok(mut entry) = serde_json::from_slice::<Entry>(line) else { continue; };
        entry.version = env!("CARGO_PKG_VERSION").to_owned();
        entry.platform = platform().to_owned();
        entry.error_code = entry.error_code.filter(|code| !code.is_empty() && code.len() <= 64 && code.bytes().all(|byte| byte.is_ascii_uppercase() || byte.is_ascii_digit() || byte == b'_'));
        output.push(entry);
    }
    Ok(())
}

fn export_from(directory: &Path) -> std::io::Result<String> {
    let mut entries = Vec::new();
    for path in std::iter::once(log_path(directory)).chain((1..=ROTATIONS).map(|index| rotated_path(directory, index))) {
        if fs::symlink_metadata(&path).is_ok() { platform_fs::assert_regular_file(&path)?; }
        read_sanitized(&path, &mut entries)?;
    }
    let mut text = String::new();
    for entry in entries {
        text.push_str(&serde_json::to_string(&entry).map_err(std::io::Error::other)?);
        text.push('\n');
    }
    Ok(text)
}

/// 导出前逐行解析并仅重建允许字段；忽略文件中的额外键和值。
pub(crate) fn export() -> std::io::Result<String> {
    let root = platform_fs::data_dir().map_err(|_| std::io::Error::other("diagnostics unavailable"))?;
    export_from(&root.join("logs"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn fixture() -> PathBuf {
        std::env::temp_dir().join(format!("buddymux-diagnostics-{}-{}", std::process::id(), SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()))
    }

    #[test]
    fn private_log_exports_only_allowlisted_fields_and_stable_values() {
        let directory = fixture();
        append(&directory, Event::CommandFailed, Some("DISCOVERY_FAILED")).unwrap();
        let path = log_path(&directory);
        let text = fs::read_to_string(&path).unwrap();
        assert!(text.contains("DISCOVERY_FAILED"));
        assert!(!text.contains("apiKey"));
        assert!(!text.contains("absolute/path"));
        let permissions = fs::metadata(&path).unwrap().permissions();
        #[cfg(unix)] {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(permissions.mode() & 0o777, 0o600);
            assert_eq!(fs::metadata(&directory).unwrap().permissions().mode() & 0o777, 0o700);
        }
        fs::write(&path, r#"{"timestamp_unix_ms":1,"version":"x","platform":"x","event":"command_failed","error_code":"SAFE","apiKey":"secret","request":"private"}"#).unwrap();
        let exported = export_from(&directory).unwrap();
        assert!(!exported.contains("apiKey"));
        assert!(!exported.contains("secret"));
        assert!(!exported.contains("request"));
        assert!(exported.contains("SAFE"));
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn rotates_bounded_logs_and_rejects_symlink_targets() {
        let directory = fixture();
        append(&directory, Event::CommandFailed, Some("FIRST")).unwrap();
        fs::write(log_path(&directory), vec![b'x'; MAX_LOG_BYTES as usize]).unwrap();
        append(&directory, Event::DownloadFailed, None).unwrap();
        assert_eq!(fs::metadata(rotated_path(&directory, 1)).unwrap().len(), MAX_LOG_BYTES);
        let exported = export_from(&directory).unwrap();
        assert!(exported.contains("UPDATE_DOWNLOAD_FAILED"));
        assert!(fs::metadata(&log_path(&directory)).unwrap().len() <= MAX_LOG_BYTES);
        #[cfg(unix)] {
            use std::os::unix::fs::symlink;
            let target = directory.join("private-target");
            fs::write(&target, r#"{"timestamp_unix_ms":2,"version":"x","platform":"x","event":"command_failed","error_code":"SAFE"}"#).unwrap();
            fs::remove_file(log_path(&directory)).unwrap();
            symlink(&target, log_path(&directory)).unwrap();
            assert!(export_from(&directory).is_err());
            assert!(append(&directory, Event::CommandFailed, None).is_err());
        }
        fs::remove_dir_all(directory).unwrap();
    }
}
