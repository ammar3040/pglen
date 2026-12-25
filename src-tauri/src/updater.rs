//! Single update-notification API client + safe OS browser opener.
use crate::models::UpdateNotice;
use serde::Deserialize;
use std::process::Command;
use url::Url;

const RELEASE_CONFIG_JSON: &str = include_str!("../../release.json");

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReleaseConfig {
    repository: String,
    #[serde(default)]
    update_api_url: String,
}

#[derive(Deserialize)]
struct GitHubAsset {
    name: Option<String>,
    browser_download_url: Option<String>,
}

#[derive(Deserialize)]
struct GitHubLatest {
    tag_name: Option<String>,
    body: Option<String>,
    draft: Option<bool>,
    prerelease: Option<bool>,
    html_url: Option<String>,
    assets: Option<Vec<GitHubAsset>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CustomApiRelease {
    available: Option<bool>,
    version: Option<String>,
    download_url: Option<String>,
    file_name: Option<String>,
    release_notes: Option<String>,
}

pub fn current_platform_key() -> &'static str {
    if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(target_os = "linux") {
        "linux"
    } else {
        "windows"
    }
}

pub fn is_safe_external_url(raw: &str) -> bool {
    match Url::parse(raw) {
        Ok(u) if u.scheme() == "https" => true,
        Ok(u) if u.scheme() == "http" => {
            matches!(u.host_str(), Some("127.0.0.1" | "localhost"))
        }
        _ => false,
    }
}

pub fn open_external_url(raw: &str) -> Result<(), String> {
    if !is_safe_external_url(raw) {
        return Err("Refused to open unsafe URL.".into());
    }
    #[cfg(target_os = "windows")]
    {
        Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", raw])
            .spawn()
            .map_err(|e| format!("Could not open browser: {e}"))?;
        Ok(())
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(raw)
            .spawn()
            .map_err(|e| format!("Could not open browser: {e}"))?;
        Ok(())
    }
    #[cfg(target_os = "linux")]
    {
        Command::new("xdg-open")
            .arg(raw)
            .spawn()
            .map_err(|e| format!("Could not open browser: {e}"))?;
        Ok(())
    }
}

fn parse_semver(raw: &str) -> Option<(u64, u64, u64)> {
    let cleaned = raw.trim().trim_start_matches('v').trim_start_matches('V');
    let mut parts = cleaned.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next()?.parse::<u64>().ok()?;
    let patch = parts.next()?.parse::<u64>().ok()?;
    if parts.next().is_some() {
        return None;
    }
    Some((major, minor, patch))
}

fn is_newer(candidate: &str, current: &str) -> bool {
    match (parse_semver(candidate), parse_semver(current)) {
        (Some(a), Some(b)) => a > b,
        _ => false,
    }
}

fn pick_preferred_asset(
    platform: &str,
    assets: &[GitHubAsset],
    allowed_prefix: &str,
) -> Option<(String, String)> {
    let mut matches: Vec<(u8, String, String)> = Vec::new();
    for asset in assets {
        let name = asset.name.as_deref()?.trim();
        let url = asset.browser_download_url.as_deref()?.trim();
        if !url.starts_with(allowed_prefix) {
            continue;
        }
        let lower = name.to_lowercase();
        if lower.ends_with(".blockmap") || lower.ends_with(".yml") {
            continue;
        }
        if platform == "windows" && lower.ends_with(".exe") {
            let prio = if lower.contains("setup") {
                0
            } else if lower.contains("portable") {
                1
            } else {
                2
            };
            matches.push((prio, name.to_string(), url.to_string()));
        } else if platform == "macos" && (lower.ends_with(".dmg") || lower.ends_with(".zip")) {
            let prio = if lower.ends_with(".dmg") { 0 } else { 1 };
            matches.push((prio, name.to_string(), url.to_string()));
        } else if platform == "linux" && (lower.ends_with(".deb") || lower.ends_with(".appimage")) {
            let prio = if lower.ends_with(".deb") { 0 } else { 1 };
            matches.push((prio, name.to_string(), url.to_string()));
        }
    }
    matches.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(&b.1)));
    matches.into_iter().next().map(|(_, n, u)| (n, u))
}

pub async fn check_latest_release(current_version: &str) -> Result<Option<UpdateNotice>, String> {
    let cfg: ReleaseConfig = serde_json::from_str(RELEASE_CONFIG_JSON)
        .unwrap_or(ReleaseConfig {
            repository: "ammar3040/pglen".into(),
            update_api_url: String::new(),
        });
    let platform = current_platform_key();
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .user_agent("PgLens-Desktop")
        .build()
        .map_err(|e| e.to_string())?;

    let notice = if !cfg.update_api_url.trim().is_empty() {
        let mut endpoint =
            Url::parse(cfg.update_api_url.trim()).map_err(|_| "Invalid update API URL.")?;
        endpoint.query_pairs_mut().append_pair("platform", platform);
        let resp = client
            .get(endpoint.clone())
            .header("Accept", "application/json")
            .send()
            .await
            .map_err(|e| e.to_string())?;
        if !resp.status().is_success() {
            return Err(format!("Update API returned HTTP {}", resp.status()));
        }
        let body: CustomApiRelease = resp.json().await.map_err(|e| e.to_string())?;
        if body.available != Some(true) {
            return Ok(None);
        }
        let version = body.version.unwrap_or_default().trim().trim_start_matches('v').to_string();
        let raw_dl = body.download_url.unwrap_or_default();
        let resolved = endpoint
            .join(&raw_dl)
            .map_err(|_| "Invalid download URL from update API.")?
            .to_string();
        if !is_safe_external_url(&resolved) {
            return Ok(None);
        }
        Some(UpdateNotice {
            version,
            platform: platform.into(),
            download_url: resolved,
            file_name: body.file_name,
            release_notes: body.release_notes,
        })
    } else {
        let api_url = format!(
            "https://api.github.com/repos/{}/releases/latest",
            cfg.repository.trim()
        );
        let resp = client
            .get(api_url)
            .header("Accept", "application/vnd.github+json")
            .send()
            .await
            .map_err(|e| e.to_string())?;
        if !resp.status().is_success() {
            return Err(format!("Release check returned HTTP {}", resp.status()));
        }
        let body: GitHubLatest = resp.json().await.map_err(|e| e.to_string())?;
        if body.draft == Some(true) || body.prerelease == Some(true) {
            return Ok(None);
        }
        let version = body
            .tag_name
            .unwrap_or_default()
            .trim()
            .trim_start_matches('v')
            .to_string();
        let prefix = format!(
            "https://github.com/{}/releases/download/",
            cfg.repository.trim()
        );
        let picked = body
            .assets
            .as_deref()
            .and_then(|list| pick_preferred_asset(platform, list, &prefix));
        let (file_name, download_url) = match picked {
            Some((n, u)) => (Some(n), u),
            None => {
                let fallback = body
                    .html_url
                    .filter(|u| {
                        u.starts_with(&format!("https://github.com/{}/releases/", cfg.repository.trim()))
                    })
                    .unwrap_or_else(|| {
                        format!("https://github.com/{}/releases/latest", cfg.repository.trim())
                    });
                (None, fallback)
            }
        };
        if !is_safe_external_url(&download_url) {
            return Ok(None);
        }
        let first_note = body.body.and_then(|b| {
            b.lines()
                .map(str::trim)
                .find(|l| !l.is_empty() && !l.to_lowercase().starts_with("sha-256:"))
                .map(ToOwned::to_owned)
        });
        Some(UpdateNotice {
            version,
            platform: platform.into(),
            download_url,
            file_name,
            release_notes: first_note,
        })
    };

    Ok(notice.filter(|n| is_newer(&n.version, current_version)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prefers_direct_installers_and_rejects_unsafe_urls() {
        let prefix = "https://github.com/ammar3040/pglen/releases/download/";
        let assets = vec![
            GitHubAsset {
                name: Some("PgLens-1.0.4-win-x64-portable.exe".into()),
                browser_download_url: Some(format!("{prefix}v1.0.4/PgLens-1.0.4-win-x64-portable.exe")),
            },
            GitHubAsset {
                name: Some("PgLens-1.0.4-windows-x64-setup.exe".into()),
                browser_download_url: Some(format!("{prefix}v1.0.4/PgLens-1.0.4-windows-x64-setup.exe")),
            },
        ];
        assert_eq!(
            pick_preferred_asset("windows", &assets, prefix).unwrap().0,
            "PgLens-1.0.4-windows-x64-setup.exe"
        );
        assert!(is_newer("1.0.4", "1.0.3"));
        assert!(!is_newer("1.0.3", "1.0.3"));
        assert!(!is_safe_external_url("javascript:alert(1)"));
        assert!(is_safe_external_url("https://github.com/ammar3040/pglen/releases/latest"));
    }
}
