//! 🎨 아이콘 세트 (public/static/tunnel/icons/sets.json · 고른 것은 자체 DB settings)
use super::{err, S};
use axum::extract::{Path as AxPath, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};
use super::{file, App};

// ---- 아이콘
fn icon_sets(a: &App) -> Value { std::fs::read_to_string(a.www.join("static/tunnel/icons/sets.json")).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or(json!({ "default": "E", "sets": [] })) }
fn icon_cur(a: &App) -> String { let s = icon_sets(a); let d = s["default"].as_str().unwrap_or("E").to_string();
    a.db.get("tunnel_icon").filter(|v| s["sets"].as_array().map(|l| l.iter().any(|x| x["id"].as_str() == Some(v))).unwrap_or(false)).unwrap_or(d) }
pub async fn icon_get(State(a): S) -> Json<Value> { Json(json!({ "current": icon_cur(&a), "sets": icon_sets(&a)["sets"] })) }
pub async fn icon_put(State(a): S, Json(b): Json<Value>) -> Response {
    let id = b["id"].as_str().unwrap_or(""); let s = icon_sets(&a);
    if !s["sets"].as_array().map(|l| l.iter().any(|x| x["id"].as_str() == Some(id))).unwrap_or(false) { return err(StatusCode::BAD_REQUEST, "없는 아이콘입니다."); }
    a.db.set("tunnel_icon", id); Json(json!({ "current": id, "sets": s["sets"] })).into_response()
}
pub async fn icon(State(a): S, AxPath(f): AxPath<String>) -> Response {
    let ct = match f.as_str() { "favicon.svg" => "image/svg+xml", "favicon.ico" => "image/x-icon", "apple-touch-icon.png" | "icon-192.png" | "icon-512.png" => "image/png", _ => return err(StatusCode::NOT_FOUND, "없는 파일입니다.") };
    file(&a.www.join("static/tunnel/icons").join(icon_cur(&a)).join(&f), ct).await
}

