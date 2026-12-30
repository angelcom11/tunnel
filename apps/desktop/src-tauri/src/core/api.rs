//! 🌐 PC 안 주소(127.0.0.1) — 서버판 server.js 가 하던 일 중 터널관리 화면에 필요한 것만, 로그인·현장 없이
//! /tunnel · /static = 화면 파일 · /api/tunnel/* = 도면 엔진으로 그대로 넘김(현장 1·관리자 머리글을 여기서 붙임)
//! /api/tile/* = 지도 조각 대신 받기 · /api/tunnel-mapkeys·tunnel-icon = 자체 DB 설정 · /api/desktop/* = 🔗 폴더 연결
//! 보안: 이 PC 의 127.0.0.1 에만 열고, Host 머리글이 우리 주소가 아니면 거절(DNS 리바인딩), 바꾸는 요청은 X-Requested-With: fetch 만
use super::db::Db;
use super::sync::{self, Eng, Status};
use axum::body::Body;
use axum::extract::{Path as AxPath, Query, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, Method, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Redirect, Response};
use axum::routing::{any, get, post};
use axum::{Json, Router};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

pub type Picker = Arc<dyn Fn() -> Option<String> + Send + Sync>;

pub struct App {
    pub db: Db, pub eng: Eng, pub www: PathBuf, pub port: u16, pub version: String,
    pub sync: Mutex<Status>, pub syncing: tokio::sync::Mutex<()>, pub picker: Option<Picker>, pub web: reqwest::Client,
}
type S = State<Arc<App>>;

fn err(code: StatusCode, msg: &str) -> Response { (code, Json(json!({ "error": msg }))).into_response() }

pub fn router(a: Arc<App>) -> Router {
    let st = tower_http::services::ServeDir::new(a.www.join("static"));
    Router::new()
        .route("/", get(|| async { Redirect::temporary("/tunnel") }))
        .route("/tunnel", get(|s: S| async move { file(&s.www.join("tunnel.html"), "text/html; charset=utf-8").await }))
        .route("/tunnel/help", get(|s: S| async move { file(&s.www.join("tunnel-help.html"), "text/html; charset=utf-8").await }))
        .route("/tunnel/icon/{f}", get(icon))
        .route("/tunnel/manifest.webmanifest", get(|| async { ([(header::CONTENT_TYPE, "application/manifest+json")], json!({ "id": "/tunnel", "name": "터널관리 PC", "short_name": "터널관리", "start_url": "/tunnel", "display": "standalone", "lang": "ko" }).to_string()) }))
        .route("/healthz", get(|s: S| async move { Json(json!({ "ok": true, "version": s.version, "desktop": true })) }))
        .route("/api/version", get(|s: S| async move { Json(json!({ "version": s.version })) }))
        .route("/api/me", get(me))
        .route("/api/tunnel", any(proxy)).route("/api/tunnel/{*rest}", any(proxy))
        .route("/api/tile/kakao/{lay}/{l}/{y}/{x}", get(kakao))
        .route("/api/tile/cadastral", get(cadastral))
        .route("/api/tunnel-mapkeys", get(mapkeys_get).put(mapkeys_put))
        .route("/api/tunnel-icon", get(icon_get).put(icon_put))
        .route("/api/desktop/folders", get(folders).post(folder_add))
        .route("/api/desktop/folders/pick", post(folder_pick))
        .route("/api/desktop/folders/{id}", axum::routing::delete(folder_del))
        .route("/api/desktop/sync", get(|s: S| async move { Json(s.sync.lock().unwrap().clone()) }).post(sync_all))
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

async fn file(p: &std::path::Path, ct: &'static str) -> Response {
    match tokio::fs::read(p).await { Ok(b) => ([(header::CONTENT_TYPE, ct), (header::CACHE_CONTROL, "no-cache")], b).into_response(), Err(_) => err(StatusCode::NOT_FOUND, "없는 파일입니다.") }
}

async fn me(State(a): S) -> Json<Value> {
    Json(json!({ "user": { "id": 1, "username": "local", "displayName": "내 PC", "role": "admin", "mustChangePassword": false, "project": null },
        "site": { "id": 1, "code": "local", "name": "내 PC", "projectName": null, "partName": null }, "desktop": { "version": a.version } }))
}

// ---- 도면 엔진으로 넘기기 (본문·답 모두 흘려보냄)
async fn proxy(State(a): S, req: Request) -> Response {
    let (p, body) = req.into_parts();
    let pq = p.uri.path_and_query().map(|x| x.as_str()).unwrap_or("/");
    let rest = pq.strip_prefix("/api/tunnel").unwrap_or(pq);
    let rest = if rest.is_empty() || rest.starts_with('?') { format!("/{rest}") } else { rest.to_string() };
    let path_only = rest.split('?').next().unwrap_or("").to_string();
    let project = p.headers.get("x-project").and_then(|v| v.to_str().ok()).unwrap_or("").to_ascii_lowercase();
    let m = reqwest::Method::from_bytes(p.method.as_str().as_bytes()).unwrap_or(reqwest::Method::GET);
    let mut rb = a.eng.req(m, &rest, &project).timeout(std::time::Duration::from_secs(1800));
    let ct = p.headers.get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("application/octet-stream").to_string();
    rb = rb.header("content-type", ct);
    if p.method == Method::GET && (path_only == "/model" || path_only == "/dem/bin") { if let Some(v) = p.headers.get(header::IF_NONE_MATCH) { rb = rb.header("if-none-match", v.as_bytes()); } }
    if path_only == "/dem/vworld" { if let Some(k) = a.db.get("vworld_key") { rb = rb.header("x-vw-key", k).header("x-vw-domain", a.db.get("vworld_domain").unwrap_or_default()); } }
    let cl: Option<u64> = p.headers.get(header::CONTENT_LENGTH).and_then(|v| v.to_str().ok()).and_then(|v| v.parse().ok());
    rb = match cl {   // 파이썬 엔진은 조각(chunked) 본문을 못 읽음 → 길이를 알려 주고 흘려보냄
        Some(0) | None if p.method == Method::GET || p.method == Method::HEAD || p.method == Method::DELETE => rb,
        Some(n) => rb.header("content-length", n).body(reqwest::Body::wrap_stream(body.into_data_stream())),
        None => match axum::body::to_bytes(body, 256 << 20).await { Ok(b) => rb.body(b), Err(_) => return err(StatusCode::PAYLOAD_TOO_LARGE, "본문이 너무 큽니다.") },
    };
    let r = match rb.send().await { Ok(r) => r, Err(e) => return err(StatusCode::BAD_GATEWAY, &format!("도면 엔진에 연결하지 못했습니다: {e}")) };
    let mut out = Response::builder().status(r.status().as_u16());
    let h = r.headers();
    let ctype = h.get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("application/json").to_string();
    out = out.header("content-type", &ctype);
    for k in ["content-length", "content-disposition", "etag", "content-encoding"] { if let Some(v) = h.get(k) { out = out.header(k, v.as_bytes()); } }
    let img = ctype == "image/svg+xml" || ctype == "image/png";
    let cc = if img && h.get("cache-control").is_some() { h.get("cache-control").unwrap().to_str().unwrap_or("no-store").to_string() } else if h.get("etag").is_some() { "private, no-cache".into() } else { "no-store".into() };
    out = out.header("cache-control", cc);
    out.body(Body::from_stream(r.bytes_stream())).unwrap_or_else(|_| err(StatusCode::BAD_GATEWAY, "답을 만들지 못했습니다."))
}

// ---- 지도 조각 (카카오 위성·지도 — CORS 없어 대신 받음)
async fn kakao(State(a): S, AxPath((lay, l, y, x)): AxPath<(String, String, String, String)>) -> Response {
    let num = |s: &str, n: usize| !s.is_empty() && s.len() <= n && s.bytes().all(|b| b.is_ascii_digit());
    let lv: u32 = l.parse().unwrap_or(0);
    if !(1..=14).contains(&lv) || !num(&y, 6) || !num(&x, 6) { return err(StatusCode::BAD_REQUEST, "잘못된 지도 조각입니다."); }
    let p = match lay.as_str() { "map_skyview" => format!("map_skyview/L{l}/{y}/{x}.jpg?v=160114"), "map_hybrid" => format!("map_hybrid/2106wof/L{l}/{y}/{x}.png"), "map_2d" => format!("map_2d/2106wof/L{l}/{y}/{x}.png"), _ => return err(StatusCode::BAD_REQUEST, "잘못된 지도 조각입니다.") };
    let n = (x.parse::<u64>().unwrap_or(0) + y.parse::<u64>().unwrap_or(0)) % 4;
    match a.web.get(format!("https://map{n}.daumcdn.net/{p}")).header("referer", "https://map.kakao.com/").timeout(std::time::Duration::from_secs(10)).send().await {
        Ok(r) if r.status().is_success() => { let ct = r.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("image/png").to_string();
            match r.bytes().await { Ok(b) => ([(header::CONTENT_TYPE, ct), (header::CACHE_CONTROL, "private, max-age=604800".into())], b).into_response(), Err(_) => StatusCode::BAD_GATEWAY.into_response() } }
        Ok(r) if r.status() == 404 => StatusCode::NOT_FOUND.into_response(),
        _ => StatusCode::BAD_GATEWAY.into_response(),
    }
}

struct Vw { key: String, domain: String, axis: String }
fn vw(a: &App) -> Vw { Vw { key: a.db.get("vworld_key").unwrap_or_default(), domain: a.db.get("vworld_domain").unwrap_or_default(), axis: a.db.get("vworld_axis").unwrap_or_else(|| "en".into()) } }
async fn vw_fetch(a: &App, c: &Vw, crs: &str, b: [f64; 4], w: u32, h: u32, axis: &str) -> Result<(String, bytes::Bytes), String> {
    let bb = if axis == "ne" { [b[1], b[0], b[3], b[2]] } else { b };
    let enc = |s: &str| percent_encoding::utf8_percent_encode(s, percent_encoding::NON_ALPHANUMERIC).to_string();
    let u = format!("https://api.vworld.kr/req/wms?SERVICE=WMS&REQUEST=GetMap&VERSION=1.3.0&LAYERS=lp_pa_cbnd_bubun,lp_pa_cbnd_bonbun&STYLES=lp_pa_cbnd_bubun_line,lp_pa_cbnd_bonbun_line&CRS=EPSG:{crs}&BBOX={},{},{},{}&WIDTH={w}&HEIGHT={h}&FORMAT=image/png&TRANSPARENT=true&EXCEPTIONS=text/xml&KEY={}&DOMAIN={}", bb[0], bb[1], bb[2], bb[3], enc(&c.key), enc(&c.domain));
    let mut rq = a.web.get(u).timeout(std::time::Duration::from_secs(15)); if !c.domain.is_empty() { rq = rq.header("referer", &c.domain); }
    let r = rq.send().await.map_err(|e| e.to_string())?;
    let ok = r.status().is_success(); let ct = r.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let buf = r.bytes().await.map_err(|e| e.to_string())?;
    if ok && ct.starts_with("image/") { Ok((ct, buf)) } else { Err(String::from_utf8_lossy(&buf).chars().take(200).collect()) }
}
async fn cadastral(State(a): S, Query(q): Query<HashMap<String, String>>) -> Response {
    let c = vw(&a); if c.key.is_empty() { return err(StatusCode::NOT_FOUND, "지적도 인증키가 없습니다."); }
    let crs = q.get("crs").cloned().unwrap_or_default();
    let b: Vec<f64> = q.get("bbox").map(|s| s.split(',').filter_map(|x| x.parse().ok()).collect()).unwrap_or_default();
    let w: u32 = q.get("w").and_then(|x| x.parse::<f64>().ok()).map(|x| x.round() as u32).unwrap_or(512);
    if !["5181", "5185", "5186", "5187", "5188"].contains(&crs.as_str()) || b.len() != 4 || !(b[2] > b[0] && b[3] > b[1]) || b[2] - b[0] > 6000.0 || b[3] - b[1] > 6000.0 || !(64..=1024).contains(&w) { return err(StatusCode::BAD_REQUEST, "잘못된 지적도 범위입니다."); }
    let h = (w as f64 * (b[3] - b[1]) / (b[2] - b[0])).round() as u32; if !(16..=1024).contains(&h) { return err(StatusCode::BAD_REQUEST, "잘못된 지적도 범위입니다."); }
    match vw_fetch(&a, &c, &crs, [b[0], b[1], b[2], b[3]], w, h, &c.axis).await {
        Ok((ct, buf)) => ([(header::CONTENT_TYPE, ct), (header::CACHE_CONTROL, "private, max-age=604800".into())], buf).into_response(),
        Err(t) => (StatusCode::BAD_GATEWAY, [(header::CONTENT_TYPE, "text/plain; charset=utf-8")], if t.is_empty() { "지적도를 받지 못했습니다.".to_string() } else { t }).into_response(),
    }
}
async fn mapkeys_get(State(a): S) -> Json<Value> { let c = vw(&a); Json(json!({ "vworld": !c.key.is_empty(), "domain": c.domain })) }
async fn mapkeys_put(State(a): S, Json(b): Json<Value>) -> Response {
    if b["clear"].as_bool().unwrap_or(false) { for k in ["vworld_key", "vworld_domain", "vworld_axis"] { a.db.del(k); } return Json(json!({ "vworld": false, "domain": "" })).into_response(); }
    let key = b["vworldKey"].as_str().unwrap_or("").trim().to_string(); let domain = b["domain"].as_str().unwrap_or("").trim().trim_end_matches('/').to_string();
    if !(16..=64).contains(&key.len()) || !key.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-') { return err(StatusCode::BAD_REQUEST, "브이월드 인증키 형식이 아닙니다. (예: 0A1B2C3D-…)"); }
    if !(domain.starts_with("http://") || domain.starts_with("https://")) || domain.contains(char::is_whitespace) { return err(StatusCode::BAD_REQUEST, "서비스 URL은 https://tunnel.example.com 처럼 넣으세요 (인증키를 받을 때 적은 주소)."); }
    let c = Vw { key: key.clone(), domain: domain.clone(), axis: "en".into() }; let t = [197800.0, 551600.0, 198200.0, 552000.0];
    let (mut best, mut msg): (Option<(&str, usize)>, String) = (None, String::new());
    for axis in ["en", "ne"] { match vw_fetch(&a, &c, "5186", t, 256, 256, axis).await { Ok((_, buf)) => { if best.map(|x| buf.len() > x.1).unwrap_or(true) { best = Some((axis, buf.len())); } } Err(e) => msg = e } }
    let Some((axis, n)) = best else { return err(StatusCode::BAD_REQUEST, &format!("브이월드에서 지적도를 받지 못했습니다 — 인증키·서비스 URL을 확인하세요. {}", if msg.is_empty() { String::new() } else { format!("({msg})") })); };
    a.db.set("vworld_key", &key); a.db.set("vworld_domain", &domain); a.db.set("vworld_axis", axis);
    Json(json!({ "vworld": true, "domain": domain, "test": n })).into_response()
}

// ---- 아이콘
fn icon_sets(a: &App) -> Value { std::fs::read_to_string(a.www.join("static/tunnel/icons/sets.json")).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or(json!({ "default": "E", "sets": [] })) }
fn icon_cur(a: &App) -> String { let s = icon_sets(a); let d = s["default"].as_str().unwrap_or("E").to_string();
    a.db.get("tunnel_icon").filter(|v| s["sets"].as_array().map(|l| l.iter().any(|x| x["id"].as_str() == Some(v))).unwrap_or(false)).unwrap_or(d) }
async fn icon_get(State(a): S) -> Json<Value> { Json(json!({ "current": icon_cur(&a), "sets": icon_sets(&a)["sets"] })) }
async fn icon_put(State(a): S, Json(b): Json<Value>) -> Response {
    let id = b["id"].as_str().unwrap_or(""); let s = icon_sets(&a);
    if !s["sets"].as_array().map(|l| l.iter().any(|x| x["id"].as_str() == Some(id))).unwrap_or(false) { return err(StatusCode::BAD_REQUEST, "없는 아이콘입니다."); }
    a.db.set("tunnel_icon", id); Json(json!({ "current": id, "sets": s["sets"] })).into_response()
}
async fn icon(State(a): S, AxPath(f): AxPath<String>) -> Response {
    let ct = match f.as_str() { "favicon.svg" => "image/svg+xml", "favicon.ico" => "image/x-icon", "apple-touch-icon.png" | "icon-192.png" | "icon-512.png" => "image/png", _ => return err(StatusCode::NOT_FOUND, "없는 파일입니다.") };
    file(&a.www.join("static/tunnel/icons").join(icon_cur(&a)).join(&f), ct).await
}

// ---- 🔗 폴더 연결
fn proj(h: &HeaderMap) -> String { let p = h.get("x-project").and_then(|v| v.to_str().ok()).unwrap_or("").to_ascii_lowercase(); if sync::valid_project(&p) { p } else { String::new() } }
async fn folders(State(a): S) -> Json<Value> { Json(json!({ "folders": a.db.folders(), "picker": a.picker.is_some(), "exts": { "drw": sync::DRW, "sv": sync::SV } })) }
async fn add(a: Arc<App>, path: String, project: String) -> Response {
    let p = std::path::Path::new(&path);
    if !p.is_absolute() || !p.is_dir() { return err(StatusCode::BAD_REQUEST, "있는 폴더를 골라 주세요."); }
    let path = std::fs::canonicalize(p).map(|x| x.to_string_lossy().trim_start_matches(r"\\?\").to_string()).unwrap_or(path);
    let id = match a.db.add_folder(&path, &project) { Ok(i) => i, Err(e) => return err(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string()) };
    start_sync(a.clone(), Some(id));
    Json(json!({ "id": id, "path": path })).into_response()
}
async fn folder_add(State(a): S, h: HeaderMap, Json(b): Json<Value>) -> Response { let p = b["path"].as_str().unwrap_or("").to_string(); add(a, p, proj(&h)).await }
async fn folder_pick(State(a): S, h: HeaderMap) -> Response {
    let Some(pk) = a.picker.clone() else { return err(StatusCode::NOT_IMPLEMENTED, "폴더 고르기 창을 열 수 없습니다."); };
    match tokio::task::spawn_blocking(move || pk()).await.ok().flatten() { Some(p) => add(a, p, proj(&h)).await, None => Json(json!({ "cancel": true })).into_response() }
}
async fn folder_del(State(a): S, AxPath(id): AxPath<i64>, Query(q): Query<HashMap<String, String>>) -> Response {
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
async fn sync_all(State(a): S, Query(q): Query<HashMap<String, String>>) -> Json<Value> {
    let id = q.get("id").and_then(|v| v.parse().ok()); start_sync(a.clone(), id); Json(json!({ "started": true }))
}
pub fn start_sync(a: Arc<App>, only: Option<i64>) {
    tokio::spawn(async move {
        let _g = a.syncing.lock().await;   // 한 번에 하나
        { let mut s = a.sync.lock().unwrap(); *s = Status { running: true, ..Default::default() }; }
        for f in a.db.folders().into_iter().filter(|f| only.map(|i| i == f.id).unwrap_or(true)) { sync::sync_folder(&a.db, &a.eng, &a.sync, f.id, &f.path, &f.project).await; }
        let mut s = a.sync.lock().unwrap(); s.running = false; s.current.clear(); s.at = super::db::now();
    });
}
