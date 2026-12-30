//! 🔗 폴더 연결 — 연결한 폴더(하위 폴더 포함)의 도면·문서·측량 파일을 도면 엔진에 불러옴
//! 바뀐 것만: DB 의 크기·고친 시각과 같으면 건너뜀 · 바뀌면 엔진의 옛것을 지우고 다시 · 폴더에서 없어진 파일은 목록에서도 뺌
//! 불러온 도면은 '올림 완료' 상태 — 변환·추출은 사용자가 ⚙️ 변환 및 추출을 눌러 시작 (서버판과 같은 규칙)
use super::db::{Db, FileRow};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::path::Path;
use std::sync::Mutex;
use tokio::io::AsyncReadExt;

pub const DRW: &[&str] = &["dwg", "dxf", "xlsx", "xlsm", "xls", "csv", "pdf", "hwp", "hwpx"];
pub const SV: &[&str] = &["tpf", "tmf"];

#[derive(Serialize, Default, Clone)]
pub struct Status { pub running: bool, pub folder: String, pub total: usize, pub done: usize, pub added: usize, pub updated: usize, pub removed: usize, pub skipped: usize, pub current: String, pub errors: Vec<String>, pub at: i64 }

pub struct Eng { pub base: String, pub http: reqwest::Client }

impl Eng {
    pub fn req(&self, m: reqwest::Method, path: &str, project: &str) -> reqwest::RequestBuilder {
        let mut r = self.http.request(m, format!("{}{}", self.base, path))
            .header("x-site-id", "1").header("x-user-id", "1").header("x-user-role", "admin").header("x-user-name", "%EB%82%B4%20PC");
        if valid_project(project) { r = r.header("x-project", project); }
        r
    }
}

pub fn valid_project(p: &str) -> bool { p.len() == 8 && p.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()) }

fn kind_of(p: &Path) -> Option<&'static str> {
    let e = p.extension()?.to_str()?.to_ascii_lowercase();
    if DRW.contains(&e.as_str()) { Some("drw") } else if SV.contains(&e.as_str()) { Some("sv") } else { None }
}

async fn json_ok(r: reqwest::Response) -> Result<Value, String> {
    let st = r.status(); let j: Value = r.json().await.unwrap_or(Value::Null);
    if st.is_success() { Ok(j) } else { Err(j.get("error").and_then(|v| v.as_str()).unwrap_or(st.as_str()).to_string()) }
}

async fn ids(e: &Eng, what: &str, project: &str) -> HashSet<String> {
    let mut s = HashSet::new();
    if let Ok(r) = e.req(reqwest::Method::GET, what, project).send().await { if let Ok(j) = json_ok(r).await {
        for x in j["files"].as_array().into_iter().flatten() { if let Some(i) = x["id"].as_str() { s.insert(i.to_string()); } }
    } }
    s
}

async fn remove(e: &Eng, f: &FileRow, project: &str) {
    let p = if f.kind == "sv" { format!("/survey/{}", f.eid) } else { format!("/files/{}", f.eid) };
    let _ = e.req(reqwest::Method::DELETE, &p, project).header("x-requested-with", "fetch").send().await;
}

async fn import(e: &Eng, p: &Path, kind: &str, size: u64, mtime: i64, project: &str) -> Result<String, String> {
    let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("file").to_string();
    if kind == "sv" {
        if size > 20 << 20 { return Err("측량 파일이 20MB를 넘습니다".into()); }
        let data = tokio::fs::read(p).await.map_err(|e| e.to_string())?;
        let q = format!("/survey?name={}&mtime={}", percent_encoding::utf8_percent_encode(&name, percent_encoding::NON_ALPHANUMERIC), mtime * 1000);
        let j = json_ok(e.req(reqwest::Method::POST, &q, project).header("content-type", "application/octet-stream").body(data).send().await.map_err(|e| e.to_string())?).await?;
        return j["id"].as_str().map(String::from).ok_or_else(|| "엔진 답이 이상합니다".into());
    }
    let j = json_ok(e.req(reqwest::Method::POST, "/files", project).json(&json!({ "name": name, "size": size })).send().await.map_err(|e| e.to_string())?).await?;
    let id = j["id"].as_str().ok_or("엔진 답이 이상합니다")?.to_string();
    let mut f = tokio::fs::File::open(p).await.map_err(|e| e.to_string())?;
    let mut off: u64 = 0; let mut buf = vec![0u8; 16 << 20];
    while off < size {
        let mut n = 0; while n < buf.len() { let k = f.read(&mut buf[n..]).await.map_err(|e| e.to_string())?; if k == 0 { break; } n += k; }
        if n == 0 { break; }
        json_ok(e.req(reqwest::Method::PUT, &format!("/files/{id}/chunk?off={off}"), project).header("content-type", "application/octet-stream").body(buf[..n].to_vec()).send().await.map_err(|e| e.to_string())?).await
            .map_err(|x| { format!("올리다 멈춤: {x}") })?;
        off += n as u64;
    }
    json_ok(e.req(reqwest::Method::POST, &format!("/files/{id}/done"), project).send().await.map_err(|e| e.to_string())?).await.map_err(|x| { x })?;
    Ok(id)
}

/// 폴더 하나 맞추기 — 결과는 st 에 계속 적음 (화면이 1초마다 읽음)
pub async fn sync_folder(db: &Db, e: &Eng, st: &Mutex<Status>, id: i64, root: &str, project: &str) {
    let rootp = Path::new(root);
    { let mut s = st.lock().unwrap(); s.folder = root.to_string(); }
    if !rootp.is_dir() { st.lock().unwrap().errors.push(format!("폴더가 없습니다: {root}")); return; }
    let rp = root.to_string();
    let seen: Vec<(String, std::path::PathBuf, &'static str, u64, i64)> = tokio::task::spawn_blocking(move || {
        walkdir::WalkDir::new(&rp).max_depth(12).follow_links(false).into_iter().filter_entry(|d| !d.file_name().to_str().map(|n| n.starts_with('.') || n.starts_with("~$")).unwrap_or(false))
            .filter_map(|d| d.ok()).filter(|d| d.file_type().is_file())
            .filter_map(|d| { let k = kind_of(d.path())?; let m = d.metadata().ok()?;
                let mt = m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|x| x.as_secs() as i64).unwrap_or(0);
                let rel = d.path().strip_prefix(&rp).ok()?.to_string_lossy().replace('\\', "/");
                Some((rel, d.path().to_path_buf(), k, m.len(), mt)) }).collect()
    }).await.unwrap_or_default();
    let old: std::collections::HashMap<String, FileRow> = db.files(id).into_iter().map(|f| (f.rel.clone(), f)).collect();
    let (have_d, have_s) = (ids(e, "/files", project).await, ids(e, "/survey", project).await);
    { let mut s = st.lock().unwrap(); s.total += seen.len(); }
    let now: HashSet<&str> = seen.iter().map(|x| x.0.as_str()).collect();
    for (rel, f) in &old { if !now.contains(rel.as_str()) { remove(e, f, project).await; db.del_file(id, rel); st.lock().unwrap().removed += 1; } }
    for (rel, p, k, size, mt) in seen {
        { st.lock().unwrap().current = rel.clone(); }
        let alive = |f: &FileRow| if f.kind == "sv" { have_s.contains(&f.eid) } else { have_d.contains(&f.eid) };
        match old.get(&rel) {
            Some(f) if f.size == size as i64 && f.mtime == mt && alive(f) => { st.lock().unwrap().skipped += 1; }
            o => {
                if let Some(f) = o { if alive(f) { remove(e, f, project).await; } }
                match import(e, &p, k, size, mt, project).await {
                    Ok(eid) => { db.put_file(id, &FileRow { rel: rel.clone(), size: size as i64, mtime: mt, kind: k.into(), eid });
                        let mut s = st.lock().unwrap(); if o.is_some() { s.updated += 1 } else { s.added += 1 } }
                    Err(x) => st.lock().unwrap().errors.push(format!("{rel}: {x}")),
                }
            }
        }
        st.lock().unwrap().done += 1;
    }
    db.synced(id);
}
