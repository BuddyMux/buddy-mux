// BuddyMux 桌面 APP 进程入口
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    buddymux_lib::run()
}
