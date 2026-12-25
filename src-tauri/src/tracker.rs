//! Trigger installer, status, uninstaller, and detection-rule commands.
use crate::connections::AppState;
use crate::database::{browse_transaction, maintenance_transaction};
use crate::models::{
    AttachTableResult, InstallTrackerResult, TrackerSettings, TrackerSettingsInput, TrackerStatus,
};
use chrono::{DateTime, Utc};
use sqlx::{Executor, Row};
use std::collections::HashMap;

pub const INSTALL_SQL: &str = include_str!("../../sql/001_jd_inspector_install.sql");
pub const UNINSTALL_SQL: &str = include_str!("../../sql/002_jd_inspector_uninstall.sql");

const DOMAIN_FILTER_SQL: &str = r#"
  c.relkind IN ('r', 'p')
  AND NOT c.relispartition
  AND n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast', 'jd_inspector', 'pglens', 'audit')
  AND n.nspname NOT LIKE 'pg_temp%'
  AND n.nspname NOT LIKE 'pg_toast%'
  AND NOT (n.nspname = 'public' AND c.relname IN (
    'schema_migrations',
    '_prisma_migrations',
    '__drizzle_migrations',
    'flyway_schema_history',
    'knex_migrations',
    'knex_migrations_lock',
    'sequelize_meta'
  ))
"#;

pub async fn get_tracker_status(state: &AppState, env_id: &str) -> Result<TrackerStatus, String> {
    let pool = state.get_pool(env_id).await?;
    let mut tx = browse_transaction(&pool).await?;

    let counts_sql = format!(
        "SELECT \
           count(*) FILTER (WHERE {DOMAIN_FILTER_SQL})::bigint AS total_domain, \
           count(*) FILTER (WHERE {DOMAIN_FILTER_SQL} AND EXISTS ( \
             SELECT 1 FROM pg_trigger tg WHERE tg.tgrelid = c.oid \
             AND tg.tgname = 'trg_jd_inspector_track' AND NOT tg.tgisinternal \
           ))::bigint AS attached \
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace"
    );
    let tbl_row = sqlx::query(&counts_sql)
        .fetch_one(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
    let total_domain_tables: i64 = tbl_row.try_get("total_domain").unwrap_or(0);
    let attached_tables: i64 = tbl_row.try_get("attached").unwrap_or(0);

    let installed: bool =
        sqlx::query_scalar("SELECT to_regclass('jd_inspector.change_events') IS NOT NULL")
            .fetch_one(&mut *tx)
            .await
            .unwrap_or(false);

    if !installed {
        let _ = tx.commit().await;
        return Ok(TrackerStatus {
            installed: false,
            attached_tables,
            total_domain_tables,
            total_events: 0,
            latest_event_at: None,
            settings: None,
            by_source: HashMap::new(),
        });
    }

    let ev_row = sqlx::query(
        "SELECT count(*)::bigint AS total_events, max(occurred_at) AS latest FROM jd_inspector.change_events",
    )
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| e.to_string())?;
    let total_events: i64 = ev_row.try_get("total_events").unwrap_or(0);
    let latest_event_at: Option<String> = ev_row
        .try_get::<Option<DateTime<Utc>>, _>("latest")
        .ok()
        .flatten()
        .map(|dt| dt.to_rfc3339());

    let src_rows = sqlx::query(
        "SELECT source_kind, count(*)::bigint AS cnt FROM jd_inspector.change_events GROUP BY source_kind",
    )
    .fetch_all(&mut *tx)
    .await
    .map_err(|e| e.to_string())?;
    let mut by_source = HashMap::new();
    for r in src_rows {
        let k: String = r.try_get("source_kind").unwrap_or_default();
        let c: i64 = r.try_get("cnt").unwrap_or(0);
        by_source.insert(k, c);
    }

    let set_row = sqlx::query(
        "SELECT mysql_sync_roles, mysql_sync_app_regex, manual_app_regex, app_roles, app_name_regex, retention_days \
         FROM jd_inspector.settings WHERE id = 1",
    )
    .fetch_optional(&mut *tx)
    .await
    .map_err(|e| e.to_string())?;

    let settings = set_row.map(|s| TrackerSettings {
        mysql_sync_roles: s.try_get("mysql_sync_roles").unwrap_or_default(),
        mysql_sync_app_regex: s.try_get("mysql_sync_app_regex").unwrap_or_default(),
        manual_app_regex: s.try_get("manual_app_regex").unwrap_or_default(),
        app_roles: s.try_get("app_roles").unwrap_or_default(),
        app_name_regex: s.try_get("app_name_regex").unwrap_or_default(),
        retention_days: s.try_get("retention_days").unwrap_or(30),
    });

    tx.commit().await.map_err(|e| e.to_string())?;
    Ok(TrackerStatus {
        installed: true,
        attached_tables,
        total_domain_tables,
        total_events,
        latest_event_at,
        settings,
        by_source,
    })
}

pub async fn attach_single_table(
    state: &AppState,
    env_id: &str,
    schema_name: &str,
    table_name: &str,
) -> Result<AttachTableResult, String> {
    let pool = state.get_pool(env_id).await?;
    let mut tx = maintenance_transaction(&pool).await?;
    let exists: bool =
        sqlx::query_scalar("SELECT to_regprocedure('jd_inspector.attach_table(text,text)') IS NOT NULL")
            .fetch_one(&mut *tx)
            .await
            .map_err(|e| e.to_string())?;
    if !exists {
        return Err(
            "Tracker is not installed yet. Open Setup Triggers and click \"Install tracker\" first."
                .into(),
        );
    }
    let pk_spec: String = sqlx::query_scalar("SELECT jd_inspector.attach_table($1, $2)")
        .bind(schema_name)
        .bind(table_name)
        .fetch_one(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
    tx.commit().await.map_err(|e| e.to_string())?;
    let status = get_tracker_status(state, env_id).await?;
    Ok(AttachTableResult { pk_spec, status })
}

pub async fn install_tracker(
    state: &AppState,
    env_id: &str,
    confirm: bool,
) -> Result<InstallTrackerResult, String> {
    if !confirm {
        return Err("Confirmation required to install tracker triggers".into());
    }
    let pool = state.get_pool(env_id).await?;
    let mut tx = maintenance_transaction(&pool).await?;
    tx.as_mut()
        .execute(INSTALL_SQL)
        .await
        .map_err(|e| e.to_string())?;
    let attached_count: i64 = sqlx::query_scalar(
        "SELECT count(*)::bigint FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid \
         WHERE t.tgname = 'trg_jd_inspector_track' AND NOT t.tgisinternal AND NOT c.relispartition",
    )
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| e.to_string())?;
    tx.commit().await.map_err(|e| e.to_string())?;

    let status = get_tracker_status(state, env_id).await?;
    let skipped_count = (status.total_domain_tables - status.attached_tables).max(0);
    Ok(InstallTrackerResult {
        attached_count,
        skipped_count,
        status,
    })
}

pub async fn uninstall_tracker(
    state: &AppState,
    env_id: &str,
    confirm: bool,
) -> Result<TrackerStatus, String> {
    if !confirm {
        return Err("Confirmation required to uninstall tracker triggers".into());
    }
    let pool = state.get_pool(env_id).await?;
    let mut tx = maintenance_transaction(&pool).await?;
    tx.as_mut()
        .execute(UNINSTALL_SQL)
        .await
        .map_err(|e| e.to_string())?;
    tx.commit().await.map_err(|e| e.to_string())?;
    get_tracker_status(state, env_id).await
}

pub async fn update_tracker_settings(
    state: &AppState,
    input: TrackerSettingsInput,
) -> Result<TrackerStatus, String> {
    if let Some(days) = input.retention_days {
        if !(1..=3650).contains(&days) {
            return Err("Retention days must be between 1 and 3650.".into());
        }
    }
    let pool = state.get_pool(&input.env_id).await?;
    let mut tx = maintenance_transaction(&pool).await?;
    for expr in [
        input.mysql_sync_app_regex.as_deref(),
        input.manual_app_regex.as_deref(),
        input.app_name_regex.as_deref(),
    ]
    .into_iter()
    .flatten()
    {
        if expr.trim().is_empty() {
            return Err("Source detection regex must not be empty.".into());
        }
        sqlx::query("SELECT $1::text ~ $2::text")
            .bind("")
            .bind(expr)
            .execute(&mut *tx)
            .await
            .map_err(|e| format!("Invalid PostgreSQL regex: {e}"))?;
    }
    sqlx::query(
        "UPDATE jd_inspector.settings \
         SET mysql_sync_roles     = coalesce($1, mysql_sync_roles), \
             mysql_sync_app_regex = coalesce($2, mysql_sync_app_regex), \
             manual_app_regex     = coalesce($3, manual_app_regex), \
             app_roles            = coalesce($4, app_roles), \
             app_name_regex       = coalesce($5, app_name_regex), \
             retention_days       = coalesce($6, retention_days), \
             updated_at           = now() \
         WHERE id = 1",
    )
    .bind(input.mysql_sync_roles)
    .bind(input.mysql_sync_app_regex)
    .bind(input.manual_app_regex)
    .bind(input.app_roles)
    .bind(input.app_name_regex)
    .bind(input.retention_days)
    .execute(&mut *tx)
    .await
    .map_err(|e| e.to_string())?;
    tx.commit().await.map_err(|e| e.to_string())?;
    get_tracker_status(state, &input.env_id).await
}
