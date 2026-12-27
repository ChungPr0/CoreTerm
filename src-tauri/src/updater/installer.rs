use std::io::Read;
use std::path::Path;

use semver::Version;
use sha2::{Digest, Sha256};

use crate::core::error::CoreError;
use crate::infra::os::InstallKind;
use crate::infra::security::hex_encode_lower;

use super::manifest::extract_embedded_semver;

pub(crate) fn compute_file_sha256(path: &Path) -> Result<String, CoreError> {
    let mut file = std::fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hex_encode_lower(&hasher.finalize()))
}

pub(crate) fn verify_staged_file_sha256(path: &Path, expected_sha256: &str) -> Result<bool, CoreError> {
    if !path.is_file() {
        return Ok(false);
    }
    match compute_file_sha256(path) {
        Ok(actual) if actual == expected_sha256 => Ok(true),
        Ok(_) => {
            let _ = std::fs::remove_file(path);
            Ok(false)
        }
        Err(e) => Err(e),
    }
}

pub(crate) fn cleanup_stale_update_files(updates_dir: &Path, current_version: &str) {
    let Ok(entries) = std::fs::read_dir(updates_dir) else {
        return;
    };
    let cur_ver = Version::parse(current_version).ok();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let name = path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .to_string();
        if name.ends_with(".part") {
            let _ = std::fs::remove_file(&path);
            continue;
        }
        if let Some(ref cur) = cur_ver {
            if extract_embedded_semver(&name).is_none_or(|v| v <= *cur) {
                let _ = std::fs::remove_file(&path);
            }
        }
    }
}

pub(crate) fn spawn_verified_installer(
    installer_path: &Path,
    expected_sha256: &str,
    install_kind: InstallKind,
) -> Result<(), CoreError> {
    if !installer_path.is_file() {
        return Err(CoreError::Validation(
            "No staged update installer found.".to_string(),
        ));
    }

    // Re-verify SHA-256 right before spawning to prevent TOCTOU tampering on disk.
    if !verify_staged_file_sha256(installer_path, expected_sha256)? {
        return Err(CoreError::Validation(
            "Update package checksum verification failed.".to_string(),
        ));
    }

    #[cfg(target_os = "windows")]
    {
        match install_kind {
            InstallKind::Nsis => {
                std::process::Command::new(installer_path)
                    .args(["/P", "/UPDATE", "/R"])
                    .spawn()
                    .map_err(|e| {
                        CoreError::Os(format!("Failed to launch NSIS update installer: {e}"))
                    })?;
            }
            InstallKind::Msi => {
                let msiexec = crate::infra::os::system32_binary("msiexec.exe");
                std::process::Command::new(msiexec)
                    .arg("/i")
                    .arg(installer_path)
                    .arg("/passive")
                    .spawn()
                    .map_err(|e| {
                        CoreError::Os(format!("Failed to launch MSI update installer: {e}"))
                    })?;
            }
            InstallKind::Portable | InstallKind::Dev => {
                return Err(CoreError::Validation(
                    "In-app update installation is only supported for installed builds.".to_string(),
                ));
            }
        }
        Ok(())
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = install_kind;
        Err(CoreError::Os(
            "Update installer launch is only supported on Windows.".to_string(),
        ))
    }
}
