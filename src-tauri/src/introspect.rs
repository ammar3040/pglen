//! Read-only schema introspection, paginated diff grid, row history, and timeline.
use crate::connections::AppState;
use crate::database::browse_transaction;
use crate::models::{
    AnnotatedRow, CellChangeInfo, ChangeEventRecord, ColumnMeta, MysqlOrigin, RowHistoryResponse,
    TabCounts, TableRowsQuery, TableRowsResponse, TableSummary, TablesListResponse, TimelineQuery,
    TimelineResponse,
};
use chrono::{DateTime, Utc};
use serde_json::{Map, Value};
use sqlx::postgres::PgRow;
use sqlx::Row;
use std::collections::{HashMap, HashSet};

const SENSITIVE_COLUMNS: &[&str] = &[
    "password_hash",
    "token_hash",
    "secret_hash",
    "code_hash",
    "ciphertext",
    "wrapped_dek",
    "key_cipher",
    "totp_secret",
    "recovery_code_hash",
];

const NON_ORDERABLE_TYPES: &[&str] = &[
    "json",
    "xml",
    "point",
    "path",
    "box",
    "circle",
    "line",
    "lseg",
    "polygon",
    "txid_snapshot",
    "pg_snapshot",
    "pg_lsn",
];

const INTERNAL_MIGRATION_TABLES: &[&str] = &[
    "schema_migrations",
    "_prisma_migrations",
    "__drizzle_migrations",
    "flyway_schema_history",
    "knex_migrations",
    "knex_migrations_lock",
    "sequelize_meta",
];

fn qi(ident: &str) -> String {
    format!("\"{}\"", ident.replace('"', "\"\""))
}

fn is_sensitive(col: &str) -> bool {
    SENSITIVE_COLUMNS.contains(&col)
}

fn is_non_orderable(dt: &str) -> bool {
    NON_ORDERABLE_TYPES.contains(&dt.to_lowercase().as_str())
}

fn is_timestamp_col(dt: &str) -> bool {
    let lower = dt.to_lowercase();
    lower.contains("timestamp") || lower == "date"
}

fn is_integer_col(dt: &str) -> bool {
    matches!(
        dt.to_lowercase().as_str(),
        "bigint" | "integer" | "smallint" | "int8" | "int4" | "int2"
    )
}

fn is_bigint_col(col: &ColumnMeta) -> bool {
    let dt = col.data_type.to_lowercase();
    let udt = col.udt_name.to_lowercase();
    dt == "bigint" || udt == "int8"
}

fn is_bytea_col(col: &ColumnMeta) -> bool {
    col.udt_name.eq_ignore_ascii_case("bytea") || col.data_type.eq_ignore_ascii_case("bytea")
}

fn redact_json_value(col: &ColumnMeta, val: Value) -> Value {
    if col.is_sensitive {
        let non_empty = match &val {
            Value::Null => false,
            Value::String(s) => !s.is_empty(),
            _ => true,
        };
        if non_empty {
            return Value::String("***REDACTED***".into());
        }
    }
    if is_bytea_col(col) {
        if let Value::String(s) = &val {
            if let Some(hex_body) = s.strip_prefix("\\x") {
                if hex_body.len() > 48 {
                    return Value::String(format!("\\x{}…", &hex_body[..48]));
                }
            }
        }
    }
    if is_bigint_col(col) {
        if let Value::Number(n) = &val {
            return Value::String(n.to_string());
        }
    }
    val
}

fn value_to_pk_part(val: Option<&Value>) -> String {
    match val {
        None | Some(Value::Null) => "NULL".into(),
        Some(Value::String(s)) => s.clone(),
        Some(Value::Bool(b)) => b.to_string(),
        Some(Value::Number(n)) => n.to_string(),
        Some(other) => other.to_string(),
    }
}

fn build_row_pk_obj(pk_cols: &[String], row: &Map<String, Value>) -> Map<String, Value> {
    let mut obj = Map::new();
    if pk_cols.is_empty() {
        obj.insert("_row".into(), Value::String("no-pk".into()));
        return obj;
    }
    for col in pk_cols {
        obj.insert(col.clone(), row.get(col).cloned().unwrap_or(Value::Null));
    }
    obj
}

fn parse_event_row(r: &PgRow) -> ChangeEventRecord {
    let occurred_at = r
        .try_get::<DateTime<Utc>, _>("occurred_at")
        .map(|dt| dt.to_rfc3339())
        .unwrap_or_default();
    ChangeEventRecord {
        id: r.try_get("id").unwrap_or(0),
        occurred_at,
        schema_name: r.try_get("schema_name").unwrap_or_default(),
        table_name: r.try_get("table_name").unwrap_or_default(),
        op: r.try_get("op").unwrap_or_default(),
        row_pk: r.try_get("row_pk").unwrap_or(Value::Object(Map::new())),
        row_pk_text: r.try_get("row_pk_text").unwrap_or_default(),
        source_kind: r.try_get("source_kind").unwrap_or_else(|_| "unknown".into()),
        changed_cols: r.try_get("changed_cols").unwrap_or_default(),
        before_vals: r.try_get::<Option<Value>, _>("before_vals").ok().flatten(),
        after_vals: r.try_get::<Option<Value>, _>("after_vals").ok().flatten(),
        db_user: r.try_get("db_user").unwrap_or_default(),
        role_name: r.try_get("role_name").unwrap_or_default(),
        app_name: r.try_get("app_name").unwrap_or_default(),
        app_user_id: r.try_get::<Option<String>, _>("app_user_id").ok().flatten(),
        tx_id: r.try_get("tx_id").unwrap_or_default(),
    }
}

struct TableMeta {
    exists: bool,
    columns: Vec<ColumnMeta>,
    pk_cols: Vec<String>,
    tracker_attached: bool,
    estimated_rows: i64,
    rel_kind: String,
}

async fn has_tracker_schema(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>) -> bool {
    sqlx::query_scalar::<_, bool>("SELECT to_regclass('jd_inspector.change_events') IS NOT NULL")
        .fetch_one(&mut **tx)
        .await
        .unwrap_or(false)
}

async fn get_table_metadata(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    schema_name: &str,
    table_name: &str,
) -> Result<TableMeta, String> {
    let rel_row = sqlx::query(
        "SELECT c.oid::bigint AS oid_num, c.relkind::text AS relkind, \
         GREATEST(c.reltuples::bigint, 0)::bigint AS est_rows \
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace \
         WHERE n.nspname = $1 AND c.relname = $2 AND c.relkind IN ('r', 'p', 'v', 'm')",
    )
    .bind(schema_name)
    .bind(table_name)
    .fetch_optional(&mut **tx)
    .await
    .map_err(|e| e.to_string())?;

    let Some(rel) = rel_row else {
        return Ok(TableMeta {
            exists: false,
            columns: vec![],
            pk_cols: vec![],
            tracker_attached: false,
            estimated_rows: 0,
            rel_kind: String::new(),
        });
    };

    let oid_num: i64 = rel.try_get("oid_num").unwrap_or(0);
    let rel_kind: String = rel.try_get("relkind").unwrap_or_default();
    let est_rows: i64 = rel.try_get("est_rows").unwrap_or(0);

    let col_rows = sqlx::query(
        "SELECT a.attname AS column_name, \
         format_type(a.atttypid, a.atttypmod) AS data_type, \
         t.typname AS udt_name, \
         NOT a.attnotnull AS is_nullable \
         FROM pg_attribute a JOIN pg_type t ON t.oid = a.atttypid \
         WHERE a.attrelid = $1::bigint::oid AND a.attnum > 0 AND NOT a.attisdropped \
         AND has_column_privilege(a.attrelid, a.attnum, 'SELECT') \
         ORDER BY a.attnum",
    )
    .bind(oid_num)
    .fetch_all(&mut **tx)
    .await
    .map_err(|e| e.to_string())?;

    if col_rows.is_empty() {
        return Ok(TableMeta {
            exists: false,
            columns: vec![],
            pk_cols: vec![],
            tracker_attached: false,
            estimated_rows: 0,
            rel_kind,
        });
    }

    let pk_cols: Vec<String> = sqlx::query_scalar(
        "SELECT a.attname::text FROM pg_index i \
         CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord) \
         JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum \
         WHERE i.indrelid = $1::bigint::oid AND i.indisprimary ORDER BY k.ord",
    )
    .bind(oid_num)
    .fetch_all(&mut **tx)
    .await
    .map_err(|e| e.to_string())?;

    let pk_set: HashSet<&str> = pk_cols.iter().map(String::as_str).collect();
    let tracker_attached: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM pg_trigger t \
         WHERE t.tgrelid = $1::bigint::oid AND t.tgname = 'trg_jd_inspector_track' AND NOT t.tgisinternal)",
    )
    .bind(oid_num)
    .fetch_one(&mut **tx)
    .await
    .unwrap_or(false);

    let columns = col_rows
        .into_iter()
        .map(|r| {
            let name: String = r.try_get("column_name").unwrap_or_default();
            let pk = pk_set.contains(name.as_str());
            let sensitive = is_sensitive(&name);
            ColumnMeta {
                name,
                data_type: r.try_get("data_type").unwrap_or_default(),
                udt_name: r.try_get("udt_name").unwrap_or_default(),
                nullable: r.try_get("is_nullable").unwrap_or(true),
                is_pk: pk,
                is_sensitive: sensitive,
            }
        })
        .collect();

    Ok(TableMeta {
        exists: true,
        columns,
        pk_cols,
        tracker_attached,
        estimated_rows: est_rows,
        rel_kind,
    })
}

pub async fn list_schemas_and_tables(
    state: &AppState,
    env_id: &str,
    window_minutes: i32,
) -> Result<TablesListResponse, String> {
    let win = window_minutes.clamp(1, 525_600);
    let pool = state.get_pool(env_id).await?;
    let mut tx = browse_transaction(&pool).await?;
    let tracker_installed = has_tracker_schema(&mut tx).await;

    let rows = sqlx::query(
        "SELECT n.nspname AS schema_name, c.relname AS table_name, c.relkind::text AS relkind, \
         GREATEST(c.reltuples::bigint, 0)::bigint AS est_rows, \
         (SELECT array_agg(a.attname::text ORDER BY k.ord) \
          FROM pg_index i CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord) \
          JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum \
          WHERE i.indrelid = c.oid AND i.indisprimary) AS pk_cols, \
         EXISTS (SELECT 1 FROM pg_trigger tg WHERE tg.tgrelid = c.oid \
           AND tg.tgname = 'trg_jd_inspector_track' AND NOT tg.tgisinternal) AS tracker_attached \
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace \
         WHERE c.relkind IN ('r', 'p', 'v', 'm') AND NOT c.relispartition \
           AND n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast', 'jd_inspector', 'pglens') \
           AND n.nspname NOT LIKE 'pg_temp%' AND n.nspname NOT LIKE 'pg_toast%' \
         ORDER BY n.nspname, c.relname",
    )
    .fetch_all(&mut *tx)
    .await
    .map_err(|e| e.to_string())?;

    let mut ev_map: HashMap<String, (i64, i64, i64, i64, i64, i64)> = HashMap::new();
    if tracker_installed {
        let agg = sqlx::query(
            "SELECT schema_name, table_name, \
             count(*)::bigint AS total, \
             count(*) FILTER (WHERE op = 'INSERT')::bigint AS inserts, \
             count(*) FILTER (WHERE op = 'UPDATE' AND source_kind = 'manual_edit')::bigint AS manual_updates, \
             count(*) FILTER (WHERE source_kind = 'mysql_sync' AND op <> 'DELETE')::bigint AS mysql_sync, \
             count(*) FILTER (WHERE op = 'UPDATE' AND source_kind = 'app_write')::bigint AS app_writes, \
             count(*) FILTER (WHERE op = 'DELETE')::bigint AS deletes \
             FROM jd_inspector.change_events \
             WHERE occurred_at >= now() - make_interval(mins => $1) \
             GROUP BY 1, 2",
        )
        .bind(win)
        .fetch_all(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
        for r in agg {
            let s: String = r.try_get("schema_name").unwrap_or_default();
            let t: String = r.try_get("table_name").unwrap_or_default();
            ev_map.insert(
                format!("{s}.{t}"),
                (
                    r.try_get("inserts").unwrap_or(0),
                    r.try_get("manual_updates").unwrap_or(0),
                    r.try_get("mysql_sync").unwrap_or(0),
                    r.try_get("app_writes").unwrap_or(0),
                    r.try_get("deletes").unwrap_or(0),
                    r.try_get("total").unwrap_or(0),
                ),
            );
        }
    }

    let tables = rows
        .into_iter()
        .map(|r| {
            let schema_name: String = r.try_get("schema_name").unwrap_or_default();
            let table_name: String = r.try_get("table_name").unwrap_or_default();
            let full_name = format!("{schema_name}.{table_name}");
            let (ins, man, syn, app, del, tot) = ev_map.get(&full_name).copied().unwrap_or_default();
            let is_internal = schema_name == "audit"
                || (schema_name == "public"
                    && INTERNAL_MIGRATION_TABLES.contains(&table_name.as_str()));
            TableSummary {
                schema_name,
                table_name,
                full_name,
                estimated_rows: r.try_get("est_rows").unwrap_or(0),
                pk_cols: r.try_get::<Option<Vec<String>>, _>("pk_cols").ok().flatten().unwrap_or_default(),
                tracker_attached: r.try_get("tracker_attached").unwrap_or(false),
                rel_kind: r.try_get("relkind").ok(),
                is_internal: Some(is_internal),
                recent_inserts: ins,
                recent_manual_updates: man,
                recent_mysql_sync: syn,
                recent_app_writes: app,
                recent_deletes: del,
                total_recent_events: tot,
            }
        })
        .collect();

    tx.commit().await.map_err(|e| e.to_string())?;
    Ok(TablesListResponse {
        tracker_installed,
        tables,
    })
}

pub async fn get_table_rows(
    state: &AppState,
    params: TableRowsQuery,
) -> Result<TableRowsResponse, String> {
    let page = params.page.unwrap_or(1).clamp(1, 1_000_000);
    let page_size = params.page_size.unwrap_or(50).clamp(10, 200);
    let window_minutes = params.window_minutes.unwrap_or(60).clamp(1, 525_600);
    let tab = params.tab.unwrap_or_else(|| "all".into());
    let ignore_ts = params.ignore_ts.unwrap_or(false);
    let search_trimmed = params
        .search
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);

    let pool = state.get_pool(&params.env).await?;
    let mut tx = browse_transaction(&pool).await?;
    let meta = get_table_metadata(&mut tx, &params.schema, &params.table).await?;
    if !meta.exists {
        return Err(format!("Table {}.{} does not exist", params.schema, params.table));
    }

    let tracker_installed = has_tracker_schema(&mut tx).await;
    let id_map_exists: bool =
        sqlx::query_scalar("SELECT to_regclass('migration.id_map') IS NOT NULL")
            .fetch_one(&mut *tx)
            .await
            .unwrap_or(false);

    let col_map: HashMap<&str, &ColumnMeta> =
        meta.columns.iter().map(|c| (c.name.as_str(), c)).collect();
    let has_created_at = col_map
        .get("created_at")
        .is_some_and(|c| is_timestamp_col(&c.data_type));
    let has_updated_at = col_map
        .get("updated_at")
        .is_some_and(|c| is_timestamp_col(&c.data_type));
    let has_single_bigint_id = meta.pk_cols.len() == 1
        && meta.pk_cols[0] == "id"
        && col_map.get("id").is_some_and(|c| is_integer_col(&c.data_type));

    let full_table = format!("{}.{}", qi(&params.schema), qi(&params.table));
    let use_estimate = meta.estimated_rows > 50_000;
    let mut counts = TabCounts {
        all: meta.estimated_rows,
        new_rows: 0,
        manual_updates: 0,
        mysql_sync: 0,
        app_writes: 0,
        deleted: 0,
    };

    if !use_estimate {
        let sql = format!("SELECT count(*)::bigint FROM {full_table}");
        counts.all = sqlx::query_scalar(&sql)
            .fetch_one(&mut *tx)
            .await
            .unwrap_or(0);
    }

    if tracker_installed {
        let c_row = sqlx::query(
            "WITH recent AS ( \
               SELECT row_pk_text, op, source_kind FROM jd_inspector.change_events \
               WHERE schema_name = $1 AND table_name = $2 \
                 AND occurred_at >= now() - make_interval(mins => $3) \
             ) \
             SELECT \
               count(DISTINCT row_pk_text) FILTER (WHERE op = 'INSERT')::bigint AS new_rows, \
               count(DISTINCT row_pk_text) FILTER (WHERE op = 'UPDATE' AND source_kind = 'manual_edit')::bigint AS manual_updates, \
               count(DISTINCT row_pk_text) FILTER (WHERE source_kind = 'mysql_sync' AND op <> 'DELETE')::bigint AS mysql_sync, \
               count(DISTINCT row_pk_text) FILTER (WHERE op = 'UPDATE' AND source_kind = 'app_write')::bigint AS app_writes, \
               count(*) FILTER (WHERE op = 'DELETE')::bigint AS deleted \
             FROM recent",
        )
        .bind(&params.schema)
        .bind(&params.table)
        .bind(window_minutes)
        .fetch_one(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
        counts.new_rows = c_row.try_get("new_rows").unwrap_or(0);
        counts.manual_updates = c_row.try_get("manual_updates").unwrap_or(0);
        counts.mysql_sync = c_row.try_get("mysql_sync").unwrap_or(0);
        counts.app_writes = c_row.try_get("app_writes").unwrap_or(0);
        counts.deleted = c_row.try_get("deleted").unwrap_or(0);
    }

    if tab == "deleted" {
        if !tracker_installed {
            tx.commit().await.map_err(|e| e.to_string())?;
            return Ok(TableRowsResponse {
                schema_name: params.schema,
                table_name: params.table,
                pk_cols: meta.pk_cols,
                columns: meta.columns,
                tracker_installed,
                tracker_attached: meta.tracker_attached,
                rel_kind: Some(meta.rel_kind),
                window_minutes,
                tab,
                page,
                page_size,
                total_rows: 0,
                is_estimated_count: None,
                counts,
                rows: vec![],
                deleted_events: Some(vec![]),
            });
        }

        let offset = (page - 1) as i64 * page_size as i64;
        let like_pattern = search_trimmed.as_ref().map(|s| format!("%{s}%"));
        let total_deleted: i64 = if let Some(ref pat) = like_pattern {
            sqlx::query_scalar(
                "SELECT count(*)::bigint FROM jd_inspector.change_events \
                 WHERE schema_name = $1 AND table_name = $2 AND op = 'DELETE' \
                   AND occurred_at >= now() - make_interval(mins => $3) \
                   AND (COALESCE(before_vals::text, '') ILIKE $4 OR row_pk_text ILIKE $4)",
            )
            .bind(&params.schema)
            .bind(&params.table)
            .bind(window_minutes)
            .bind(pat)
            .fetch_one(&mut *tx)
            .await
            .unwrap_or(0)
        } else {
            counts.deleted
        };

        let del_rows = if let Some(ref pat) = like_pattern {
            sqlx::query(
                "SELECT id::bigint AS id, occurred_at, schema_name, table_name, op, row_pk, row_pk_text, \
                 source_kind, changed_cols, before_vals, after_vals, db_user, role_name, \
                 app_name, app_user_id, tx_id::text AS tx_id \
                 FROM jd_inspector.change_events \
                 WHERE schema_name = $1 AND table_name = $2 AND op = 'DELETE' \
                   AND occurred_at >= now() - make_interval(mins => $3) \
                   AND (COALESCE(before_vals::text, '') ILIKE $4 OR row_pk_text ILIKE $4) \
                 ORDER BY occurred_at DESC, id DESC LIMIT $5 OFFSET $6",
            )
            .bind(&params.schema)
            .bind(&params.table)
            .bind(window_minutes)
            .bind(pat)
            .bind(page_size as i64)
            .bind(offset)
            .fetch_all(&mut *tx)
            .await
            .map_err(|e| e.to_string())?
        } else {
            sqlx::query(
                "SELECT id::bigint AS id, occurred_at, schema_name, table_name, op, row_pk, row_pk_text, \
                 source_kind, changed_cols, before_vals, after_vals, db_user, role_name, \
                 app_name, app_user_id, tx_id::text AS tx_id \
                 FROM jd_inspector.change_events \
                 WHERE schema_name = $1 AND table_name = $2 AND op = 'DELETE' \
                   AND occurred_at >= now() - make_interval(mins => $3) \
                 ORDER BY occurred_at DESC, id DESC LIMIT $4 OFFSET $5",
            )
            .bind(&params.schema)
            .bind(&params.table)
            .bind(window_minutes)
            .bind(page_size as i64)
            .bind(offset)
            .fetch_all(&mut *tx)
            .await
            .map_err(|e| e.to_string())?
        };

        let deleted_events: Vec<ChangeEventRecord> = del_rows.iter().map(parse_event_row).collect();
        let rows = deleted_events
            .iter()
            .map(|ev| AnnotatedRow {
                pk_text: ev.row_pk_text.clone(),
                pk_obj: ev.row_pk.as_object().cloned().unwrap_or_default(),
                values: ev
                    .before_vals
                    .as_ref()
                    .and_then(Value::as_object)
                    .cloned()
                    .unwrap_or_default(),
                row_highlight: "deleted".into(),
                row_source_kind: Some(ev.source_kind.clone()),
                row_changed_at: Some(ev.occurred_at.clone()),
                changed_cell_count: ev.changed_cols.len(),
                changed_cells: Map::new(),
                mysql_origin: None,
            })
            .collect();

        tx.commit().await.map_err(|e| e.to_string())?;
        return Ok(TableRowsResponse {
            schema_name: params.schema,
            table_name: params.table,
            pk_cols: meta.pk_cols,
            columns: meta.columns,
            tracker_installed,
            tracker_attached: meta.tracker_attached,
            rel_kind: Some(meta.rel_kind),
            window_minutes,
            tab,
            page,
            page_size,
            total_rows: total_deleted,
            is_estimated_count: None,
            counts,
            rows,
            deleted_events: Some(deleted_events),
        });
    }

    // Dynamic WHERE + bind parameters (tracked explicitly to keep values strictly parameterized)
    enum BindArg {
        Text(String),
        Int(i32),
        BigInt(i64),
        TextArray(Vec<String>),
    }
    let mut binds: Vec<BindArg> = Vec::new();
    let mut where_clauses: Vec<String> = Vec::new();

    if let Some(ref term) = search_trimmed {
        binds.push(BindArg::Text(format!("%{term}%")));
        let p = binds.len();
        let cols: Vec<String> = meta
            .columns
            .iter()
            .filter(|c| !c.is_sensitive)
            .map(|c| format!("COALESCE(t.{}::text, '') ILIKE ${p}", qi(&c.name)))
            .collect();
        if !cols.is_empty() {
            where_clauses.push(format!("({})", cols.join(" OR ")));
        }
    }

    let pk_json_expr = if !meta.pk_cols.is_empty() {
        meta.pk_cols
            .iter()
            .map(|c| {
                let esc = c.replace('\'', "''");
                format!("'{esc}=' || COALESCE((to_jsonb(t) ->> '{esc}'), 'NULL')")
            })
            .collect::<Vec<_>>()
            .join(" || '|' || ")
    } else if tracker_installed {
        "md5(jd_inspector.redact_row(to_jsonb(t))::text)".to_string()
    } else {
        "md5(to_jsonb(t)::text)".to_string()
    };

    if tab != "all" && tracker_installed {
        let tab_cond = match tab.as_str() {
            "new_row" => "ce.op = 'INSERT'",
            "manual_edit" => "ce.op = 'UPDATE' AND ce.source_kind = 'manual_edit'",
            "mysql_sync" => "ce.source_kind = 'mysql_sync' AND ce.op <> 'DELETE'",
            "app_write" => "ce.op = 'UPDATE' AND ce.source_kind = 'app_write'",
            _ => "",
        };
        if !tab_cond.is_empty() {
            binds.push(BindArg::Text(params.schema.clone()));
            let s_idx = binds.len();
            binds.push(BindArg::Text(params.table.clone()));
            let t_idx = binds.len();
            binds.push(BindArg::Int(window_minutes));
            let w_idx = binds.len();
            where_clauses.push(format!(
                "EXISTS (SELECT 1 FROM jd_inspector.change_events ce \
                 WHERE ce.schema_name = ${s_idx} AND ce.table_name = ${t_idx} \
                   AND ce.occurred_at >= now() - make_interval(mins => ${w_idx}) \
                   AND ce.row_pk_text = ({pk_json_expr}) AND {tab_cond})"
            ));
        }
    } else if tab == "new_row" && has_created_at && !tracker_installed {
        binds.push(BindArg::Int(window_minutes));
        where_clauses.push(format!(
            "t.created_at >= now() - make_interval(mins => ${})",
            binds.len()
        ));
    }

    let where_sql = if where_clauses.is_empty() {
        String::new()
    } else {
        format!("WHERE {}", where_clauses.join(" AND "))
    };

    fn apply_binds<'q>(
        mut q: sqlx::query::Query<'q, sqlx::Postgres, sqlx::postgres::PgArguments>,
        args: &'q [BindArg],
    ) -> sqlx::query::Query<'q, sqlx::Postgres, sqlx::postgres::PgArguments> {
        for a in args {
            q = match a {
                BindArg::Text(s) => q.bind(s.as_str()),
                BindArg::Int(i) => q.bind(*i),
                BindArg::BigInt(i) => q.bind(*i),
                BindArg::TextArray(v) => q.bind(v.as_slice()),
            };
        }
        q
    }

    let mut total_rows = counts.all;
    let mut is_estimated_count = use_estimate && where_clauses.is_empty();
    if !where_clauses.is_empty() {
        let count_sql = format!("SELECT count(*)::bigint FROM {full_table} t {where_sql}");
        let q = apply_binds(sqlx::query(&count_sql), &binds);
        let row = q.fetch_one(&mut *tx).await.map_err(|e| e.to_string())?;
        total_rows = row.try_get::<i64, _>(0).unwrap_or(0);
        is_estimated_count = false;
    }

    let mut order_parts: Vec<String> = Vec::new();
    if let Some(ref sc) = params.sort_col.as_deref().filter(|s| col_map.contains_key(s)) {
        let dir = if params.sort_dir.as_deref() == Some("asc") {
            "ASC"
        } else {
            "DESC"
        };
        let needs_cast = col_map
            .get(sc)
            .is_some_and(|m| is_non_orderable(&m.udt_name) || is_non_orderable(&m.data_type));
        if needs_cast {
            order_parts.push(format!("t.{}::text {dir} NULLS LAST", qi(sc)));
        } else {
            order_parts.push(format!("t.{} {dir} NULLS LAST", qi(sc)));
        }
    } else {
        if tracker_installed && tab == "all" {
            let recent_pks: Vec<String> = sqlx::query_scalar(
                "SELECT row_pk_text FROM jd_inspector.change_events \
                 WHERE schema_name = $1 AND table_name = $2 \
                   AND occurred_at >= now() - make_interval(mins => $3) AND op <> 'DELETE' \
                 GROUP BY row_pk_text ORDER BY max(occurred_at) DESC LIMIT 500",
            )
            .bind(&params.schema)
            .bind(&params.table)
            .bind(window_minutes)
            .fetch_all(&mut *tx)
            .await
            .unwrap_or_default();
            if !recent_pks.is_empty() {
                binds.push(BindArg::TextArray(recent_pks));
                order_parts.push(format!(
                    "(({pk_json_expr}) = ANY(${}::text[])) DESC",
                    binds.len()
                ));
            }
        }
        if has_updated_at {
            if let Some(pk0) = meta.pk_cols.first() {
                order_parts.push(format!("t.\"updated_at\" DESC NULLS LAST, t.{} DESC", qi(pk0)));
            } else {
                order_parts.push("t.\"updated_at\" DESC NULLS LAST".into());
            }
        } else if has_created_at {
            if let Some(pk0) = meta.pk_cols.first() {
                order_parts.push(format!("t.\"created_at\" DESC NULLS LAST, t.{} DESC", qi(pk0)));
            } else {
                order_parts.push("t.\"created_at\" DESC NULLS LAST".into());
            }
        } else if !meta.pk_cols.is_empty() {
            order_parts.push(
                meta.pk_cols
                    .iter()
                    .map(|c| format!("t.{} DESC", qi(c)))
                    .collect::<Vec<_>>()
                    .join(", "),
            );
        }
    }
    let order_sql = if order_parts.is_empty() {
        String::new()
    } else {
        format!("ORDER BY {}", order_parts.join(", "))
    };

    let offset = (page - 1) as i64 * page_size as i64;
    binds.push(BindArg::BigInt(page_size as i64));
    let lim_idx = binds.len();
    binds.push(BindArg::BigInt(offset));
    let off_idx = binds.len();

    let rows_sql = format!(
        "SELECT to_jsonb(t) AS __row_json, ({pk_json_expr}) AS __jd_pk_text \
         FROM {full_table} t {where_sql} {order_sql} LIMIT ${lim_idx} OFFSET ${off_idx}"
    );
    let raw_rows = apply_binds(sqlx::query(&rows_sql), &binds)
        .fetch_all(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;

    let mut raw_maps: Vec<Map<String, Value>> = Vec::with_capacity(raw_rows.len());
    let mut pk_texts: Vec<String> = Vec::with_capacity(raw_rows.len());
    for r in &raw_rows {
        let json_val: Value = r.try_get("__row_json").unwrap_or(Value::Object(Map::new()));
        let map = json_val.as_object().cloned().unwrap_or_default();
        let exact_pk: String = r.try_get::<Option<String>, _>("__jd_pk_text").ok().flatten().unwrap_or_else(|| {
            if meta.pk_cols.is_empty() {
                String::new()
            } else {
                meta.pk_cols
                    .iter()
                    .map(|c| format!("{c}={}", value_to_pk_part(map.get(c))))
                    .collect::<Vec<_>>()
                    .join("|")
            }
        });
        raw_maps.push(map);
        pk_texts.push(exact_pk);
    }

    let mut events_by_pk: HashMap<String, Vec<ChangeEventRecord>> = HashMap::new();
    let non_empty_pks: Vec<String> = pk_texts.iter().filter(|s| !s.is_empty()).cloned().collect();
    if tracker_installed && !non_empty_pks.is_empty() {
        let ev_rows = sqlx::query(
            "SELECT id::bigint AS id, occurred_at, schema_name, table_name, op, row_pk, row_pk_text, \
             source_kind, changed_cols, before_vals, after_vals, db_user, role_name, \
             app_name, app_user_id, tx_id::text AS tx_id \
             FROM jd_inspector.change_events \
             WHERE schema_name = $1 AND table_name = $2 \
               AND occurred_at >= now() - make_interval(mins => $3) \
               AND row_pk_text = ANY($4::text[]) AND op <> 'DELETE' \
             ORDER BY occurred_at ASC, id ASC",
        )
        .bind(&params.schema)
        .bind(&params.table)
        .bind(window_minutes)
        .bind(&non_empty_pks)
        .fetch_all(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
        for r in &ev_rows {
            let ev = parse_event_row(r);
            events_by_pk.entry(ev.row_pk_text.clone()).or_default().push(ev);
        }
    }

    let mut mysql_origin_map: HashMap<String, MysqlOrigin> = HashMap::new();
    if id_map_exists && has_single_bigint_id && !raw_maps.is_empty() {
        let numeric_ids: Vec<i64> = raw_maps
            .iter()
            .filter_map(|m| value_to_pk_part(m.get("id")).parse::<i64>().ok())
            .collect();
        if !numeric_ids.is_empty() {
            let variants = vec![
                format!("{}.{}", params.schema, params.table),
                params.table.clone(),
            ];
            if let Ok(m_rows) = sqlx::query(
                "SELECT target_id::text AS target_id, legacy_table, legacy_id::text AS legacy_id, created_at \
                 FROM migration.id_map WHERE target_table = ANY($1::text[]) AND target_id = ANY($2::bigint[])",
            )
            .bind(&variants)
            .bind(&numeric_ids)
            .fetch_all(&mut *tx)
            .await
            {
                for mr in m_rows {
                    let tid: String = mr.try_get("target_id").unwrap_or_default();
                    let imp = mr
                        .try_get::<Option<DateTime<Utc>>, _>("created_at")
                        .ok()
                        .flatten()
                        .map(|d| d.to_rfc3339());
                    mysql_origin_map.insert(
                        tid,
                        MysqlOrigin {
                            legacy_table: mr.try_get("legacy_table").unwrap_or_default(),
                            legacy_id: mr.try_get("legacy_id").unwrap_or_default(),
                            imported_at: imp,
                        },
                    );
                }
            }
        }
    }

    let cutoff = Utc::now() - chrono::Duration::minutes(window_minutes as i64);
    let mut rows: Vec<AnnotatedRow> = Vec::with_capacity(raw_maps.len());

    for (raw, pk_text) in raw_maps.into_iter().zip(pk_texts) {
        let mut safe_values = Map::new();
        for col in &meta.columns {
            let val = raw.get(&col.name).cloned().unwrap_or(Value::Null);
            safe_values.insert(col.name.clone(), redact_json_value(col, val));
        }
        let pk_obj = build_row_pk_obj(&meta.pk_cols, &raw);
        let evs = events_by_pk.get(&pk_text);

        let mut changed_cells = Map::new();
        let mut has_insert = false;
        let mut insert_source: Option<String> = None;
        let mut latest_at: Option<String> = None;
        let mut latest_source: Option<String> = None;

        if let Some(list) = evs {
            for ev in list {
                latest_at = Some(ev.occurred_at.clone());
                latest_source = Some(ev.source_kind.clone());
                if ev.op == "INSERT" {
                    has_insert = true;
                    insert_source = Some(ev.source_kind.clone());
                    continue;
                }
                for col in &ev.changed_cols {
                    if ignore_ts && (col == "updated_at" || col == "last_seen_at") {
                        continue;
                    }
                    let before_val = ev
                        .before_vals
                        .as_ref()
                        .and_then(|v| v.get(col))
                        .cloned()
                        .unwrap_or(Value::Null);
                    let after_val = ev
                        .after_vals
                        .as_ref()
                        .and_then(|v| v.get(col))
                        .cloned()
                        .unwrap_or(Value::Null);
                    let info = CellChangeInfo {
                        col: col.clone(),
                        source_kind: ev.source_kind.clone(),
                        op: "UPDATE".into(),
                        occurred_at: ev.occurred_at.clone(),
                        before_val,
                        after_val,
                        db_user: ev.db_user.clone(),
                        app_name: ev.app_name.clone(),
                        event_id: Some(ev.id),
                    };
                    if let Ok(jv) = serde_json::to_value(info) {
                        changed_cells.insert(col.clone(), jv);
                    }
                }
            }
        } else {
            // Timestamp fallback when tracker wasn't attached at write time
            let parse_ts = |val: Option<&Value>| -> Option<DateTime<Utc>> {
                val.and_then(Value::as_str)
                    .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
                    .map(|d| d.with_timezone(&Utc))
            };
            let created_dt = if has_created_at { parse_ts(raw.get("created_at")) } else { None };
            let updated_dt = if has_updated_at { parse_ts(raw.get("updated_at")) } else { None };
            if let Some(cd) = created_dt.filter(|d| *d >= cutoff) {
                has_insert = true;
                latest_source = Some("timestamp_fallback".into());
                latest_at = Some(cd.to_rfc3339());
            } else if let Some(ud) = updated_dt.filter(|d| *d >= cutoff) {
                let iso = ud.to_rfc3339();
                latest_source = Some("timestamp_fallback".into());
                latest_at = Some(iso.clone());
                let info = CellChangeInfo {
                    col: "updated_at".into(),
                    source_kind: "timestamp_fallback".into(),
                    op: "UPDATE".into(),
                    occurred_at: iso,
                    before_val: Value::Null,
                    after_val: safe_values.get("updated_at").cloned().unwrap_or(Value::Null),
                    db_user: "unknown (pre-trigger)".into(),
                    app_name: String::new(),
                    event_id: None,
                };
                if let Ok(jv) = serde_json::to_value(info) {
                    changed_cells.insert("updated_at".into(), jv);
                }
            }
        }

        let changed_cell_count = changed_cells.len();
        let row_highlight = if has_insert {
            if insert_source.as_deref() == Some("mysql_sync") {
                "mysql_new_row".into()
            } else {
                "new_row".into()
            }
        } else if changed_cell_count > 0 {
            "modified".into()
        } else {
            "none".into()
        };

        let mysql_origin = if has_single_bigint_id {
            let id_key = value_to_pk_part(raw.get("id"));
            mysql_origin_map.get(&id_key).cloned()
        } else {
            None
        };

        rows.push(AnnotatedRow {
            pk_text,
            pk_obj,
            values: safe_values,
            row_highlight,
            row_source_kind: latest_source,
            row_changed_at: latest_at,
            changed_cell_count,
            changed_cells,
            mysql_origin,
        });
    }

    tx.commit().await.map_err(|e| e.to_string())?;
    Ok(TableRowsResponse {
        schema_name: params.schema,
        table_name: params.table,
        pk_cols: meta.pk_cols,
        columns: meta.columns,
        tracker_installed,
        tracker_attached: meta.tracker_attached,
        rel_kind: Some(meta.rel_kind),
        window_minutes,
        tab,
        page,
        page_size,
        total_rows,
        is_estimated_count: Some(is_estimated_count),
        counts,
        rows,
        deleted_events: None,
    })
}

pub async fn get_row_history(
    state: &AppState,
    env_id: &str,
    schema_name: &str,
    table_name: &str,
    row_pk_text: &str,
) -> Result<RowHistoryResponse, String> {
    let pool = state.get_pool(env_id).await?;
    let mut tx = browse_transaction(&pool).await?;
    let tracker_installed = has_tracker_schema(&mut tx).await;
    let mut events = Vec::new();
    if tracker_installed && !row_pk_text.is_empty() {
        let ev_rows = sqlx::query(
            "SELECT id::bigint AS id, occurred_at, schema_name, table_name, op, row_pk, row_pk_text, \
             source_kind, changed_cols, before_vals, after_vals, db_user, role_name, \
             app_name, app_user_id, tx_id::text AS tx_id \
             FROM jd_inspector.change_events \
             WHERE schema_name = $1 AND table_name = $2 AND row_pk_text = $3 \
             ORDER BY occurred_at DESC, id DESC LIMIT 100",
        )
        .bind(schema_name)
        .bind(table_name)
        .bind(row_pk_text)
        .fetch_all(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
        events = ev_rows.iter().map(parse_event_row).collect();
    }

    let mut audit_events: Vec<Value> = Vec::new();
    let has_audit: bool = sqlx::query_scalar("SELECT to_regclass('audit.audit_events') IS NOT NULL")
        .fetch_one(&mut *tx)
        .await
        .unwrap_or(false);
    if has_audit {
        if let Some(id_val) = row_pk_text.strip_prefix("id=").filter(|s| !s.contains('|')) {
            let entity_type = format!("{schema_name}.{table_name}");
            if let Ok(a_rows) = sqlx::query_scalar::<_, Value>(
                "SELECT jsonb_build_object( \
                   'id', id::text, 'occurred_at', occurred_at, 'actor_user_id', actor_user_id::text, \
                   'entity_type', entity_type, 'entity_id', entity_id, 'action', action, \
                   'before', before, 'after', after, 'app', app \
                 ) FROM audit.audit_events \
                 WHERE entity_type IN ($1, $2) AND entity_id = $3 \
                 ORDER BY occurred_at DESC LIMIT 30",
            )
            .bind(&entity_type)
            .bind(table_name)
            .bind(id_val)
            .fetch_all(&mut *tx)
            .await
            {
                audit_events = a_rows;
            }
        }
    }

    tx.commit().await.map_err(|e| e.to_string())?;
    Ok(RowHistoryResponse {
        events,
        audit_events,
    })
}

pub async fn get_global_timeline(
    state: &AppState,
    params: TimelineQuery,
) -> Result<TimelineResponse, String> {
    let win = params.window_minutes.unwrap_or(60).clamp(1, 525_600);
    let limit = params.limit.unwrap_or(150).clamp(20, 300) as i64;
    let pool = state.get_pool(&params.env).await?;
    let mut tx = browse_transaction(&pool).await?;
    let tracker_installed = has_tracker_schema(&mut tx).await;
    if !tracker_installed {
        tx.commit().await.map_err(|e| e.to_string())?;
        return Ok(TimelineResponse {
            tracker_installed: false,
            events: vec![],
        });
    }

    let source_opt = params
        .source
        .as_deref()
        .filter(|s| !s.is_empty() && *s != "all")
        .map(ToOwned::to_owned);
    let op_opt = params
        .op
        .as_deref()
        .filter(|s| !s.is_empty() && *s != "all")
        .map(ToOwned::to_owned);
    let schema_opt = params
        .schema
        .as_deref()
        .filter(|s| !s.is_empty() && *s != "all")
        .map(ToOwned::to_owned);
    let exclude_sessions = params.exclude_sessions.unwrap_or(false);

    let ev_rows = sqlx::query(
        "SELECT id::bigint AS id, occurred_at, schema_name, table_name, op, row_pk, row_pk_text, \
         source_kind, changed_cols, before_vals, after_vals, db_user, role_name, \
         app_name, app_user_id, tx_id::text AS tx_id \
         FROM jd_inspector.change_events \
         WHERE occurred_at >= now() - make_interval(mins => $1) \
           AND (NOT $2 OR NOT (schema_name = 'iam' AND table_name = 'sessions' AND op = 'UPDATE')) \
           AND ($3::text IS NULL OR source_kind = $3) \
           AND ($4::text IS NULL OR op = $4) \
           AND ($5::text IS NULL OR schema_name = $5) \
         ORDER BY occurred_at DESC, id DESC LIMIT $6",
    )
    .bind(win)
    .bind(exclude_sessions)
    .bind(source_opt)
    .bind(op_opt)
    .bind(schema_opt)
    .bind(limit)
    .fetch_all(&mut *tx)
    .await
    .map_err(|e| e.to_string())?;

    let events = ev_rows.iter().map(parse_event_row).collect();
    tx.commit().await.map_err(|e| e.to_string())?;
    Ok(TimelineResponse {
        tracker_installed: true,
        events,
    })
}
