// Windows 에서 검은 콘솔 창이 뜨지 않게
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    tunnel_app_lib::run()
}
