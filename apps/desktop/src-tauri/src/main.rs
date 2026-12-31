// 💻 터널관리 PC — 그냥 켜면 창(켤 때 🔄 모듈 업데이트 확인) · `--headless --www DIR --engine DIR --data DIR [--port N]` 이면 창 없이 주소만 (시험·CI, TUNNEL_UPDATE_URL 을 주면 업데이트도 시험)
#![cfg_attr(all(not(debug_assertions), feature = "gui"), windows_subsystem = "windows")]
use tunnel_desktop_lib::core;

fn arg(k: &str) -> Option<String> { let a: Vec<String> = std::env::args().collect(); a.iter().position(|x| x == k).and_then(|i| a.get(i + 1).cloned()) }

fn main() {
    if std::env::args().any(|a| a == "--headless") || cfg!(not(feature = "gui")) {
        let here = std::env::current_exe().ok().and_then(|p| p.parent().map(|d| d.to_path_buf())).unwrap_or_default();
        let cfg = core::Cfg { www: arg("--www").map(Into::into).unwrap_or(here.join("www")), engine: arg("--engine").map(Into::into).unwrap_or(here.join("engine")),
            data: arg("--data").map(Into::into).unwrap_or(here.join("data")), port: arg("--port").and_then(|p| p.parse().ok()).unwrap_or(0), picker: None,
            win: Some(std::sync::Arc::new(|a: &str| println!("WINDOW {a}"))) };   // 창 없는 판: 닫기 창 단추는 기록만 (시험용)
        let rt = tokio::runtime::Runtime::new().expect("tokio");
        rt.block_on(async move {
            let check = std::env::var_os("TUNNEL_UPDATE_URL").is_some();   // 창 없는 판(시험·CI)은 주소를 줄 때만 업데이트 확인
            let (res, rep) = core::start_updated(cfg, check, |t| eprintln!("{t}")).await;
            if check { println!("UPDATE {} {} {}", rep.state, rep.changed.len(), rep.text); }
            match res {
                Ok(mut r) => { println!("READY http://127.0.0.1:{}/tunnel", r.port); let _ = tokio::signal::ctrl_c().await; let _ = r.engine.child.kill().await; }
                Err(e) => { eprintln!("ERROR {e}"); std::process::exit(2); }
            }
        });
        return;
    }
    #[cfg(feature = "gui")]
    tunnel_desktop_lib::run();
}
