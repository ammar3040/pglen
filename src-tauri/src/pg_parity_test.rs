//! Real PostgreSQL 16 parity integration test.
//! Run with: PGLENS_TEST_PG_URL=postgres://postgres@127.0.0.1:PORT/postgres cargo test -- --ignored --nocapture
use crate::connections::AppState;
use crate::introspect::{get_global_timeline, get_row_history, get_table_rows, list_schemas_and_tables};
use crate::models::{
    ConnectionInput, SslMode, TableRowsQuery, TestConnectionInput, TimelineQuery,
    TrackerSettingsInput,
};
use crate::tracker::{get_tracker_status, install_tracker, uninstall_tracker, update_tracker_settings};
use std::fs;

#[tokio::test]
#[ignore]
async fn full_postgres_parity_with_node_backend() {
    let url = std::env::var("PGLENS_TEST_PG_URL").expect("Set PGLENS_TEST_PG_URL");
    let tmp = std::env::temp_dir().join(format!("pglens-rust-parity-{}", std::process::id()));
    let _ = fs::remove_dir_all(&tmp);
    let state = AppState::new(tmp.clone());

    // 1. Test connection + save profile (never leaks password)
    let tr = state
        .test_connection(TestConnectionInput {
            env_id: None,
            connection_string: Some(url.clone()),
            host: None,
            port: None,
            database: None,
            user: None,
            password: None,
            ssl_mode: Some(SslMode::Disable),
        })
        .await;
    assert!(tr.ok, "test_connection failed: {:?}", tr.error);
    assert_eq!(tr.current_database.as_deref(), Some("postgres"));

    let saved = state
        .upsert_profile(ConnectionInput {
            id: "local".into(),
            label: Some("Local Parity".into()),
            tier: Some("local".into()),
            connection_string: Some(url.clone()),
            host: None,
            port: None,
            database: None,
            user: None,
            password: None,
            ssl_mode: Some(SslMode::Disable),
        })
        .await
        .unwrap();
    assert!(saved.configured);

    let pool = state.get_pool("local").await.unwrap();

    // 2. Seed diverse tables (domain, audit, migration, view, wide no-PK, timestamptz composite PK)
    sqlx::query("CREATE SCHEMA IF NOT EXISTS audit").execute(&pool).await.unwrap();
    sqlx::query("CREATE TABLE public.schema_migrations (version text PRIMARY KEY)").execute(&pool).await.unwrap();
    sqlx::query("CREATE TABLE audit.audit_events (id serial PRIMARY KEY, msg text)").execute(&pool).await.unwrap();
    sqlx::query(
        "CREATE TABLE public.smoke_items (id int PRIMARY KEY, name text, qty int, note text, big_id bigint, raw_bin bytea, password_hash text, payload json)",
    )
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query("CREATE TABLE public.nopk_items (k text, v int)").execute(&pool).await.unwrap();
    sqlx::query("CREATE VIEW public.smoke_view AS SELECT id, name FROM public.smoke_items").execute(&pool).await.unwrap();
    sqlx::query(
        "CREATE TABLE public.tspk_items (id bigint NOT NULL, occurred_at timestamptz NOT NULL, status text, PRIMARY KEY (id, occurred_at))",
    )
    .execute(&pool)
    .await
    .unwrap();

    // 3. Install confirmation guard + install
    assert!(install_tracker(&state, "local", false).await.is_err());
    let inst = install_tracker(&state, "local", true).await.unwrap();
    assert_eq!(inst.attached_count, 3, "only real domain tables should be attached");
    assert_eq!(inst.skipped_count, 0);

    let st = get_tracker_status(&state, "local").await.unwrap();
    assert!(st.installed);
    assert_eq!(st.attached_tables, 3);
    assert_eq!(st.total_domain_tables, 3);

    // 4. Write diverse changes with different sources
    sqlx::query(
        "INSERT INTO public.smoke_items VALUES \
         (1, 'Row A', 10, 'init', 9007199254740993, E'\\\\xDEADBEEF', 'secret1', '{\"z\":2}'), \
         (2, 'Row B', 99, 'to-delete', 42, NULL, '', '{\"z\":1}')",
    )
    .execute(&pool)
    .await
    .unwrap();

    let mut tx = pool.begin().await.unwrap();
    sqlx::query("SET LOCAL application_name = 'mysql-dms-sync'").execute(&mut *tx).await.unwrap();
    sqlx::query("UPDATE public.smoke_items SET qty = 25 WHERE id = 1").execute(&mut *tx).await.unwrap();
    tx.commit().await.unwrap();

    let mut tx = pool.begin().await.unwrap();
    sqlx::query("SET LOCAL application_name = 'pgAdmin 4'").execute(&mut *tx).await.unwrap();
    sqlx::query("UPDATE public.smoke_items SET note = 'manual override', password_hash = 'secret2' WHERE id = 1").execute(&mut *tx).await.unwrap();
    tx.commit().await.unwrap();

    let mut tx = pool.begin().await.unwrap();
    sqlx::query("SET LOCAL application_name = 'jd-core-api'").execute(&mut *tx).await.unwrap();
    sqlx::query("UPDATE public.smoke_items SET name = 'Row A Renamed' WHERE id = 1").execute(&mut *tx).await.unwrap();
    tx.commit().await.unwrap();

    sqlx::query("DELETE FROM public.smoke_items WHERE id = 2").execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO public.nopk_items VALUES ('alpha', 7)").execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO public.tspk_items VALUES (101, '2026-12-23T09:15:30.123456+00:00', 'pending')").execute(&pool).await.unwrap();
    let mut tx = pool.begin().await.unwrap();
    sqlx::query("SET LOCAL application_name = 'pgAdmin 4'").execute(&mut *tx).await.unwrap();
    sqlx::query("UPDATE public.tspk_items SET status = 'verified' WHERE id = 101").execute(&mut *tx).await.unwrap();
    tx.commit().await.unwrap();

    // 5. Verify list_schemas_and_tables filters internal & tags views
    let list = list_schemas_and_tables(&state, "local", 60).await.unwrap();
    assert!(list.tracker_installed);
    let shown: Vec<_> = list
        .tables
        .iter()
        .filter(|t| !t.is_internal.unwrap_or(false))
        .map(|t| t.full_name.as_str())
        .collect();
    assert!(shown.contains(&"public.smoke_items"));
    assert!(shown.contains(&"public.nopk_items"));
    assert!(shown.contains(&"public.tspk_items"));
    assert!(shown.contains(&"public.smoke_view"));
    assert!(!shown.contains(&"public.schema_migrations"));
    assert!(!shown.contains(&"audit.audit_events"));

    // 6. Verify all 6 tabs + bigint string parity + secret redaction + json sort
    let q = |tab: &str, sort_col: Option<&str>| TableRowsQuery {
        env: "local".into(),
        schema: "public".into(),
        table: "smoke_items".into(),
        window_minutes: Some(60),
        tab: Some(tab.into()),
        page: Some(1),
        page_size: Some(50),
        search: None,
        sort_col: sort_col.map(ToOwned::to_owned),
        sort_dir: Some("asc".into()),
        ignore_ts: Some(false),
    };
    let all = get_table_rows(&state, q("all", Some("payload"))).await.unwrap();
    assert_eq!(all.rows.len(), 1);
    let r1 = &all.rows[0];
    assert_eq!(r1.values["big_id"], "9007199254740993");
    assert_eq!(r1.values["password_hash"], "***REDACTED***");
    assert_eq!(r1.changed_cells["qty"]["sourceKind"], "mysql_sync");
    assert_eq!(r1.changed_cells["qty"]["beforeVal"], 10);
    assert_eq!(r1.changed_cells["qty"]["afterVal"], 25);
    assert_eq!(r1.changed_cells["note"]["sourceKind"], "manual_edit");
    assert_eq!(r1.changed_cells["password_hash"]["beforeVal"], "***REDACTED***");
    assert_eq!(r1.changed_cells["password_hash"]["afterVal"], "***REDACTED***");
    assert_eq!(r1.changed_cells["name"]["sourceKind"], "app_write");

    assert_eq!(get_table_rows(&state, q("manual_edit", None)).await.unwrap().rows.len(), 1);
    assert_eq!(get_table_rows(&state, q("mysql_sync", None)).await.unwrap().rows.len(), 1);
    assert_eq!(get_table_rows(&state, q("app_write", None)).await.unwrap().rows.len(), 1);
    let del = get_table_rows(&state, q("deleted", None)).await.unwrap();
    assert_eq!(del.rows.len(), 1);
    assert_eq!(del.rows[0].values["name"], "Row B");

    // No-PK + timestamptz composite PK highlights
    let nopk = get_table_rows(
        &state,
        TableRowsQuery {
            table: "nopk_items".into(),
            ..q("new_row", None)
        },
    )
    .await
    .unwrap();
    assert_eq!(nopk.rows.len(), 1);
    assert_eq!(nopk.rows[0].row_highlight, "new_row");

    let tspk = get_table_rows(
        &state,
        TableRowsQuery {
            table: "tspk_items".into(),
            ..q("manual_edit", None)
        },
    )
    .await
    .unwrap();
    assert_eq!(tspk.rows.len(), 1);
    assert_eq!(tspk.rows[0].changed_cells["status"]["beforeVal"], "pending");
    assert_eq!(tspk.rows[0].changed_cells["status"]["afterVal"], "verified");

    // 7. Row history + timeline
    let hist = get_row_history(&state, "local", "public", "smoke_items", "id=1").await.unwrap();
    assert!(hist.events.len() >= 4);

    let tl = get_global_timeline(
        &state,
        TimelineQuery {
            env: "local".into(),
            window_minutes: Some(60),
            source: Some("manual_edit".into()),
            op: Some("UPDATE".into()),
            schema: Some("public".into()),
            exclude_sessions: Some(true),
            limit: Some(50),
        },
    )
    .await
    .unwrap();
    assert!(tl.tracker_installed);
    assert_eq!(tl.events.len(), 2);

    // 8. Settings validation (bad regex rejected, retention bounds checked)
    assert!(update_tracker_settings(
        &state,
        TrackerSettingsInput {
            env_id: "local".into(),
            mysql_sync_roles: None,
            mysql_sync_app_regex: Some("([unclosed".into()),
            manual_app_regex: None,
            app_roles: None,
            app_name_regex: None,
            retention_days: None,
        }
    )
    .await
    .is_err());
    assert!(update_tracker_settings(
        &state,
        TrackerSettingsInput {
            env_id: "local".into(),
            mysql_sync_roles: None,
            mysql_sync_app_regex: None,
            manual_app_regex: None,
            app_roles: None,
            app_name_regex: None,
            retention_days: Some(0),
        }
    )
    .await
    .is_err());

    // 9. Uninstall confirmation guard + clean removal
    assert!(uninstall_tracker(&state, "local", false).await.is_err());
    let un = uninstall_tracker(&state, "local", true).await.unwrap();
    assert!(!un.installed);
    assert_eq!(un.attached_tables, 0);

    state.close_all_pools().await;
    let _ = fs::remove_dir_all(&tmp);
    println!("RUST/TAURI POSTGRESQL 16 PARITY TEST PASSED!");
}
