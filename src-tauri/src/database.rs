//! Native PostgreSQL connection pooling and transaction guards.
use crate::models::SslMode;
use sqlx::{
    postgres::{PgConnectOptions, PgPoolOptions, PgSslMode},
    PgPool, Postgres, Transaction,
};
use std::{str::FromStr, time::Duration};
use url::Url;

/// Match the existing application's explicit TLS policy. Never fall back to plaintext.
pub fn effective_ssl(url_mode: Option<&str>, fallback: SslMode) -> PgSslMode {
    match url_mode {
        Some("disable") => PgSslMode::Disable,
        Some("no-verify" | "prefer" | "allow") => PgSslMode::Require,
        Some("require") if fallback == SslMode::NoVerify => PgSslMode::Require,
        Some("require" | "verify-ca" | "verify-full") => PgSslMode::VerifyFull,
        _ => match fallback {
            SslMode::Disable => PgSslMode::Disable,
            SslMode::Require => PgSslMode::VerifyFull,
            SslMode::NoVerify => PgSslMode::Require,
        },
    }
}

pub fn build_connect_options(
    connection_string: &str,
    fallback: SslMode,
    statement_timeout_ms: u64,
    app_name: &str,
) -> Result<PgConnectOptions, String> {
    let mut url = Url::parse(connection_string).map_err(|_| "Invalid PostgreSQL URL format.")?;
    if !matches!(url.scheme(), "postgres" | "postgresql") || url.host_str().is_none() {
        return Err("PostgreSQL URL must start with postgres:// or postgresql:// and include a host.".into());
    }
    let mode = url
        .query_pairs()
        .find(|(key, _)| key == "sslmode")
        .map(|(_, value)| value.to_lowercase());
    let ssl = effective_ssl(mode.as_deref(), fallback);
    let query: Vec<(String, String)> = url
        .query_pairs()
        .filter(|(key, _)| key != "sslmode")
        .map(|(key, value)| (key.into_owned(), value.into_owned()))
        .collect();
    url.set_query(None);
    if !query.is_empty() {
        url.query_pairs_mut().extend_pairs(query);
    }
    let timeout_str = format!("{statement_timeout_ms}");
    // Never include parser errors verbatim because they can contain credential-bearing URLs.
    Ok(PgConnectOptions::from_str(url.as_str())
        .map_err(|_| "Unsupported PostgreSQL connection options.")?
        .ssl_mode(ssl)
        .application_name(app_name)
        .statement_cache_capacity(32)
        .options([
            ("statement_timeout", timeout_str.as_str()),
            ("idle_in_transaction_session_timeout", "30000"),
        ]))
}

pub fn lazy_pool(connection_string: &str, fallback: SslMode) -> Result<PgPool, String> {
    let options = build_connect_options(connection_string, fallback, 12_000, "pglens")?;
    Ok(PgPoolOptions::new()
        .min_connections(0)
        .max_connections(3)
        .idle_timeout(Duration::from_secs(15))
        .acquire_timeout(Duration::from_secs(8))
        .connect_lazy_with(options))
}

pub async fn temp_pool(connection_string: &str, fallback: SslMode) -> Result<PgPool, String> {
    let options = build_connect_options(connection_string, fallback, 8_000, "pglens-test")?;
    PgPoolOptions::new()
        .min_connections(0)
        .max_connections(1)
        .acquire_timeout(Duration::from_secs(8))
        .connect_with(options)
        .await
        .map_err(|e| format_connection_error(&e.to_string()))
}

pub fn format_connection_error(raw: &str) -> String {
    let lower = raw.to_lowercase();
    if lower.contains("does not support ssl") {
        return format!("{raw} — Tip: Switch SSL Mode to \"Disable SSL\" and test again.");
    }
    if lower.contains("self-signed")
        || lower.contains("self signed")
        || lower.contains("unable to verify")
        || lower.contains("invalid peer certificate")
    {
        return format!("{raw} — Tip: Switch SSL Mode to \"Require SSL (self-signed ok)\" and test again.");
    }
    if lower.contains("connection refused")
        || lower.contains("timed out")
        || lower.contains("timeout")
        || lower.contains("econnrefused")
    {
        return format!("{raw} — Check host/IP, port, firewall, or VPN access for this database.");
    }
    raw.to_string()
}

/// Dropping an unfinished SQLx transaction queues a rollback before pool reuse.
pub async fn browse_transaction(pool: &PgPool) -> Result<Transaction<'_, Postgres>, String> {
    let mut tx = pool.begin().await.map_err(|e| format_connection_error(&e.to_string()))?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        .execute(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
    sqlx::query("SET LOCAL statement_timeout = '12000'")
        .execute(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
    Ok(tx)
}

pub async fn maintenance_transaction(pool: &PgPool) -> Result<Transaction<'_, Postgres>, String> {
    let mut tx = pool.begin().await.map_err(|e| format_connection_error(&e.to_string()))?;
    sqlx::query("SET LOCAL statement_timeout = '30000'")
        .execute(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
    Ok(tx)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tls_policy_preserves_existing_explicit_choices() {
        assert!(matches!(effective_ssl(None, SslMode::Require), PgSslMode::VerifyFull));
        assert!(matches!(effective_ssl(Some("require"), SslMode::NoVerify), PgSslMode::Require));
        assert!(matches!(effective_ssl(Some("verify-full"), SslMode::NoVerify), PgSslMode::VerifyFull));
        assert!(matches!(effective_ssl(Some("disable"), SslMode::Require), PgSslMode::Disable));
        assert!(matches!(effective_ssl(Some("prefer"), SslMode::Disable), PgSslMode::Require));
    }
}
