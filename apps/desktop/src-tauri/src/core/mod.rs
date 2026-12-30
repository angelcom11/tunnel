//! 💻 터널관리 PC 뼈대 — 도면 엔진 띄우기 → 자체 DB 열기 → 127.0.0.1 빈 포트에 화면·API 열기
pub mod api;
pub mod db;
pub mod engine;
pub mod sync;

use std::path::PathBuf;
use std::sync::{Arc, Mutex};

pub struct Cfg { pub www: PathBuf, pub engine: PathBuf, pub data: PathBuf, pub port: u16, pub picker: Option<api::Picker> }
pub struct Running { pub port: u16, pub app: Arc<api::App>, pub engine: engine::Engine }

pub const VERSION: &str = env!("CARGO_PKG_VERSION");

pub async fn start(c: Cfg) -> Result<Running, String> {
    std::fs::create_dir_all(&c.data).map_err(|e| format!("데이터 폴더를 못 만들었습니다 ({}): {e}", c.data.display()))?;
    if !c.www.join("tunnel.html").exists() { return Err(format!("화면 파일이 없습니다: {}", c.www.display())); }
    let db = db::Db::open(&c.data.join("tunnel.db")).map_err(|e| format!("DB 를 열지 못했습니다: {e}"))?;
    let eng = engine::start(&c.engine, &c.data).await?;
    let l = tokio::net::TcpListener::bind(("127.0.0.1", c.port)).await.map_err(|e| format!("주소를 열지 못했습니다: {e}"))?;
    let port = l.local_addr().map_err(|e| e.to_string())?.port();
    let http = reqwest::Client::builder().no_proxy().pool_max_idle_per_host(16).build().map_err(|e| e.to_string())?;
    let app = Arc::new(api::App {
        db, eng: sync::Eng { base: format!("http://127.0.0.1:{}", eng.port), http }, www: c.www, port, version: VERSION.into(),
        sync: Mutex::new(Default::default()), syncing: tokio::sync::Mutex::new(()), picker: c.picker,
        web: reqwest::Client::builder().user_agent(concat!("tunnel-desktop/", env!("CARGO_PKG_VERSION"))).build().map_err(|e| e.to_string())?,
    });
    let r = api::router(app.clone());
    tokio::spawn(async move { let _ = axum::serve(l, r).await; });
    if !app.db.folders().is_empty() { api::start_sync(app.clone(), None); }   // 켤 때 연결한 폴더를 한 번 맞춤 (바뀐 것만)
    Ok(Running { port, app, engine: eng })
}
