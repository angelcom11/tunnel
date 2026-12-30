//! 지도 조각(카카오) · 🧾 지적도(브이월드 WMS) · 지적도 인증키 — 서버판 server.js 의 /api/tile·/api/tunnel-mapkeys 와 같은 규칙
use super::{err, S};
use axum::extract::{Path as AxPath, Query, State};
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};
use std::collections::HashMap;
use super::App;

// ---- 지도 조각 (카카오 위성·지도 — CORS 없어 대신 받음)
pub async fn kakao(State(a): S, AxPath((lay, l, y, x)): AxPath<(String, String, String, String)>) -> Response {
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
pub async fn cadastral(State(a): S, Query(q): Query<HashMap<String, String>>) -> Response {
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
pub async fn mapkeys_get(State(a): S) -> Json<Value> { let c = vw(&a); Json(json!({ "vworld": !c.key.is_empty(), "domain": c.domain })) }
pub async fn mapkeys_put(State(a): S, Json(b): Json<Value>) -> Response {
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

