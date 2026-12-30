//! 🔗 폴더 연결 주소 (/api/desktop/*) — 실제 읽기는 core/sync.rs
use super::{err, S};
use axum::extract::{Path as AxPath, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};
use std::collections::HashMap;
use super::App;
use crate::core::sync::{self, Status};
use axum::http::HeaderMap;
use std::sync::Arc;

// ---- 🔗 폴더 연결
fn proj(h: &HeaderMap) -> String { let p = h.get("x-project").and_then(|v| v.to_str().ok()).unwrap_or("").to_ascii_lowercase(); if sync::valid_project(&p) { p } else { String::new() } }
pub async fn folders(State(a): S) -> Json<Value> { Json(json!({ "folders": a.db.folders(), "picker": a.picker.is_some(), "exts": { "drw": sync::DRW, "sv": sync::SV } })) }
async fn add(a: Arc<App>, path: String, project: String) -> Response {
    let p = std::path::Path::new(&path);
    if !p.is_absolute() || !p.is_dir() { return err(StatusCode::BAD_REQUEST, "있는 폴더를 골라 주세요."); }
    let path = std::fs::canonicalize(p).map(|x| x.to_string_lossy().trim_start_matches(r"\\?\").to_string()).unwrap_or(path);
    let id = match a.db.add_folder(&path, &project) { Ok(i) => i, Err(e) => return err(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string()) };
    start_sync(a.clone(), Some(id));
    Json(json!({ "id": id, "path": path })).into_response()
}
pub async fn folder_add(State(a): S, h: HeaderMap, Json(b): Json<Value>) -> Response { let p = b["path"].as_str().unwrap_or("").to_string(); add(a, p, proj(&h)).await }
pub async fn folder_pick(State(a): S, h: HeaderMap) -> Response {
    let Some(pk) = a.picker.clone() else { return err(StatusCode::NOT_IMPLEMENTED, "폴더 고르기 창을 열 수 없습니다."); };
    match tokio::task::spawn_blocking(move || pk()).await.ok().flatten() { Some(p) => add(a, p, proj(&h)).await, None => Json(json!({ "cancel": true })).into_response() }
}
pub async fn folder_del(State(a): S, AxPath(id): AxPath<i64>, Query(q): Query<HashMap<String, String>>) -> Response {
    let Some(f) = a.db.folders().into_iter().find(|f| f.id == id) else { return err(StatusCode::NOT_FOUND, "없는 폴더입니다."); };
    let _g = a.syncing.lock().await;
    let mut n = 0;
    if q.get("keep").map(|v| v != "1").unwrap_or(true) {   // 기본: 이 폴더에서 불러온 파일도 목록에서 뺌 (원본 폴더의 파일은 그대로)
        for x in a.db.files(id) { let p = if x.kind == "sv" { format!("/survey/{}", x.eid) } else { format!("/files/{}", x.eid) };
            if a.eng.req(reqwest::Method::DELETE, &p, &f.project).send().await.map(|r| r.status().is_success()).unwrap_or(false) { n += 1; } }
    }
    a.db.del_folder(id);
    Json(json!({ "ok": true, "removed": n })).into_response()
}
pub async fn sync_all(State(a): S, Query(q): Query<HashMap<String, String>>) -> Json<Value> {
    let id = q.get("id").and_then(|v| v.parse().ok()); start_sync(a.clone(), id); Json(json!({ "started": true }))
}
pub fn start_sync(a: Arc<App>, only: Option<i64>) {
    tokio::spawn(async move {
        let _g = a.syncing.lock().await;   // 한 번에 하나
        { let mut s = a.sync.lock().unwrap(); *s = Status { running: true, ..Default::default() }; }
        for f in a.db.folders().into_iter().filter(|f| only.map(|i| i == f.id).unwrap_or(true)) { sync::sync_folder(&a.db, &a.eng, &a.sync, f.id, &f.path, &f.project).await; }
        let mut s = a.sync.lock().unwrap(); s.running = false; s.current.clear(); s.at = crate::core::db::now();
    });
}
