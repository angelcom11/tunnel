//! 🔄 모듈 업데이트 (PC 판) — 켤 때 GitHub 의 모듈 목록(public/static/tunnel/modules.json)과 이 PC 의 화면(www)·도면 엔진(engine/conv) 파일을 비교해
//! 바뀐 파일만 받아 바꿈. 목록의 shell(Rust 뼈대·Rust 가속·파이썬 꾸러미 판)이 다르면 모듈만 바꿀 수 없으므로 바꾸지 않고 '새 설치 파일 필요'로 알림.
//! 받은 파일은 sha256(줄 끝 LF 로 맞춤 — scripts/modules.py 와 같은 규칙)이 목록과 같아야만 바꿈. 바꾸기 전 파일은 data/update/bak 에 두고,
//! 바꾼 뒤 엔진이 안 켜지면 rollback() 으로 되돌림. 인터넷이 없으면 그냥 지금 파일로 시작.
//! 끄기: TUNNEL_UPDATE=0 · 시험: TUNNEL_UPDATE_URL=<목록 주소> (파일은 같은 곳의 저장소 경로 public/… · tunnel-conv/…)
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};

pub const DEFAULT_URL: &str = "https://raw.githubusercontent.com/angelcom11/tunnel/main/public/static/tunnel/modules.json";

#[derive(Debug, Default, Clone, serde::Serialize)]
pub struct Report {
    pub state: String,              // skip · offline · latest · updated · setup · fail
    pub text: String,               // 사람이 읽는 한 줄
    pub changed: Vec<(String, String, String)>,   // (파일, 하는 일, 묶음)
}

pub fn nhash(b: &[u8]) -> String {
    let mut v = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() { if b[i] == b'\r' && i + 1 < b.len() && b[i + 1] == b'\n' { i += 1; continue; } v.push(b[i]); i += 1; }
    let d = Sha256::digest(&v);
    d.iter().map(|x| format!("{x:02x}")).collect()
}

/// 목록 키 → (이 PC 경로, 저장소 경로)
fn map(key: &str, www: &Path, engine: &Path) -> Option<(PathBuf, String)> {
    if key.contains("..") || key.contains('\\') { return None; }
    if let Some(r) = key.strip_prefix("www/") { return Some((www.join(r), format!("public/{r}"))); }
    if let Some(r) = key.strip_prefix("conv/") { if r.contains('/') { return None; } return Some((engine.join("conv").join(r), format!("tunnel-conv/{r}"))); }
    None
}

fn manifest_path(www: &Path) -> PathBuf { www.join("static").join("tunnel").join("modules.json") }

/// note(글자) 는 진행 상황을 화면에 보여 주는 함수
pub async fn run(www: &Path, engine: &Path, data: &Path, mut note: impl FnMut(&str)) -> Report {
    if std::env::var("TUNNEL_UPDATE").map(|v| v == "0").unwrap_or(false) { return Report { state: "skip".into(), text: "업데이트 확인을 껐습니다 (TUNNEL_UPDATE=0)".into(), ..Default::default() }; }
    let url = std::env::var("TUNNEL_UPDATE_URL").unwrap_or_else(|_| DEFAULT_URL.into());
    let base = url.rsplit_once("public/static/tunnel/modules.json").map(|(b, _)| b.to_string()).unwrap_or_default();
    note("🔄 모듈 업데이트 확인 중…");
    let local: Value = std::fs::read(manifest_path(www)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(Value::Null);
    let cl = match reqwest::Client::builder().user_agent(concat!("tunnel-desktop/", env!("CARGO_PKG_VERSION"))).timeout(std::time::Duration::from_secs(20)).build() { Ok(c) => c, Err(e) => return fail(format!("{e}")) };
    let remote_b = match cl.get(&url).timeout(std::time::Duration::from_secs(8)).send().await { Ok(r) if r.status().is_success() => r.bytes().await.ok(), _ => None };
    let Some(remote_b) = remote_b else { return Report { state: "offline".into(), text: "업데이트를 확인하지 못했습니다 (인터넷 연결 없음) — 지금 파일로 시작합니다".into(), ..Default::default() } };
    let remote: Value = match serde_json::from_slice(&remote_b) { Ok(v) => v, Err(_) => return fail("모듈 목록을 읽지 못했습니다".into()) };
    let Some(files) = remote.get("files").and_then(|f| f.as_object()) else { return fail("모듈 목록에 파일이 없습니다".into()) };
    if local.get("shell").is_some() && local.get("shell") != remote.get("shell") {
        return Report { state: "setup".into(), text: format!("프로그램 본체(Rust·파이썬 꾸러미)가 바뀐 새 판{}이 있습니다 — 모듈만 바꿀 수 없어 새 설치 파일이 필요합니다 (GitHub 릴리스 tunnel-pc-…-setup.exe)",
            remote.get("version").and_then(|v| v.as_str()).map(|v| format!(" {v}")).unwrap_or_default()), ..Default::default() };
    }
    // 바뀐 파일 고르기
    let mut todo = vec![];
    for (k, v) in files {
        let Some((dst, src)) = map(k, www, engine) else { continue };
        let want = v.get(0).and_then(|x| x.as_str()).unwrap_or("").to_string();
        let have = std::fs::read(&dst).map(|b| nhash(&b)).unwrap_or_default();
        if want.len() == 64 && have != want {
            todo.push((k.clone(), dst, src, want, v.get(1).and_then(|x| x.as_str()).unwrap_or("").to_string(), v.get(2).and_then(|x| x.as_str()).unwrap_or("").to_string()));
        }
    }
    if todo.is_empty() {
        if local != remote { let _ = std::fs::write(manifest_path(www), &remote_b); }
        return Report { state: "latest".into(), text: "모듈이 최신입니다".into(), ..Default::default() };
    }
    // 받기 → 검사 (하나라도 틀리면 아무것도 안 바꿈)
    let up = data.join("update"); let new = up.join("new"); let bak = up.join("bak");
    let _ = std::fs::remove_dir_all(&new); let _ = std::fs::remove_dir_all(&bak);
    let mut got = vec![];
    for (n, (k, _, src, want, part, _)) in todo.iter().enumerate() {
        note(&format!("🔄 모듈 업데이트 {}/{} 받는 중 — {}", n + 1, todo.len(), if part.is_empty() { k.as_str() } else { part.as_str() }));
        let b = match cl.get(format!("{base}{src}")).send().await { Ok(r) if r.status().is_success() => r.bytes().await.ok(), _ => None };
        let Some(b) = b else { return fail(format!("{k} 을(를) 받지 못했습니다 — 다음에 켤 때 다시 확인합니다")) };
        if nhash(&b) != *want { return fail(format!("{k} 검사값이 목록과 달라 바꾸지 않았습니다 (GitHub 이 아직 바뀌는 중일 수 있음) — 다음에 켤 때 다시")) }
        let p = new.join(k); if let Some(d) = p.parent() { let _ = std::fs::create_dir_all(d); }
        if std::fs::write(&p, &b).is_err() { return fail("받은 파일을 저장하지 못했습니다".into()) }
        got.push(p);
    }
    // 바꾸기 (예전 것은 bak 으로)
    note(&format!("🔄 모듈 {}개 바꾸는 중…", todo.len()));
    for ((k, dst, _, _, _, _), p) in todo.iter().zip(&got) {
        if dst.exists() { let b = bak.join(k); if let Some(d) = b.parent() { let _ = std::fs::create_dir_all(d); } let _ = std::fs::copy(dst, &b); }
        if let Some(d) = dst.parent() { let _ = std::fs::create_dir_all(d); }
        if let Err(e) = std::fs::copy(p, dst) { rollback(www, engine, data); return fail(format!("{k} 을(를) 바꾸지 못했습니다: {e} — 되돌렸습니다")); }
    }
    let mp = manifest_path(www); if mp.exists() { let b = bak.join("www/static/tunnel/modules.json"); if let Some(d) = b.parent() { let _ = std::fs::create_dir_all(d); } let _ = std::fs::copy(&mp, b); }
    let _ = std::fs::write(&mp, &remote_b);
    let _ = std::fs::remove_dir_all(&new);
    let changed: Vec<(String, String, String)> = todo.iter().map(|(k, _, _, _, p, g)| (k.clone(), p.clone(), g.clone())).collect();
    let r = Report { state: "updated".into(), text: format!("✅ 모듈 {}개를 업데이트했습니다", changed.len()), changed };
    let _ = std::fs::write(up.join("last.json"), serde_json::to_vec_pretty(&serde_json::json!({ "at": std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0), "report": r })).unwrap_or_default());
    r
}

fn fail(t: String) -> Report { Report { state: "fail".into(), text: format!("⚠️ 업데이트하지 못했습니다 — {t}"), ..Default::default() } }

/// 바로 전에 바꾼 파일을 되돌림 (data/update/bak → 제자리)
pub fn rollback(www: &Path, engine: &Path, data: &Path) -> usize {
    let bak = data.join("update").join("bak"); let mut n = 0;
    for e in walkdir::WalkDir::new(&bak).into_iter().flatten().filter(|e| e.file_type().is_file()) {
        let Ok(r) = e.path().strip_prefix(&bak) else { continue };
        let k = r.to_string_lossy().replace('\\', "/");
        if let Some((dst, _)) = map(&k, www, engine) { if std::fs::copy(e.path(), &dst).is_ok() { n += 1; } }
    }
    let _ = std::fs::remove_dir_all(&bak);
    n
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn crlf_same() { assert_eq!(nhash(b"a\r\nb\n"), nhash(b"a\nb\n")); assert_eq!(nhash(b"").len(), 64); }
    #[test]
    fn map_safe() {
        let (w, e) = (Path::new("/w"), Path::new("/e"));
        assert!(map("www/../x", w, e).is_none()); assert!(map("conv/a/b.py", w, e).is_none()); assert!(map("etc/x", w, e).is_none());
        assert_eq!(map("conv/server.py", w, e).unwrap().1, "tunnel-conv/server.py");
        assert_eq!(map("www/static/tunnel/app.js", w, e).unwrap().1, "public/static/tunnel/app.js");
    }
}
