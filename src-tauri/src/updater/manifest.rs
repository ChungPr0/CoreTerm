use semver::Version;
use serde::Deserialize;

use crate::core::defaults::{
    UPDATER_ALLOWED_ASSET_DOWNLOAD_PREFIX as ALLOWED_ASSET_DOWNLOAD_PREFIX,
    UPDATER_ALLOWED_RELEASE_HTML_PREFIX as ALLOWED_RELEASE_HTML_PREFIX,
    UPDATER_FALLBACK_RELEASES_PAGE as FALLBACK_RELEASES_PAGE,
};
use crate::infra::os::browser::validate_http_url;
use crate::infra::os::InstallKind;

#[derive(Debug, Clone, Deserialize)]
pub(crate) struct GithubReleaseResponse {
    pub tag_name: String,
    #[serde(default)]
    pub draft: bool,
    #[serde(default)]
    pub prerelease: bool,
    #[serde(default)]
    pub html_url: String,
    #[serde(default)]
    pub body: Option<String>,
    #[serde(default)]
    pub published_at: Option<String>,
    #[serde(default)]
    pub assets: Vec<GithubReleaseAsset>,
}

#[derive(Debug, Clone, Deserialize)]
pub(crate) struct GithubReleaseAsset {
    pub name: String,
    pub browser_download_url: String,
    #[serde(default)]
    pub size: u64,
    #[serde(default)]
    pub digest: Option<String>,
}

pub(crate) fn parse_stable_version(raw_tag: &str) -> Option<Version> {
    let trimmed = raw_tag.trim();
    if trimmed.is_empty() || trimmed.to_ascii_lowercase().contains("nightly") {
        return None;
    }
    let clean = trimmed
        .strip_prefix('v')
        .or_else(|| trimmed.strip_prefix('V'))
        .unwrap_or(trimmed);
    let parsed = Version::parse(clean).ok()?;
    parsed.pre.is_empty().then_some(parsed)
}

pub(crate) fn parse_sha256_digest_field(raw: Option<&str>) -> Option<String> {
    let text = raw?.trim();
    let hex_part = text
        .strip_prefix("sha256:")
        .or_else(|| text.strip_prefix("SHA256:"))
        .unwrap_or(text)
        .trim();
    (hex_part.len() == 64 && hex_part.bytes().all(|b| b.is_ascii_hexdigit()))
        .then(|| hex_part.to_ascii_lowercase())
}

pub(crate) fn parse_checksums_file(contents: &str, target_filename: &str) -> Option<String> {
    for line in contents.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let mut parts = trimmed.split_whitespace();
        let (Some(hash_str), Some(name_raw)) = (parts.next(), parts.next()) else {
            continue;
        };
        if name_raw
            .trim_start_matches('*')
            .eq_ignore_ascii_case(target_filename)
        {
            if let Some(valid) = parse_sha256_digest_field(Some(hash_str)) {
                return Some(valid);
            }
        }
    }
    None
}

pub(crate) fn sanitize_installer_filename(raw: &str, kind: InstallKind) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.len() > 160
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains("..")
        || trimmed.bytes().any(|b| b < 0x20 || b == 0x7f)
    {
        return None;
    }
    let lower = trimmed.to_ascii_lowercase();
    match kind {
        InstallKind::Nsis if lower.ends_with(".exe") && !lower.contains("portable") => {
            Some(trimmed.to_string())
        }
        InstallKind::Msi if lower.ends_with(".msi") => Some(trimmed.to_string()),
        _ => None,
    }
}

pub(crate) fn select_asset_for_install_kind(
    assets: &[GithubReleaseAsset],
    kind: InstallKind,
) -> Option<&GithubReleaseAsset> {
    match kind {
        InstallKind::Nsis => assets.iter().find(|a| {
            let lower = a.name.to_ascii_lowercase();
            lower.ends_with("-setup.exe")
                || (lower.ends_with("setup.exe") && !lower.contains("portable"))
        }),
        InstallKind::Msi => assets
            .iter()
            .find(|a| a.name.to_ascii_lowercase().ends_with(".msi")),
        InstallKind::Portable | InstallKind::Dev => None,
    }
}

pub(crate) fn validate_release_html_url(raw: &str) -> String {
    match validate_http_url(raw) {
        Ok(clean) if clean.starts_with(ALLOWED_RELEASE_HTML_PREFIX) => clean.to_string(),
        _ => FALLBACK_RELEASES_PAGE.to_string(),
    }
}

pub(crate) fn is_allowed_download_url(raw: &str) -> bool {
    validate_http_url(raw).is_ok_and(|clean| clean.starts_with(ALLOWED_ASSET_DOWNLOAD_PREFIX))
}

pub(crate) fn extract_embedded_semver(filename: &str) -> Option<Version> {
    for token in filename.split(['_', '-', ' ']) {
        let cleaned = token
            .trim_end_matches(".exe")
            .trim_end_matches(".msi")
            .trim_start_matches('v')
            .trim_start_matches('V');
        if let Ok(ver) = Version::parse(cleaned) {
            return Some(ver);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_only_stable_release_tags_and_rejects_prereleases_or_nightly() {
        assert_eq!(parse_stable_version("v0.5.5"), Some(Version::new(0, 5, 5)));
        assert_eq!(parse_stable_version("1.2.0"), Some(Version::new(1, 2, 0)));
        assert_eq!(parse_stable_version("nightly"), None);
        assert_eq!(parse_stable_version("v0.6.0-beta.1"), None);
        assert_eq!(parse_stable_version("v1.0.0-rc.2"), None);
        assert_eq!(parse_stable_version(""), None);
    }

    #[test]
    fn parses_github_digest_and_sha256sums_manifest() {
        let valid = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
        assert_eq!(
            parse_sha256_digest_field(Some(&format!("sha256:{valid}"))),
            Some(valid.to_string())
        );
        assert_eq!(parse_sha256_digest_field(Some("sha256:short")), None);

        let manifest = format!(
            "{valid}  CoreTerm_0.6.0_x64-setup.exe\nffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff *CoreTerm_0.6.0_x64_en-US.msi\n"
        );
        assert_eq!(
            parse_checksums_file(&manifest, "CoreTerm_0.6.0_x64-setup.exe"),
            Some(valid.to_string())
        );
        assert_eq!(
            parse_checksums_file(&manifest, "CoreTerm_0.6.0_x64_en-US.msi"),
            Some("f".repeat(64))
        );
    }

    #[test]
    fn selects_and_sanitizes_installer_assets_per_install_kind() {
        let assets = vec![
            GithubReleaseAsset {
                name: "CoreTerm_x64_portable.exe".to_string(),
                browser_download_url:
                    "https://github.com/ChungPr0/CoreTerm/releases/download/v0.6.0/CoreTerm_x64_portable.exe"
                        .to_string(),
                size: 1000,
                digest: None,
            },
            GithubReleaseAsset {
                name: "CoreTerm_0.6.0_x64-setup.exe".to_string(),
                browser_download_url:
                    "https://github.com/ChungPr0/CoreTerm/releases/download/v0.6.0/CoreTerm_0.6.0_x64-setup.exe"
                        .to_string(),
                size: 2000,
                digest: None,
            },
            GithubReleaseAsset {
                name: "CoreTerm_0.6.0_x64_en-US.msi".to_string(),
                browser_download_url:
                    "https://github.com/ChungPr0/CoreTerm/releases/download/v0.6.0/CoreTerm_0.6.0_x64_en-US.msi"
                        .to_string(),
                size: 3000,
                digest: None,
            },
        ];

        assert_eq!(
            select_asset_for_install_kind(&assets, InstallKind::Nsis).map(|a| a.name.as_str()),
            Some("CoreTerm_0.6.0_x64-setup.exe")
        );
        assert_eq!(
            select_asset_for_install_kind(&assets, InstallKind::Msi).map(|a| a.name.as_str()),
            Some("CoreTerm_0.6.0_x64_en-US.msi")
        );
        assert!(select_asset_for_install_kind(&assets, InstallKind::Portable).is_none());

        assert_eq!(
            sanitize_installer_filename("CoreTerm_0.6.0_x64-setup.exe", InstallKind::Nsis),
            Some("CoreTerm_0.6.0_x64-setup.exe".to_string())
        );
        assert_eq!(
            sanitize_installer_filename("../evil-setup.exe", InstallKind::Nsis),
            None
        );
        assert_eq!(
            sanitize_installer_filename("CoreTerm_x64_portable.exe", InstallKind::Nsis),
            None
        );
    }
}
