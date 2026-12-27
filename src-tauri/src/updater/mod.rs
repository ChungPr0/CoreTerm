mod installer;
mod manifest;

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures_util::StreamExt;
use semver::Version;
use sha2::{Digest, Sha256};

use crate::core::defaults::{
    UPDATER_CHECKSUM_ASSET_NAME as CHECKSUM_ASSET_NAME,
    UPDATER_GITHUB_LATEST_RELEASE_API as GITHUB_LATEST_RELEASE_API,
    UPDATER_MAX_INSTALLER_BYTES as MAX_INSTALLER_BYTES,
};
use crate::core::error::CoreError;
use crate::infra::os::{detect_install_kind, InstallKind};
use crate::infra::security::hex_encode_lower;
use crate::ipc::dto::{
    AppUpdateEnvDto, UpdateCheckResultDto, UpdateDownloadProgressDto, UpdateDownloadResultDto,
};

use installer::{cleanup_stale_update_files, spawn_verified_installer, verify_staged_file_sha256};
use manifest::{
    is_allowed_download_url, parse_checksums_file, parse_sha256_digest_field, parse_stable_version,
    sanitize_installer_filename, select_asset_for_install_kind, validate_release_html_url,
    GithubReleaseAsset, GithubReleaseResponse,
};

#[derive(Debug, Clone)]
struct ResolvedUpdateCandidate {
    version: String,
    asset_name: Option<String>,
    asset_url: Option<String>,
    asset_size: Option<u64>,
    expected_sha256: Option<String>,
    staged_installer_path: Option<PathBuf>,
}

#[derive(Clone)]
pub struct UpdaterService {
    updates_dir: PathBuf,
    current_version: String,
    install_kind: InstallKind,
    latest: Arc<Mutex<Option<ResolvedUpdateCandidate>>>,
    downloading: Arc<AtomicBool>,
}

fn build_http_client(timeout_secs: u64, current_version: &str) -> Result<reqwest::Client, CoreError> {
    reqwest::Client::builder()
        .user_agent(format!("CoreTerm/{current_version}"))
        .timeout(Duration::from_secs(timeout_secs))
        .connect_timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| CoreError::Os(format!("Failed to initialize HTTPS client: {e}")))
}

impl UpdaterService {
    pub fn new(app_data_dir: &Path) -> Self {
        let updates_dir = app_data_dir.join("updates");
        let current_version = env!("CARGO_PKG_VERSION").to_string();
        let install_kind = detect_install_kind();
        cleanup_stale_update_files(&updates_dir, &current_version);
        Self {
            updates_dir,
            current_version,
            install_kind,
            latest: Arc::new(Mutex::new(None)),
            downloading: Arc::new(AtomicBool::new(false)),
        }
    }

    pub fn get_env_info(&self) -> AppUpdateEnvDto {
        AppUpdateEnvDto {
            current_version: self.current_version.clone(),
            install_kind: self.install_kind,
            can_install_in_app: self.install_kind.can_install_in_app(),
            supports_silent_auto_download: self.install_kind.supports_silent_auto_download(),
        }
    }

    pub async fn check_for_update(&self) -> Result<UpdateCheckResultDto, CoreError> {
        let client = build_http_client(20, &self.current_version)?;
        let resp = client
            .get(GITHUB_LATEST_RELEASE_API)
            .header("Accept", "application/vnd.github+json")
            .send()
            .await
            .map_err(|e| CoreError::Os(format!("Failed to query release server: {e}")))?;

        if resp.status() == reqwest::StatusCode::NOT_FOUND {
            return Ok(self.empty_check_result());
        }
        if !resp.status().is_success() {
            return Err(CoreError::Os(format!(
                "Release server returned HTTP {}.",
                resp.status().as_u16()
            )));
        }

        let release: GithubReleaseResponse = resp
            .json()
            .await
            .map_err(|e| CoreError::Os(format!("Invalid release metadata format: {e}")))?;

        if release.draft || release.prerelease {
            return Ok(self.empty_check_result());
        }

        let Some(remote_ver) = parse_stable_version(&release.tag_name) else {
            return Ok(self.empty_check_result());
        };
        let current_ver =
            Version::parse(&self.current_version).unwrap_or_else(|_| Version::new(0, 0, 0));
        if remote_ver <= current_ver {
            if let Ok(mut guard) = self.latest.lock() {
                *guard = None;
            }
            return Ok(self.empty_check_result());
        }

        let release_url = validate_release_html_url(&release.html_url);
        let selected_asset = select_asset_for_install_kind(&release.assets, self.install_kind);

        let mut asset_name: Option<String> = None;
        let mut asset_url: Option<String> = None;
        let mut asset_size: Option<u64> = None;
        let mut expected_sha256: Option<String> = None;
        let mut staged_path: Option<PathBuf> = None;

        if let Some(asset) = selected_asset {
            if let Some(safe_name) = sanitize_installer_filename(&asset.name, self.install_kind) {
                if is_allowed_download_url(&asset.browser_download_url)
                    && asset.size <= MAX_INSTALLER_BYTES
                {
                    let mut sha = parse_sha256_digest_field(asset.digest.as_deref());
                    if sha.is_none() {
                        sha = self
                            .fetch_checksum_from_release_asset(&client, &release.assets, &safe_name)
                            .await;
                    }
                    if let Some(ref valid_sha) = sha {
                        let candidate_path = self.updates_dir.join(&safe_name);
                        if verify_staged_file_sha256(&candidate_path, valid_sha).unwrap_or(false) {
                            staged_path = Some(candidate_path);
                        }
                        asset_name = Some(safe_name);
                        asset_url = Some(asset.browser_download_url.trim().to_string());
                        asset_size = Some(asset.size);
                        expected_sha256 = sha;
                    }
                }
            }
        }

        let can_install_in_app = self.install_kind.can_install_in_app()
            && asset_url.is_some()
            && expected_sha256.is_some();
        let is_downloaded = staged_path.is_some();
        let version_str = remote_ver.to_string();
        let release_notes = release
            .body
            .map(|b| b.trim().to_string())
            .filter(|b| !b.is_empty());

        let resolved = ResolvedUpdateCandidate {
            version: version_str.clone(),
            asset_name: asset_name.clone(),
            asset_url,
            asset_size,
            expected_sha256,
            staged_installer_path: staged_path,
        };

        let dto = UpdateCheckResultDto {
            available: true,
            current_version: self.current_version.clone(),
            install_kind: self.install_kind,
            version: Some(version_str),
            tag_name: Some(release.tag_name),
            release_notes,
            published_at: release.published_at,
            release_url: Some(release_url),
            asset_name,
            asset_size,
            can_install_in_app,
            is_downloaded,
        };

        if let Ok(mut guard) = self.latest.lock() {
            *guard = Some(resolved);
        }

        Ok(dto)
    }

    async fn fetch_checksum_from_release_asset(
        &self,
        client: &reqwest::Client,
        assets: &[GithubReleaseAsset],
        target_filename: &str,
    ) -> Option<String> {
        let sum_asset = assets
            .iter()
            .find(|a| a.name.eq_ignore_ascii_case(CHECKSUM_ASSET_NAME))?;
        if !is_allowed_download_url(&sum_asset.browser_download_url) || sum_asset.size > 64 * 1024 {
            return None;
        }
        let resp = client
            .get(sum_asset.browser_download_url.trim())
            .send()
            .await
            .ok()?;
        if !resp.status().is_success() {
            return None;
        }
        let body = resp.text().await.ok()?;
        parse_checksums_file(&body, target_filename)
    }

    pub async fn download_update<F>(
        &self,
        mut on_progress: F,
    ) -> Result<UpdateDownloadResultDto, CoreError>
    where
        F: FnMut(UpdateDownloadProgressDto),
    {
        if !self.install_kind.can_install_in_app() {
            return Err(CoreError::Validation(
                "In-app update download is only supported for installed builds.".to_string(),
            ));
        }

        let candidate = self
            .latest
            .lock()
            .ok()
            .and_then(|g| g.clone())
            .ok_or_else(|| {
                CoreError::Validation("No pending update available to download.".to_string())
            })?;

        let (Some(asset_name), Some(asset_url), Some(expected_sha256)) = (
            candidate.asset_name.clone(),
            candidate.asset_url.clone(),
            candidate.expected_sha256.clone(),
        ) else {
            return Err(CoreError::Validation(
                "Update installer package or checksum is unavailable for this release.".to_string(),
            ));
        };

        let final_path = self.updates_dir.join(&asset_name);
        if verify_staged_file_sha256(&final_path, &expected_sha256).unwrap_or(false) {
            self.set_staged_path(&candidate.version, final_path);
            return Ok(UpdateDownloadResultDto {
                version: candidate.version,
                ready: true,
            });
        }

        if self
            .downloading
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return Err(CoreError::Validation(
                "Update download is already in progress.".to_string(),
            ));
        }

        struct DownloadGuard(Arc<AtomicBool>);
        impl Drop for DownloadGuard {
            fn drop(&mut self) {
                self.0.store(false, Ordering::SeqCst);
            }
        }
        let _guard = DownloadGuard(self.downloading.clone());

        std::fs::create_dir_all(&self.updates_dir)?;
        let part_path = self.updates_dir.join(format!("{asset_name}.part"));
        let _ = std::fs::remove_file(&part_path);

        let client = build_http_client(300, &self.current_version)?;
        let resp = client
            .get(&asset_url)
            .send()
            .await
            .map_err(|e| CoreError::Os(format!("Failed to download update installer: {e}")))?;

        if !resp.status().is_success() {
            return Err(CoreError::Os(format!(
                "Update download failed with HTTP {}.",
                resp.status().as_u16()
            )));
        }

        let total_bytes = resp
            .content_length()
            .or(candidate.asset_size)
            .unwrap_or(0);
        if total_bytes > MAX_INSTALLER_BYTES {
            return Err(CoreError::Validation(
                "Update installer exceeds maximum allowed size.".to_string(),
            ));
        }

        let mut file = tokio::fs::File::create(&part_path).await?;
        let mut stream = resp.bytes_stream();
        let mut hasher = Sha256::new();
        let mut downloaded_bytes: u64 = 0;
        let mut last_emitted_percent: u8 = 0;

        on_progress(UpdateDownloadProgressDto {
            downloaded_bytes: 0,
            total_bytes,
            percent: 0,
        });

        while let Some(chunk_res) = stream.next().await {
            let chunk = match chunk_res {
                Ok(c) => c,
                Err(e) => {
                    drop(file);
                    let _ = tokio::fs::remove_file(&part_path).await;
                    return Err(CoreError::Os(format!("Download interrupted: {e}")));
                }
            };
            downloaded_bytes = downloaded_bytes.saturating_add(chunk.len() as u64);
            if downloaded_bytes > MAX_INSTALLER_BYTES {
                drop(file);
                let _ = tokio::fs::remove_file(&part_path).await;
                return Err(CoreError::Validation(
                    "Update installer exceeds maximum allowed size.".to_string(),
                ));
            }
            hasher.update(&chunk);
            if let Err(e) = tokio::io::AsyncWriteExt::write_all(&mut file, &chunk).await {
                drop(file);
                let _ = tokio::fs::remove_file(&part_path).await;
                return Err(CoreError::Io(e));
            }

            if let Some(raw_pct) = downloaded_bytes.saturating_mul(100).checked_div(total_bytes) {
                let pct = raw_pct.min(100) as u8;
                if pct > last_emitted_percent {
                    last_emitted_percent = pct;
                    on_progress(UpdateDownloadProgressDto {
                        downloaded_bytes,
                        total_bytes,
                        percent: pct,
                    });
                }
            }
        }

        tokio::io::AsyncWriteExt::flush(&mut file).await?;
        drop(file);

        let length_mismatch = candidate
            .asset_size
            .filter(|&s| s > 0)
            .is_some_and(|expected_len| downloaded_bytes != expected_len);
        let actual_sha256 = hex_encode_lower(&hasher.finalize());
        if length_mismatch || actual_sha256 != expected_sha256 {
            let _ = tokio::fs::remove_file(&part_path).await;
            return Err(CoreError::Validation(
                "Update package checksum verification failed.".to_string(),
            ));
        }

        if final_path.exists() {
            let _ = tokio::fs::remove_file(&final_path).await;
        }
        tokio::fs::rename(&part_path, &final_path).await?;

        on_progress(UpdateDownloadProgressDto {
            downloaded_bytes,
            total_bytes: total_bytes.max(downloaded_bytes),
            percent: 100,
        });

        self.set_staged_path(&candidate.version, final_path);

        Ok(UpdateDownloadResultDto {
            version: candidate.version,
            ready: true,
        })
    }

    fn set_staged_path(&self, version: &str, path: PathBuf) {
        if let Ok(mut guard) = self.latest.lock() {
            if let Some(ref mut cur) = *guard {
                if cur.version == version {
                    cur.staged_installer_path = Some(path);
                }
            }
        }
    }

    pub fn launch_staged_installer(&self) -> Result<(), CoreError> {
        if !self.install_kind.can_install_in_app() {
            return Err(CoreError::Validation(
                "In-app update installation is only supported for installed builds.".to_string(),
            ));
        }

        let candidate = self
            .latest
            .lock()
            .ok()
            .and_then(|g| g.clone())
            .ok_or_else(|| {
                CoreError::Validation("No staged update installer found.".to_string())
            })?;

        let (Some(installer_path), Some(expected_sha256)) = (
            candidate.staged_installer_path,
            candidate.expected_sha256,
        ) else {
            return Err(CoreError::Validation(
                "No staged update installer found.".to_string(),
            ));
        };

        spawn_verified_installer(&installer_path, &expected_sha256, self.install_kind)
    }

    fn empty_check_result(&self) -> UpdateCheckResultDto {
        UpdateCheckResultDto {
            available: false,
            current_version: self.current_version.clone(),
            install_kind: self.install_kind,
            version: None,
            tag_name: None,
            release_notes: None,
            published_at: None,
            release_url: None,
            asset_name: None,
            asset_size: None,
            can_install_in_app: false,
            is_downloaded: false,
        }
    }
}
