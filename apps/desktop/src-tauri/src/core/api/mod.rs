//! 🌐 PC 안 주소(127.0.0.1) · 주소 묶음 = api/{proxy 도면 엔진 · tiles 지도·지적도 · icons 아이콘 · folders 폴더 연결}.rs — 서버판 server.js 가 하던 일 중 터널관리 화면에 필요한 것만, 로그인·현장 없이
//! /tunnel · /static = 화면 파일 · /api/tunnel/* = 도면 엔진으로 그대로 넘김(현장 1·관리자 머리글을 여기서 붙임)
//! /api/tile/* = 지도 조각 대신 받기 · /api/tunnel-mapkeys·tunnel-icon = 자체 DB 설정 · /api/desktop/* = 🔗 폴더 연결
//! 보안: 이 PC 의 127.0.0.1 에만 열고, Host 머리글이 우리 주소가 아니면 거절(DNS 리바인딩), 바꾸는 요청은 X-Requested-With: fetch 만
mod folders;
mod icons;
mod proxy;
mod tiles;
pub use folders::start_sync;

use super::db::Db;
use super::sync::{Eng, Status};
use axum::extract::{Request, State};
use axum::http::{header, HeaderValue, Method, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Redirect, Response};
use axum::routing::{any, get, post};
use axum::{Json, Router};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

pub type Picker = Arc<dyn Fn() -> Option<String> + Send + Sync>;
/// 🪟 창 다루기 (창 있는 판만): "exit" 종료 · "tray" 트레이로 · "cancel" 취소 · "shown" 화면이 닫기 창을 띄웠음
pub type WinCb = Arc<dyn Fn(&str) + Send + Sync>;

pub struct App {
    pub db: Db, pub eng: Eng, pub www: PathBuf, pub port: u16, pub version: String,
    pub sync: Mutex<Status>, pub syncing: tokio::sync::Mutex<()>, pub picker: Option<Picker>, pub win: Option<WinCb>, pub web: reqwest::Client,
}
pub(crate) type S = State<Arc<App>>;

pub(crate) fn err(code: StatusCode, msg: &str) -> Response { (code, Json(json!({ "error": msg }))).into_response() }

pub fn router(a: Arc<App>) -> Router {
    let st = tower_http::services::ServeDir::new(a.www.join("static"));
    Router::new()
        .route("/", get(|| async { Redirect::temporary("/tunnel") }))
        .route("/tunnel", get(|s: S| async move { file(&s.www.join("tunnel.html"), "text/html; charset=utf-8").await }))
        .route("/tunnel/help", get(|s: S| async move { file(&s.www.join("tunnel-help.html"), "text/html; charset=utf-8").await }))
        .route("/tunnel/icon/{f}", get(icons::icon))
        .route("/tunnel/manifest.webmanifest", get(|| async { ([(header::CONTENT_TYPE, "application/manifest+json")], json!({ "id": "/tunnel", "name": "터널관리 PC", "short_name": "터널관리", "start_url": "/tunnel", "display": "standalone", "lang": "ko" }).to_string()) }))
        .route("/healthz", get(|s: S| async move { Json(json!({ "ok": true, "version": s.version, "desktop": true })) }))
        .route("/api/version", get(|s: S| async move { Json(json!({ "version": s.version })) }))
        .route("/api/me", get(me))
        .route("/api/tunnel", any(proxy::proxy)).route("/api/tunnel/{*rest}", any(proxy::proxy))
        .route("/api/tile/kakao/{lay}/{l}/{y}/{x}", get(tiles::kakao))
        .route("/api/tile/cadastral", get(tiles::cadastral))
        .route("/api/tunnel-mapkeys", get(tiles::mapkeys_get).put(tiles::mapkeys_put))
        .route("/api/tunnel-icon", get(icons::icon_get).put(icons::icon_put))
        .route("/api/desktop/folders", get(folders::folders).post(folders::folder_add))
        .route("/api/desktop/folders/pick", post(folders::folder_pick))
        .route("/api/desktop/folders/{id}", axum::routing::delete(folders::folder_del))
        .route("/api/desktop/window", post(window))
        .route("/api/desktop/sync", get(|s: S| async move { Json(s.sync.lock().unwrap().clone()) }).post(folders::sync_all))
        .nest_service("/static", tower::ServiceBuilder::new().layer(tower_http::set_header::SetResponseHeaderLayer::overriding(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"))).service(st))
        .fallback(|| async { err(StatusCode::NOT_FOUND, "PC 판에는 없는 기능입니다.") })
        .layer(middleware::from_fn_with_state(a.clone(), guard))
        .with_state(a)
}

async fn guard(State(a): S, req: Request, next: Next) -> Response {
    let host = req.headers().get(header::HOST).and_then(|h| h.to_str().ok()).unwrap_or("");
    if host != format!("127.0.0.1:{}", a.port) && host != format!("localhost:{}", a.port) { return err(StatusCode::FORBIDDEN, "이 PC 안에서만 쓸 수 있습니다."); }
    let m = req.method().clone();
    if req.uri().path().starts_with("/api/") && m != Method::GET && m != Method::HEAD && req.headers().get("x-requested-with").map(|v| v != "fetch").unwrap_or(true) {
        return err(StatusCode::FORBIDDEN, "잘못된 요청입니다.");
    }
    next.run(req).await
}

/// 🪟 닫기 창의 고른 단추 → 창 있는 판에 알림 {act: exit|tray|cancel|shown}
async fn window(State(a): S, Json(b): Json<Value>) -> Response {
    let act = b["act"].as_str().unwrap_or("");
    if !["exit", "tray", "cancel", "shown"].contains(&act) { return err(StatusCode::BAD_REQUEST, "잘못된 요청입니다."); }
    match &a.win { Some(f) => { f(act); Json(json!({ "ok": true })).into_response() } None => err(StatusCode::NOT_IMPLEMENTED, "창이 없는 판입니다.") }
}

pub(crate) async fn file(p: &std::path::Path, ct: &'static str) -> Response {
    match tokio::fs::read(p).await { Ok(b) => ([(header::CONTENT_TYPE, ct), (header::CACHE_CONTROL, "no-cache")], b).into_response(), Err(_) => err(StatusCode::NOT_FOUND, "없는 파일입니다.") }
}

async fn me(State(a): S) -> Json<Value> {
    Json(json!({ "user": { "id": 1, "username": "local", "displayName": "내 PC", "role": "admin", "mustChangePassword": false, "project": null },
        "site": { "id": 1, "code": "local", "name": "내 PC", "projectName": null, "partName": null }, "desktop": { "version": a.version } }))
}

