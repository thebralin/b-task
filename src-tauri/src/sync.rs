//! Связка lansync с BTasks: какие таблицы синхронизировать и команды для окна.

use serde_json::json;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::OnceCell;

use crate::lansync::{Config, Event, LanSync, PairingStatus, PeerStatus, Status, TableSpec};

#[derive(Default)]
pub struct SyncState(OnceCell<LanSync>);

/// Что синхронизируется. Настройки (тема, доступ для ИИ) у каждого устройства свои.
fn tables() -> Vec<TableSpec> {
    vec![
        TableSpec::new("areas").quiet(&["sort"]),
        TableSpec::new("projects").quiet(&["sort"]),
        TableSpec::new("tags"),
        TableSpec::new("tasks").quiet(&["remindedAt", "sort"]),
        // Каждое устройство само сдвигает расписание напоминания после срабатывания — это не расхождение.
        TableSpec::new("reminders").quiet(&["nextAt", "lastAt", "snoozeAt"]),
        TableSpec::new("ideas").quiet(&["sort"]),
        TableSpec::new("sessions"),
        TableSpec::new("daylogs"),
    ]
}

fn ls<'a>(s: &'a State<'_, SyncState>) -> Result<&'a LanSync, String> {
    s.0.get().ok_or_else(|| "синхронизация ещё не запущена".to_string())
}

/// Окно вызывает после того, как создало таблицы: модулю нужна готовая схема.
#[tauri::command]
pub async fn lansync_init(app: AppHandle, state: State<'_, SyncState>) -> Result<(), String> {
    state
        .0
        .get_or_try_init(|| async {
            let db = app.path().app_config_dir().map_err(|e| e.to_string())?.join("btasks.db");
            let h = app.clone();
            let cfg = Config { app: "btasks".into(), db, tables: tables(), tcp_port: 47812, udp_port: 47811, discovery: true, auto: true };
            LanSync::start(cfg, move |ev| {
                let _ = match ev {
                    Event::Status => h.emit("lansync://status", ()),
                    Event::Applied { peer, rows, tables, conflicts } => h.emit("lansync://applied", json!({ "peer": peer, "rows": rows, "tables": tables, "conflicts": conflicts })),
                    Event::Paired { peer, name } => h.emit("lansync://paired", json!({ "peer": peer, "name": name })),
                };
            })
            .await
        })
        .await?;
    Ok(())
}

#[tauri::command]
pub async fn lansync_status(state: State<'_, SyncState>) -> Result<Status, String> {
    ls(&state)?.status().await
}

#[tauri::command]
pub async fn lansync_set_enabled(state: State<'_, SyncState>, on: bool) -> Result<(), String> {
    ls(&state)?.set_enabled(on).await
}

#[tauri::command]
pub async fn lansync_rename(state: State<'_, SyncState>, name: String) -> Result<(), String> {
    ls(&state)?.rename(&name).await
}

#[tauri::command]
pub async fn lansync_pair_host(state: State<'_, SyncState>) -> Result<PairingStatus, String> {
    ls(&state)?.pair_host().await
}

#[tauri::command]
pub async fn lansync_pair_cancel(state: State<'_, SyncState>) -> Result<(), String> {
    ls(&state)?.pair_cancel();
    Ok(())
}

#[tauri::command]
pub async fn lansync_pair_join(state: State<'_, SyncState>, target: String, code: String) -> Result<PeerStatus, String> {
    ls(&state)?.pair_join(&target, &code).await
}

#[tauri::command]
pub async fn lansync_adopt(state: State<'_, SyncState>, peer: String, replace: bool) -> Result<usize, String> {
    ls(&state)?.adopt(&peer, replace).await
}

#[tauri::command]
pub async fn lansync_unpair(state: State<'_, SyncState>, peer: String) -> Result<(), String> {
    ls(&state)?.unpair(&peer).await
}

#[tauri::command]
pub async fn lansync_sync_now(state: State<'_, SyncState>) -> Result<(), String> {
    ls(&state)?.sync_now().await;
    Ok(())
}

#[tauri::command]
pub async fn lansync_resolve(state: State<'_, SyncState>, id: i64, restore: bool) -> Result<(), String> {
    ls(&state)?.resolve(id, restore).await
}
