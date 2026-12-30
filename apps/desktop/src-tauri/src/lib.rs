//! 💻 터널관리 PC (자체실행판) — Rust 뼈대 + 프로그램 안 파이썬 도면 엔진 + 서버판과 같은 화면
pub mod core;

#[cfg(feature = "gui")]
pub fn run() {
    use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
    let rt = tokio::runtime::Runtime::new().expect("tokio");
    tauri::Builder::default()
        .setup(move |app| {
            let res = app.path().resource_dir()?;
            let data = std::env::var_os("TUNNEL_DATA").map(Into::into).unwrap_or(app.path().app_local_data_dir()?);
            let picker: core::api::Picker = std::sync::Arc::new(|| rfd::FileDialog::new().set_title("도면 폴더 연결 — 폴더를 고르세요").pick_folder().map(|p| p.to_string_lossy().to_string()));
            let cfg = core::Cfg { www: res.join("www"), engine: res.join("engine"), data: data.clone(), port: 0, picker: Some(picker) };
            let w = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into())).title("터널관리 PC").inner_size(1600.0, 960.0).min_inner_size(900.0, 600.0).maximized(true).build()?;
            let h = app.handle().clone();
            rt.spawn(async move {
                match core::start(cfg).await {
                    Ok(r) => { let u = format!("http://127.0.0.1:{}/tunnel", r.port);
                        let _ = w.navigate(u.parse().unwrap());
                        h.manage(std::sync::Mutex::new(Some(r))); }
                    Err(e) => { let msg = serde_json::to_string(&e).unwrap_or_default();
                        let _ = w.eval(&format!("document.getElementById('st').textContent = '⚠️ 시작하지 못했습니다: ' + {msg}; document.body.classList.add('err')")); }
                }
            });
            std::mem::forget(rt);   // 앱이 끝날 때까지 살림
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("터널관리 PC 를 시작하지 못했습니다")
        .run(|h, e| { if let tauri::RunEvent::Exit = e {
            if let Some(m) = h.try_state::<std::sync::Mutex<Option<core::Running>>>() { if let Some(mut r) = m.lock().unwrap().take() { let _ = r.engine.child.start_kill(); } }
        } });
}
