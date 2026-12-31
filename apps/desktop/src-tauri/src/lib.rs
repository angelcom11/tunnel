//! 💻 터널관리 PC (자체실행판) — Rust 뼈대 + 프로그램 안 파이썬 도면 엔진 + 서버판과 같은 화면
//! 🪟 닫기(✕): "프로그램을 종료하시겠습니까?" — 종료 · 트레이로 이동 · 취소. 창은 화면(closebox.js)이 띄우고 고른 단추는 PC 안 주소 /api/desktop/window 로 옴
//!    화면이 아직 없거나(시작 중) 답이 없으면 1.5초 뒤 Windows 기본 질문 창으로 같은 세 단추
//! 🔔 트레이: 아이콘을 누르면 다시 열기 · 오른쪽 단추 메뉴 = 열기 / 종료
pub mod core;

#[cfg(feature = "gui")]
pub fn run() {
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
    use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};
    static QUIT: AtomicBool = AtomicBool::new(false);    // 종료를 골랐음 — 닫기를 더 막지 않음
    static ASKED: AtomicBool = AtomicBool::new(false);   // 화면이 닫기 창을 띄웠다고 알려 옴

    fn show(h: &AppHandle) { if let Some(w) = h.get_webview_window("main") { let _ = w.show(); let _ = w.unminimize(); let _ = w.set_focus(); } }
    fn act(h: &AppHandle, a: &str) {
        match a {
            "exit" => { QUIT.store(true, Ordering::SeqCst); h.exit(0); }
            "tray" => { if let Some(w) = h.get_webview_window("main") { let _ = w.hide(); } }
            "shown" => ASKED.store(true, Ordering::SeqCst),
            _ => {}
        }
    }
    fn ask(h: &AppHandle) {
        ASKED.store(false, Ordering::SeqCst);
        if let Some(w) = h.get_webview_window("main") { let _ = w.eval("window.TunnelDesk && window.TunnelDesk.askClose()"); }
        let h = h.clone();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(1500));
            if ASKED.load(Ordering::SeqCst) { return; }
            let r = rfd::MessageDialog::new().set_title("터널관리 PC").set_description("프로그램을 종료하시겠습니까?")
                .set_level(rfd::MessageLevel::Info).set_buttons(rfd::MessageButtons::YesNoCancelCustom("종료".into(), "트레이로 이동".into(), "취소".into())).show();
            match r { rfd::MessageDialogResult::Custom(t) if t == "종료" => act(&h, "exit"), rfd::MessageDialogResult::Custom(t) if t == "트레이로 이동" => act(&h, "tray"),
                rfd::MessageDialogResult::Yes => act(&h, "exit"), rfd::MessageDialogResult::No => act(&h, "tray"), _ => {} }
        });
    }

    let rt = tokio::runtime::Runtime::new().expect("tokio");
    tauri::Builder::default()
        .on_window_event(|w, e| { if let WindowEvent::CloseRequested { api, .. } = e { if !QUIT.load(Ordering::SeqCst) { api.prevent_close(); ask(w.app_handle()); } } })
        .setup(move |app| {
            let res = app.path().resource_dir()?;
            let data = std::env::var_os("TUNNEL_DATA").map(Into::into).unwrap_or(app.path().app_local_data_dir()?);
            let picker: core::api::Picker = Arc::new(|| rfd::FileDialog::new().set_title("도면 폴더 연결 — 폴더를 고르세요").pick_folder().map(|p| p.to_string_lossy().to_string()));
            let hw = app.handle().clone();
            let win: core::api::WinCb = Arc::new(move |a: &str| { let h = hw.clone(); let a = a.to_string(); let _ = hw.run_on_main_thread(move || act(&h, &a)); });
            let cfg = core::Cfg { www: res.join("www"), engine: res.join("engine"), data: data.clone(), port: 0, picker: Some(picker), win: Some(win) };
            let w = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into())).title("터널관리 PC").inner_size(1600.0, 960.0).min_inner_size(900.0, 600.0).maximized(true).build()?;
            // 🔔 트레이
            let open = MenuItem::with_id(app, "open", "터널관리 PC 열기", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "종료", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &quit])?;
            let mut tb = TrayIconBuilder::with_id("main").tooltip("터널관리 PC").menu(&menu).show_menu_on_left_click(false)
                .on_menu_event(|h, e| match e.id.as_ref() { "open" => show(h), "quit" => act(h, "exit"), _ => {} })
                .on_tray_icon_event(|t, e| { if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e { show(t.app_handle()); } });
            if let Some(ic) = app.default_window_icon() { tb = tb.icon(ic.clone()); }
            tb.build(app)?;
            let h = app.handle().clone();
            rt.spawn(async move {
                // 🔄 켤 때 모듈 업데이트 확인 → 진행·결과를 시작 화면에 보여 줌 (바뀐 부분 자세히는 화면(updcheck.js)이 다시 보여 줌)
                let w2 = w.clone();
                let note = move |t: &str| { let _ = w2.eval(&format!("document.getElementById('st').textContent = {}", serde_json::to_string(t).unwrap_or_default())); };
                let (res, rep) = core::start_updated(cfg, true, note).await;
                let list = rep.changed.iter().take(12).map(|(k, p, _)| if p.is_empty() { k.clone() } else { p.clone() }).collect::<Vec<_>>();
                let more = rep.changed.len().saturating_sub(list.len());
                let _ = w.eval(&format!("window.UPD && window.UPD({}, {}, {}, {})", serde_json::to_string(&rep.state).unwrap_or_default(), serde_json::to_string(&rep.text).unwrap_or_default(), serde_json::to_string(&list).unwrap_or_default(), more));
                let wait = match rep.state.as_str() { "updated" => 1800, "setup" | "fail" | "rollback" => 5000, "offline" => 1200, _ => 0 };
                if wait > 0 { tokio::time::sleep(std::time::Duration::from_millis(wait)).await; }
                match res {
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
