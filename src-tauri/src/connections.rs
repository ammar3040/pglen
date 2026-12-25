//! Profile storage, one-time Electron migration, masking, and lazy pool cache.
use crate::database::{format_connection_error, lazy_pool, temp_pool};
use crate::models::{
    ConnectionInput, ConnectionProfile, SafeConnectionProfile, SslMode, TestConnectionInput,
    TestConnectionResult, UpdateNotice,
};
use percent_encoding::{percent_decode_str, utf8_percent_encode, NON_ALPHANUMERIC};
use sqlx::{PgPool, Row};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use tokio::sync::RwLock;
use url::Url;

pub struct AppState {
    pub data_dir: PathBuf,
    pub pools: RwLock<HashMap<String, PgPool>>,
    pub pending_update: RwLock<Option<UpdateNotice>>,
}

impl AppState {
    pub fn new(data_dir: PathBuf) -> Self {
        Self {
            data_dir,
            pools: RwLock::new(HashMap::new()),
            pending_update: RwLock::new(None),
        }
    }

    pub fn connections_file(&self) -> PathBuf {
        self.data_dir.join("connections.json")
    }

    pub fn migrate_legacy_profiles_once(&self) {
        let dest = self.connections_file();
        if dest.exists() {
            return;
        }
        let mut candidates: Vec<PathBuf> = Vec::new();
        if let Some(appdata) = std::env::var_os("APPDATA") {
            let base = PathBuf::from(appdata);
            candidates.push(base.join("PgLens").join("data").join("connections.json"));
            candidates.push(base.join("jd-db-inspector").join("data").join("connections.json"));
        }
        if let Some(home) = std::env::var_os("HOME") {
            let base = PathBuf::from(home);
            candidates.push(base.join("Library/Application Support/PgLens/data/connections.json"));
            candidates.push(base.join(".config/PgLens/data/connections.json"));
            candidates.push(base.join(".config/jd-db-inspector/data/connections.json"));
        }
        if let Ok(exe) = std::env::current_exe() {
            if let Some(dir) = exe.parent() {
                candidates.push(dir.join("data").join("connections.json"));
                if let Some(parent) = dir.parent() {
                    candidates.push(parent.join("data").join("connections.json"));
                }
            }
        }
        for src in candidates {
            if src != dest && src.is_file() {
                if let Err(e) = copy_if_absent(&src, &dest) {
                    eprintln!("PgLens could not migrate profiles from {:?}: {e}", src);
                } else {
                    break;
                }
            }
        }
    }

    pub fn load_profiles(&self) -> Result<Vec<ConnectionProfile>, String> {
        let defaults = default_profiles();
        let file = self.connections_file();
        if !file.exists() {
            return Ok(defaults);
        }
        let raw = fs::read_to_string(&file)
            .map_err(|e| format!("Could not read saved connections file: {e}"))?;
        let parsed: Vec<ConnectionProfile> = serde_json::from_str(&raw).map_err(|_| {
            "Saved connections.json is malformed. Refusing to overwrite it; please inspect or restore the file.".to_string()
        })?;
        if parsed.is_empty() {
            return Ok(defaults);
        }
        let mut by_id: HashMap<String, ConnectionProfile> =
            parsed.into_iter().map(|p| (p.id.clone(), p)).collect();
        let mut order: Vec<String> = by_id.keys().cloned().collect();
        // Keep canonical local/staging/live order first
        let mut out: Vec<ConnectionProfile> = Vec::new();
        for d in defaults {
            order.retain(|k| k != &d.id);
            if let Some(mut existing) = by_id.remove(&d.id) {
                if existing.connection_string.is_empty() && !d.connection_string.is_empty() {
                    existing.connection_string = d.connection_string;
                }
                existing.read_only = true;
                out.push(existing);
            } else {
                out.push(d);
            }
        }
        order.sort();
        for id in order {
            if let Some(mut extra) = by_id.remove(&id) {
                extra.read_only = true;
                out.push(extra);
            }
        }
        Ok(out)
    }

    pub fn save_profiles(&self, profiles: &[ConnectionProfile]) -> Result<(), String> {
        fs::create_dir_all(&self.data_dir)
            .map_err(|e| format!("Could not create data directory: {e}"))?;
        let json = serde_json::to_string_pretty(profiles)
            .map_err(|e| format!("Could not serialize profiles: {e}"))?;
        let tmp = self.data_dir.join("connections.json.tmp");
        let dest = self.connections_file();
        fs::write(&tmp, json).map_err(|e| format!("Could not write temporary connections file: {e}"))?;
        fs::rename(&tmp, &dest).map_err(|e| {
            let _ = fs::remove_file(&tmp);
            format!("Could not save connections file: {e}")
        })?;
        Ok(())
    }

    pub fn get_profile(&self, env_id: &str) -> Result<ConnectionProfile, String> {
        let profiles = self.load_profiles()?;
        let found = profiles
            .into_iter()
            .find(|p| p.id == env_id)
            .ok_or_else(|| format!("Unknown environment \"{env_id}\""))?;
        if found.connection_string.trim().is_empty() {
            return Err(format!(
                "Environment \"{}\" has no PostgreSQL IP/URL configured yet",
                found.label
            ));
        }
        Ok(found)
    }

    pub async fn get_pool(&self, env_id: &str) -> Result<PgPool, String> {
        {
            let guard = self.pools.read().await;
            if let Some(pool) = guard.get(env_id) {
                return Ok(pool.clone());
            }
        }
        let profile = self.get_profile(env_id)?;
        let pool = lazy_pool(&profile.connection_string, profile.ssl_mode)?;
        let mut guard = self.pools.write().await;
        if let Some(existing) = guard.get(env_id) {
            let existing = existing.clone();
            tokio::spawn(async move { pool.close().await });
            return Ok(existing);
        }
        guard.insert(env_id.to_string(), pool.clone());
        Ok(pool)
    }

    pub async fn upsert_profile(&self, input: ConnectionInput) -> Result<SafeConnectionProfile, String> {
        let id = input.id.trim().to_string();
        if id.is_empty() {
            return Err("id is required".into());
        }
        let mut profiles = self.load_profiles()?;
        let existing_idx = profiles.iter().position(|p| p.id == id);
        let existing = existing_idx.map(|i| profiles[i].clone());
        let resolved = resolve_input_connection_string(
            existing.as_ref().map(|e| e.connection_string.as_str()),
            input.connection_string.as_deref(),
            input.host.as_deref(),
            input.port,
            input.database.as_deref(),
            input.user.as_deref(),
            input.password.as_deref(),
        )?;

        let next = ConnectionProfile {
            id: id.clone(),
            label: input
                .label
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned)
                .or_else(|| existing.as_ref().map(|e| e.label.clone()))
                .unwrap_or_else(|| id.clone()),
            tier: input
                .tier
                .as_deref()
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned)
                .or_else(|| existing.as_ref().map(|e| e.tier.clone()))
                .unwrap_or_else(|| "custom".into()),
            connection_string: if !resolved.is_empty() {
                resolved
            } else {
                existing.map(|e| e.connection_string).unwrap_or_default()
            },
            ssl_mode: input
                .ssl_mode
                .or_else(|| profiles.iter().find(|p| p.id == id).map(|p| p.ssl_mode))
                .unwrap_or(SslMode::NoVerify),
            read_only: true,
        };

        if let Some(i) = existing_idx {
            profiles[i] = next.clone();
        } else {
            profiles.push(next.clone());
        }
        self.save_profiles(&profiles)?;

        let old_pool = {
            let mut guard = self.pools.write().await;
            guard.remove(&id)
        };
        if let Some(old) = old_pool {
            tokio::spawn(async move { old.close().await });
        }
        Ok(to_safe_profile(&next))
    }

    pub async fn test_connection(&self, input: TestConnectionInput) -> TestConnectionResult {
        let existing_url = input
            .env_id
            .as_deref()
            .and_then(|id| self.load_profiles().ok()?.into_iter().find(|p| p.id == id))
            .map(|p| p.connection_string);

        let resolved = match resolve_input_connection_string(
            existing_url.as_deref(),
            input.connection_string.as_deref(),
            input.host.as_deref(),
            input.port,
            input.database.as_deref(),
            input.user.as_deref(),
            input.password.as_deref(),
        ) {
            Ok(s) => s,
            Err(err) => return err_test_result(err),
        };

        let (pool, is_temp) = if !resolved.is_empty() {
            let mode = input.ssl_mode.unwrap_or(SslMode::NoVerify);
            match temp_pool(&resolved, mode).await {
                Ok(p) => (p, true),
                Err(err) => return err_test_result(err),
            }
        } else if let Some(env_id) = input.env_id.as_deref() {
            match self.get_pool(env_id).await {
                Ok(p) => (p, false),
                Err(err) => return err_test_result(err),
            }
        } else {
            return err_test_result("Provide Host/IP details or PostgreSQL URL".into());
        };

        let query_res = sqlx::query(
            "SELECT version() AS version, current_database() AS db, current_user AS usr, \
             to_regclass('jd_inspector.change_events') IS NOT NULL AS has_tracker",
        )
        .fetch_one(&pool)
        .await;

        if is_temp {
            pool.close().await;
        }

        match query_res {
            Ok(row) => TestConnectionResult {
                ok: true,
                version: row.try_get("version").ok(),
                current_database: row.try_get("db").ok(),
                current_user: row.try_get("usr").ok(),
                tracker_installed: row.try_get("has_tracker").ok(),
                error: None,
            },
            Err(e) => err_test_result(format_connection_error(&e.to_string())),
        }
    }

    pub async fn close_all_pools(&self) {
        let all: Vec<PgPool> = {
            let mut guard = self.pools.write().await;
            guard.drain().map(|(_, p)| p).collect()
        };
        for pool in all {
            pool.close().await;
        }
    }
}

fn err_test_result(error: String) -> TestConnectionResult {
    TestConnectionResult {
        ok: false,
        version: None,
        current_database: None,
        current_user: None,
        tracker_installed: None,
        error: Some(error),
    }
}

fn copy_if_absent(src: &Path, dest: &Path) -> std::io::Result<()> {
    if dest.exists() {
        return Ok(());
    }
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::copy(src, dest)?;
    Ok(())
}

pub fn default_profiles() -> Vec<ConnectionProfile> {
    vec![
        ConnectionProfile {
            id: "local".into(),
            label: "Local Dev IP".into(),
            tier: "local".into(),
            connection_string: String::new(),
            ssl_mode: SslMode::Disable,
            read_only: true,
        },
        ConnectionProfile {
            id: "staging".into(),
            label: "Staging IP".into(),
            tier: "staging".into(),
            connection_string: String::new(),
            ssl_mode: SslMode::NoVerify,
            read_only: true,
        },
        ConnectionProfile {
            id: "live".into(),
            label: "Live / Prod IP".into(),
            tier: "live".into(),
            connection_string: String::new(),
            ssl_mode: SslMode::NoVerify,
            read_only: true,
        },
    ]
}

fn encode_component(value: &str) -> String {
    utf8_percent_encode(value, NON_ALPHANUMERIC).to_string()
}

pub fn build_connection_string(
    host: &str,
    port: Option<u16>,
    database: &str,
    user: &str,
    password: Option<&str>,
) -> String {
    let trimmed = host.trim();
    let host_part = if trimmed.contains(':') && !trimmed.starts_with('[') {
        format!("[{trimmed}]")
    } else {
        trimmed.to_string()
    };
    let port = port.unwrap_or(5432);
    let db = database.trim().trim_start_matches('/');
    let enc_user = encode_component(user.trim());
    let auth = match password.filter(|p| !p.is_empty()) {
        Some(p) => format!("{enc_user}:{}", encode_component(p)),
        None => enc_user,
    };
    format!("postgresql://{auth}@{host_part}:{port}/{db}")
}

pub fn validate_connection_string(url_str: &str) -> Result<String, String> {
    let parsed = Url::parse(url_str).map_err(|_| {
        "Invalid PostgreSQL URL format. Expected postgresql://user:pass@host:5432/database"
            .to_string()
    })?;
    if !matches!(parsed.scheme(), "postgres" | "postgresql") {
        return Err("PostgreSQL URL must start with postgres:// or postgresql://".into());
    }
    if parsed.host_str().is_none() {
        return Err("PostgreSQL URL is missing a host or IP address".into());
    }
    Ok(url_str.to_string())
}

pub fn resolve_input_connection_string(
    existing_url: Option<&str>,
    connection_string: Option<&str>,
    host: Option<&str>,
    port: Option<u16>,
    database: Option<&str>,
    user: Option<&str>,
    password: Option<&str>,
) -> Result<String, String> {
    if let Some(raw) = connection_string.map(str::trim).filter(|s| !s.is_empty()) {
        return validate_connection_string(raw);
    }
    let h = host.map(str::trim).unwrap_or("");
    let db = database.map(str::trim).unwrap_or("");
    let usr = user.map(str::trim).unwrap_or("");
    if !h.is_empty() && !db.is_empty() && !usr.is_empty() {
        let mut pwd = password.filter(|p| !p.is_empty()).map(ToOwned::to_owned);
        if pwd.is_none() {
            if let Some(old_url) = existing_url.filter(|s| !s.trim().is_empty()) {
                if let Ok(u) = Url::parse(old_url) {
                    if let Some(p) = u.password() {
                        pwd = Some(percent_decode_str(p).decode_utf8_lossy().into_owned());
                    }
                }
            }
        }
        return Ok(build_connection_string(h, port, db, usr, pwd.as_deref()));
    }
    Ok(String::new())
}

pub struct MaskedInfo {
    pub masked_url: String,
    pub host: Option<String>,
    pub port: Option<u16>,
    pub database: Option<String>,
    pub user: Option<String>,
}

pub fn mask_connection_url(url_str: &str) -> MaskedInfo {
    if url_str.is_empty() {
        return MaskedInfo {
            masked_url: String::new(),
            host: None,
            port: None,
            database: None,
            user: None,
        };
    }
    match Url::parse(url_str) {
        Ok(u) => {
            let user = percent_decode_str(u.username())
                .decode_utf8_lossy()
                .into_owned();
            let host = u.host_str().map(ToOwned::to_owned);
            let port = u.port().unwrap_or(5432);
            let database = u.path().trim_start_matches('/').to_string();
            let masked_auth = if !user.is_empty() {
                if u.password().is_some() {
                    format!("{user}:****@")
                } else {
                    format!("{user}@")
                }
            } else {
                String::new()
            };
            let host_display = host.as_deref().unwrap_or("");
            MaskedInfo {
                masked_url: format!("{}://{masked_auth}{host_display}:{port}/{database}", u.scheme()),
                host,
                port: Some(port),
                database: Some(database),
                user: if user.is_empty() { None } else { Some(user) },
            }
        }
        Err(_) => MaskedInfo {
            masked_url: "invalid-url".into(),
            host: None,
            port: None,
            database: None,
            user: None,
        },
    }
}

pub fn to_safe_profile(p: &ConnectionProfile) -> SafeConnectionProfile {
    let info = mask_connection_url(&p.connection_string);
    SafeConnectionProfile {
        id: p.id.clone(),
        label: p.label.clone(),
        tier: p.tier.clone(),
        configured: !p.connection_string.trim().is_empty(),
        masked_url: info.masked_url,
        host: info.host,
        port: info.port,
        database: info.database,
        user: info.user,
        ssl_mode: p.ssl_mode,
        read_only: true,
        tracker_installed: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_and_masks_ipv6_and_special_passwords() {
        let built = build_connection_string("::1", Some(5433), "/mydb", "pg user", Some("p@ss/w:rd#1"));
        assert!(built.contains("@[::1]:5433/mydb"), "got {built}");
        assert!(validate_connection_string(&built).is_ok());
        let masked = mask_connection_url(&built);
        assert!(!masked.masked_url.contains("p@ss"));
        assert!(masked.masked_url.contains(":****@"));
        assert_eq!(masked.user.as_deref(), Some("pg user"));
        assert_eq!(masked.database.as_deref(), Some("mydb"));
        assert_eq!(masked.port, Some(5433));
    }

    #[test]
    fn preserves_saved_password_on_blank_edit() {
        let existing = "postgresql://alice:s%40cret@127.0.0.1:5432/app";
        let resolved = resolve_input_connection_string(
            Some(existing),
            None,
            Some("10.0.0.2"),
            Some(5432),
            Some("app"),
            Some("alice"),
            Some(""),
        )
        .unwrap();
        let u = Url::parse(&resolved).unwrap();
        assert_eq!(u.host_str(), Some("10.0.0.2"));
        assert_eq!(
            percent_decode_str(u.password().unwrap()).decode_utf8_lossy(),
            "s@cret"
        );
    }

    #[test]
    fn rejects_invalid_scheme_and_malformed_profiles() {
        assert!(validate_connection_string("http://127.0.0.1:5432/db").is_err());
        assert!(validate_connection_string("not a url").is_err());

        let tmp = std::env::temp_dir().join(format!("pglens-cfg-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();
        fs::write(tmp.join("connections.json"), "{broken json").unwrap();
        let state = AppState::new(tmp.clone());
        assert!(state.load_profiles().is_err());
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn copy_if_absent_never_overwrites_destination() {
        let tmp = std::env::temp_dir().join(format!("pglens-mig-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();
        let src = tmp.join("src.json");
        let dst = tmp.join("dst.json");
        fs::write(&src, "SOURCE").unwrap();
        fs::write(&dst, "EXISTING").unwrap();
        copy_if_absent(&src, &dst).unwrap();
        assert_eq!(fs::read_to_string(&dst).unwrap(), "EXISTING");
        let _ = fs::remove_dir_all(&tmp);
    }
}
