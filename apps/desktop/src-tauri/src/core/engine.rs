//! 🐍 도면 엔진(파이썬 tunnel-conv) 띄우기 — 프로그램 안에 든 파이썬(engine/python)으로 127.0.0.1 빈 포트에 엶
//! 엔진은 이 앱이 꺼지면 같이 꺼짐 — Windows 는 Job Object(앱이 강제로 꺼져도 엔진·처리 프로세스 모두 즉시), 그 밖은 TUNNEL_PARENT_PID 확인 · 기록은 data/engine.log
use std::path::{Path, PathBuf};
use std::process::Stdio;
use tokio::process::{Child, Command};

pub struct Engine { pub port: u16, pub child: Child }

pub fn free_port() -> u16 { std::net::TcpListener::bind("127.0.0.1:0").and_then(|l| l.local_addr()).map(|a| a.port()).unwrap_or(18790) }

fn python(engine: &Path) -> PathBuf {
    if let Ok(p) = std::env::var("TUNNEL_PY") { return p.into(); }
    let w = engine.join("python").join("python.exe");
    if w.exists() { return w; }
    let u = engine.join("python").join("bin").join("python3");
    if u.exists() { return u; }
    "python3".into()
}

pub async fn start(engine: &Path, data: &Path) -> Result<Engine, String> {
    let port = free_port();
    let edata = data.join("engine");
    std::fs::create_dir_all(&edata).map_err(|e| format!("데이터 폴더를 못 만들었습니다: {e}"))?;
    let log = std::fs::OpenOptions::new().create(true).append(true).open(data.join("engine.log")).map_err(|e| e.to_string())?;
    let conv = engine.join("conv");
    let mut path = std::env::var_os("PATH").unwrap_or_default();
    let ldwg = engine.join("libredwg");
    if ldwg.is_dir() { let mut v = vec![ldwg]; v.extend(std::env::split_paths(&path)); path = std::env::join_paths(v).unwrap_or(path); }
    let mut cmd = Command::new(python(engine));
    cmd.arg("-X").arg("utf8").arg(conv.join("desktop_engine.py")).current_dir(&conv)
        .env("DATA_DIR", &edata).env("HOST", "127.0.0.1").env("PORT", port.to_string()).env("PATH", path)
        .env("TUNNEL_PARENT_PID", std::process::id().to_string()).env("PYTHONUTF8", "1").env("PYTHONIOENCODING", "utf-8")
        .env("MAX_TOTAL_MB", std::env::var("MAX_TOTAL_MB").unwrap_or_else(|_| "200000".into()))   // PC 판: 저장공간 한도는 디스크가 정함
        .env("MAX_FILE_MB", std::env::var("MAX_FILE_MB").unwrap_or_else(|_| "4000".into()))
        .stdin(Stdio::null()).stdout(log.try_clone().map_err(|e| e.to_string())?).stderr(log).kill_on_drop(true);
    #[cfg(windows)]
    { cmd.creation_flags(0x0800_0000); }   // CREATE_NO_WINDOW — 검은 창 안 뜸
    let mut child = cmd.spawn().map_err(|e| format!("도면 엔진을 띄우지 못했습니다: {e}"))?;
    #[cfg(windows)]
    tie_to_app(&child);
    let url = format!("http://127.0.0.1:{port}/healthz");
    let cl = reqwest::Client::new();
    for _ in 0..240 {   // 최대 60초 (처음 켤 때 파이썬 모듈 읽기)
        if let Ok(Some(st)) = child.try_wait() { return Err(format!("도면 엔진이 바로 꺼졌습니다 (코드 {st}) — {}", data.join("engine.log").display())); }
        if let Ok(r) = cl.get(&url).timeout(std::time::Duration::from_millis(500)).send().await { if r.status().is_success() { return Ok(Engine { port, child }); } }
        tokio::time::sleep(std::time::Duration::from_millis(250)).await;
    }
    let _ = child.kill().await;
    Err("도면 엔진이 60초 안에 켜지지 않았습니다".into())
}


/// Windows: 엔진을 "앱과 함께 끝나는" Job 에 넣음 — 엔진이 띄우는 처리 프로세스도 같은 Job 에 들어감.
/// Job 핸들은 일부러 닫지 않음: 앱 프로세스가 어떻게 끝나든 OS 가 핸들을 닫고, 그때 Job 안 프로세스를 모두 끝냄.
#[cfg(windows)]
fn tie_to_app(child: &Child) {
    use windows_sys::Win32::System::JobObjects::*;
    let Some(h) = child.raw_handle() else { return };
    unsafe {
        let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if job.is_null() { return; }
        let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        SetInformationJobObject(job, JobObjectExtendedLimitInformation, &info as *const _ as *const core::ffi::c_void,
            std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32);
        AssignProcessToJobObject(job, h as _);
    }
}
