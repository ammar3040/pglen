use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::HashMap;

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum SslMode {
    Disable,
    Require,
    #[default]
    NoVerify,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionProfile {
    pub id: String,
    pub label: String,
    pub tier: String,
    pub connection_string: String,
    #[serde(default)]
    pub ssl_mode: SslMode,
    #[serde(default = "default_true")]
    pub read_only: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SafeConnectionProfile {
    pub id: String,
    pub label: String,
    pub tier: String,
    pub configured: bool,
    pub masked_url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub host: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub port: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub database: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub user: Option<String>,
    pub ssl_mode: SslMode,
    pub read_only: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tracker_installed: Option<bool>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionInput {
    pub id: String,
    pub label: Option<String>,
    pub tier: Option<String>,
    pub connection_string: Option<String>,
    pub host: Option<String>,
    pub port: Option<u16>,
    pub database: Option<String>,
    pub user: Option<String>,
    pub password: Option<String>,
    pub ssl_mode: Option<SslMode>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TestConnectionInput {
    pub env_id: Option<String>,
    pub connection_string: Option<String>,
    pub host: Option<String>,
    pub port: Option<u16>,
    pub database: Option<String>,
    pub user: Option<String>,
    pub password: Option<String>,
    pub ssl_mode: Option<SslMode>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TestConnectionResult {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub current_database: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub current_user: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tracker_installed: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TableSummary {
    pub schema_name: String,
    pub table_name: String,
    pub full_name: String,
    pub estimated_rows: i64,
    pub pk_cols: Vec<String>,
    pub tracker_attached: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rel_kind: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_internal: Option<bool>,
    pub recent_inserts: i64,
    pub recent_manual_updates: i64,
    pub recent_mysql_sync: i64,
    pub recent_app_writes: i64,
    pub recent_deletes: i64,
    pub total_recent_events: i64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TablesListResponse {
    pub tracker_installed: bool,
    pub tables: Vec<TableSummary>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ColumnMeta {
    pub name: String,
    pub data_type: String,
    pub udt_name: String,
    pub nullable: bool,
    pub is_pk: bool,
    pub is_sensitive: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CellChangeInfo {
    pub col: String,
    pub source_kind: String,
    pub op: String,
    pub occurred_at: String,
    pub before_val: Value,
    pub after_val: Value,
    pub db_user: String,
    pub app_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub event_id: Option<i64>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MysqlOrigin {
    pub legacy_table: String,
    pub legacy_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub imported_at: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnnotatedRow {
    pub pk_text: String,
    pub pk_obj: Map<String, Value>,
    pub values: Map<String, Value>,
    pub row_highlight: String,
    pub row_source_kind: Option<String>,
    pub row_changed_at: Option<String>,
    pub changed_cell_count: usize,
    pub changed_cells: Map<String, Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mysql_origin: Option<MysqlOrigin>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangeEventRecord {
    pub id: i64,
    pub occurred_at: String,
    pub schema_name: String,
    pub table_name: String,
    pub op: String,
    pub row_pk: Value,
    pub row_pk_text: String,
    pub source_kind: String,
    pub changed_cols: Vec<String>,
    pub before_vals: Option<Value>,
    pub after_vals: Option<Value>,
    pub db_user: String,
    pub role_name: String,
    pub app_name: String,
    pub app_user_id: Option<String>,
    pub tx_id: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TabCounts {
    pub all: i64,
    pub new_rows: i64,
    pub manual_updates: i64,
    pub mysql_sync: i64,
    pub app_writes: i64,
    pub deleted: i64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TableRowsResponse {
    pub schema_name: String,
    pub table_name: String,
    pub pk_cols: Vec<String>,
    pub columns: Vec<ColumnMeta>,
    pub tracker_installed: bool,
    pub tracker_attached: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rel_kind: Option<String>,
    pub window_minutes: i32,
    pub tab: String,
    pub page: i32,
    pub page_size: i32,
    pub total_rows: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_estimated_count: Option<bool>,
    pub counts: TabCounts,
    pub rows: Vec<AnnotatedRow>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deleted_events: Option<Vec<ChangeEventRecord>>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TableRowsQuery {
    pub env: String,
    pub schema: String,
    pub table: String,
    pub window_minutes: Option<i32>,
    pub tab: Option<String>,
    pub page: Option<i32>,
    pub page_size: Option<i32>,
    pub search: Option<String>,
    pub sort_col: Option<String>,
    pub sort_dir: Option<String>,
    pub ignore_ts: Option<bool>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RowHistoryResponse {
    pub events: Vec<ChangeEventRecord>,
    pub audit_events: Vec<Value>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineQuery {
    pub env: String,
    pub window_minutes: Option<i32>,
    pub source: Option<String>,
    pub op: Option<String>,
    pub schema: Option<String>,
    pub exclude_sessions: Option<bool>,
    pub limit: Option<i32>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineResponse {
    pub tracker_installed: bool,
    pub events: Vec<ChangeEventRecord>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackerSettings {
    pub mysql_sync_roles: Vec<String>,
    pub mysql_sync_app_regex: String,
    pub manual_app_regex: String,
    pub app_roles: Vec<String>,
    pub app_name_regex: String,
    pub retention_days: i32,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackerStatus {
    pub installed: bool,
    pub attached_tables: i64,
    pub total_domain_tables: i64,
    pub total_events: i64,
    pub latest_event_at: Option<String>,
    pub settings: Option<TrackerSettings>,
    pub by_source: HashMap<String, i64>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackerStatusPayload {
    pub status: TrackerStatus,
    pub install_sql: String,
    pub uninstall_sql: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachTableResult {
    pub pk_spec: String,
    pub status: TrackerStatus,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallTrackerResult {
    pub attached_count: i64,
    pub skipped_count: i64,
    pub status: TrackerStatus,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackerSettingsInput {
    pub env_id: String,
    pub mysql_sync_roles: Option<Vec<String>>,
    pub mysql_sync_app_regex: Option<String>,
    pub manual_app_regex: Option<String>,
    pub app_roles: Option<Vec<String>>,
    pub app_name_regex: Option<String>,
    pub retention_days: Option<i32>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateNotice {
    pub version: String,
    pub platform: String,
    pub download_url: String,
    pub file_name: Option<String>,
    pub release_notes: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowBounds {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}
