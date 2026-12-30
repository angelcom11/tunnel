//! 터널관리 앱 껍데기 — 화면은 서버(웹)와 같은 것을 씀. 앱 쪽 기능(파일 접근 등)은 열지 않음(보안: 원격 화면에 권한 없음)
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("터널관리 앱을 시작하지 못했습니다");
}
