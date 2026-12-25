#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod connections;
mod database;
mod introspect;
mod models;
#[cfg(test)]
mod pg_parity_test;
mod tracker;
mod updater;

use connections::{to_safe_profile, AppState};
use models::{
    AttachTableResult, ConnectionInput, InstallTrackerResult, RowHistoryResponse,
    SafeConnectionProfile, TableRowsQuery, TableRowsResponse, TablesListResponse,
    TestConnectionInput, TestConnectionResult, TimelineQuery, TimelineResponse,
    TrackerSettingsInput, TrackerStatus, TrackerStatusPayload, UpdateNotice, WindowBounds,
};
use std::sync::Arc;
use tauri::{Emitter, Manager, PhysicalPosition, PhysicalSize, RunEvent, State, WindowEvent};

type SharedState = Arc<AppState>;

#[tauri::command]
fn get_connections(state: State<'_, SharedState>) -> Result<Vec<SafeConnectionProfile>, String> {
    Ok(state.load_profiles()?.iter().map(to_safe_profile).collect())
}

#[tauri::command]
async fn save_connection(
    state: State<'_, SharedState>,
    input: ConnectionInput,
) -> Result<SafeConnectionProfile, String> {
    state.upsert_profile(input).await
}

#[tauri::command]
async fn test_connection(
    state: State<'_, SharedState>,
    input: TestConnectionInput,
) -> Result<TestConnectionResult, String> {
    Ok(state.test_connection(input).await)
}

#[tauri::command]
async fn list_tables(
    state: State<'_, SharedState>,
    env: String,
    window_minutes: i32,
) -> Result<TablesListResponse, String> {
    introspect::list_schemas_and_tables(&state, &env, window_minutes).await
}

#[tauri::command]
async fn get_table_rows(
    state: State<'_, SharedState>,
    params: TableRowsQuery,
) -> Result<TableRowsResponse, String> {
    introspect::get_table_rows(&state, params).await
}

#[tauri::command]
async fn get_row_history(
    state: State<'_, SharedState>,
    env: String,
    schema: String,
    table: String,
    pk: String,
) -> Result<RowHistoryResponse, String> {
    introspect::get_row_history(&state, &env, &schema, &table, &pk).await
}

#[tauri::command]
async fn get_timeline(
    state: State<'_, SharedState>,
    params: TimelineQuery,
) -> Result<TimelineResponse, String> {
    introspect::get_global_timeline(&state, params).await
}

#[tauri::command]
async fn get_tracker_status(
    state: State<'_, SharedState>,
    env: String,
) -> Result<TrackerStatusPayload, String> {
    let status = tracker::get_tracker_status(&state, &env).await?;
    Ok(TrackerStatusPayload {
        status,
        install_sql: tracker::INSTALL_SQL.to_string(),
        uninstall_sql: tracker::UNINSTALL_SQL.to_string(),
    })
}

#[tauri::command]
async fn attach_table(
    state: State<'_, SharedState>,
    env_id: String,
    schema: String,
    table: String,
) -> Result<AttachTableResult, String> {
    tracker::attach_single_table(&state, &env_id, &schema, &table).await
}

#[tauri::command]
async fn install_tracker(
    state: State<'_, SharedState>,
    env_id: String,
    confirm: bool,
) -> Result<InstallTrackerResult, String> {
    tracker::install_tracker(&state, &env_id, confirm).await
}

#[tauri::command]
async fn uninstall_tracker(
    state: State<'_, SharedState>,
    env_id: String,
    confirm: bool,
) -> Result<TrackerStatus, String> {
    tracker::uninstall_tracker(&state, &env_id, confirm).await
}

#[tauri::command]
async fn update_tracker_settings(
    state: State<'_, SharedState>,
    input: TrackerSettingsInput,
) -> Result<TrackerStatus, String> {
    tracker::update_tracker_settings(&state, input).await
}

#[tauri::command]
fn win_minimize(window: tauri::WebviewWindow) -> Result<(), String> {
    window.minimize().map_err(|e| e.to_string())
}

#[tauri::command]
fn win_toggle_maximize(window: tauri::WebviewWindow) -> Result<bool, String> {
    if window.is_fullscreen().unwrap_or(false) {
        window.set_fullscreen(false).map_err(|e| e.to_string())?;
    } else if window.is_maximized().unwrap_or(false) {
        window.unmaximize().map_err(|e| e.to_string())?;
    } else {
        window.maximize().map_err(|e| e.to_string())?;
    }
    Ok(window.is_maximized().unwrap_or(false) || window.is_fullscreen().unwrap_or(false))
}

#[tauri::command]
fn win_close(window: tauri::WebviewWindow) -> Result<(), String> {
    window.close().map_err(|e| e.to_string())
}

#[tauri::command]
fn win_is_maximized(window: tauri::WebviewWindow) -> bool {
    window.is_maximized().unwrap_or(false) || window.is_fullscreen().unwrap_or(false)
}

#[tauri::command]
fn win_get_bounds(window: tauri::WebviewWindow) -> Result<WindowBounds, String> {
    let pos = window.outer_position().map_err(|e| e.to_string())?;
    let size = window.outer_size().map_err(|e| e.to_string())?;
    Ok(WindowBounds {
        x: pos.x,
        y: pos.y,
        width: size.width,
        height: size.height,
    })
}

#[tauri::command]
fn win_set_bounds(window: tauri::WebviewWindow, bounds: WindowBounds) -> Result<(), String> {
    if window.is_maximized().unwrap_or(false) || window.is_fullscreen().unwrap_or(false) {
        return Ok(());
    }
    let width = bounds.width.max(980);
    let height = bounds.height.max(660);
    window
        .set_position(PhysicalPosition::new(bounds.x, bounds.y))
        .map_err(|e| e.to_string())?;
    window
        .set_size(PhysicalSize::new(width, height))
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn app_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

#[tauri::command]
fn app_platform() -> &'static str {
    if cfg!(target_os = "macos") {
        "darwin"
    } else if cfg!(target_os = "linux") {
        "linux"
    } else {
        "win32"
    }
}

#[tauri::command]
async fn app_pending_update(state: State<'_, SharedState>) -> Result<Option<UpdateNotice>, String> {
    Ok(state.pending_update.read().await.clone())
}

#[tauri::command]
async fn app_check_updates(
    app: tauri::AppHandle,
    state: State<'_, SharedState>,
) -> Result<Option<UpdateNotice>, String> {
    let res = updater::check_latest_release(env!("CARGO_PKG_VERSION")).await?;
    *state.pending_update.write().await = res.clone();
    if let Some(ref notice) = res {
        let _ = app.emit("pglens:update-available", notice.clone());
    }
    Ok(res)
}

#[tauri::command]
fn app_open_update_download(url: String) -> Result<(), String> {
    updater::open_external_url(&url)
}

fn main() {
    let app = tauri::Builder::default()
        .setup(|app| {
            let app_data = app
                .path()
                .app_data_dir()
                .map_err(|e| format!("Could not resolve app data directory: {e}"))?;
            let state = Arc::new(AppState::new(app_data.join("data")));
            state.migrate_legacy_profiles_once();
            app.manage(state.clone());

            if let Some(win) = app.get_webview_window("main") {
                let win_clone = win.clone();
                win.on_window_event(move |event| {
                    if matches!(event, WindowEvent::Resized(_) | WindowEvent::Moved(_)) {
                        let maxed = win_clone.is_maximized().unwrap_or(false)
                            || win_clone.is_fullscreen().unwrap_or(false);
                        let _ = win_clone.emit("pglens:win-maximize-changed", maxed);
                    }
                });
            }

            // Quiet background update check 15 seconds after launch and every 6 hours.
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_secs(15)).await;
                loop {
                    if let Ok(Some(notice)) =
                        updater::check_latest_release(env!("CARGO_PKG_VERSION")).await
                    {
                        *state.pending_update.write().await = Some(notice.clone());
                        let _ = handle.emit("pglens:update-available", notice);
                    }
                    tokio::time::sleep(std::time::Duration::from_secs(6 * 60 * 60)).await;
                }
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_connections,
            save_connection,
            test_connection,
            list_tables,
            get_table_rows,
            get_row_history,
            get_timeline,
            get_tracker_status,
            attach_table,
            install_tracker,
            uninstall_tracker,
            update_tracker_settings,
            win_minimize,
            win_toggle_maximize,
            win_close,
            win_is_maximized,
            win_get_bounds,
            win_set_bounds,
            app_version,
            app_platform,
            app_pending_update,
            app_check_updates,
            app_open_update_download,
        ])
        .build(tauri::generate_context!())
        .expect("PgLens could not start");

    app.run(|handle, event| {
        if matches!(event, RunEvent::Exit) {
            let state = handle.state::<SharedState>().inner().clone();
            tauri::async_runtime::block_on(state.close_all_pools());
        }
    });
}
