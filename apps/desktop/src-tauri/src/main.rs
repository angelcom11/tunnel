// 💻 터널관리 PC — 그냥 켜면 창 · `--headless --www DIR --engine DIR --data DIR [--port N]` 이면 창 없이 주소만 (시험·CI)
#![cfg_attr(all(not(debug_assertions), feature = "gui"), windows_subsystem = "windows")]
use tunnel_desktop_lib::core;

fn arg(k: &str) -> Option<String> { let a: Vec<String> = std::env::args().collect(); a.iter().position(|x| x == k).and_then(|i| a.get(i + 1).cloned()) }

fn main() {
    if std::env::args().any(|a| a == "--headless") || cfg!(not(feature = "gui")) {
        let here = std::env::current_exe().ok().and_then(|p| p.parent().map(|d| d.to_path_buf())).unwrap_or_default();
        let cfg = core::Cfg { www: arg("--www").map(Into::into).unwrap_or(here.join("www")), engine: arg("--engine").map(Into::into).unwrap_or(here.join("engine")),
            data: arg("--data").map(Into::into).unwrap_or(here.join("data")), port: arg("--port").and_then(|p| p.parse().ok()).unwrap_or(0), picker: None };
        let rt = tokio::runtime::Runtime::new().expect("tokio");
        rt.block_on(async move {
            match core::start(cfg).await {
                Ok(mut r) => { println!("READY http://127.0.0.1:{}/tunnel", r.port); let _ = tokio::signal::ctrl_c().await; let _ = r.engine.child.kill().await; }
                Err(e) => { eprintln!("ERROR {e}"); std::process::exit(2); }
            }
        });
        return;
    }
    #[cfg(feature = "gui")]
    tunnel_desktop_lib::run();
}
