//! 도면 엔진으로 넘기기 — 서버판 server.js 의 /api/tunnel 프록시와 같은 규칙 (머리글·캐시·조각 없는 본문)
use super::{err, S};
use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{header, Method, StatusCode};
use axum::response::Response;

// ---- 도면 엔진으로 넘기기 (본문·답 모두 흘려보냄)
pub async fn proxy(State(a): S, req: Request) -> Response {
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

