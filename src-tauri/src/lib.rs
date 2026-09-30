//! MyTome 桌面悬浮窗:模型额度 / 套餐 / 用量监控。
//!
//! 模块划分:
//! - commands:Tauri 命令(invoke_handler 注册入口)
//! - sync:vibe-usage sync 子进程执行与互斥
//! - poller:后台轮询(额度 / 套餐 / 用量)
//! - tray:系统托盘、全局热键、窗口关闭行为
//! - quota:各厂商 API 查询(zhipu/kimi/minimax/huoshan/vibeusage)
//! - store:本地存储(keyring 凭据 / settings.json / SQLite 快照)

mod commands;
mod pet;
mod poller;
mod quota;
mod store;
mod sync;
mod tray;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    if let Err(e) = store::db::purge_old() {
        eprintln!("[db] purge_old failed: {e}");
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .setup(|app| {
            let s = store::settings::load();
            poller::spawn_poller(app.handle().clone());
            poller::spawn_usage_poller(app.handle().clone());
            // 启动时强制关闭点击穿透(防上次卡死状态残留)
            if let Some(win) = app.get_webview_window("widget") {
                let _ = win.set_ignore_cursor_events(false);
                // 恢复上次的窗口尺寸(若有持久化记录)
                if let Some(size) = s.window_sizes.get(&s.last_mode) {
                    if size.w >= 100 && size.h >= 60 {
                        let _ = win.set_size(tauri::LogicalSize::new(size.w, size.h));
                    }
                }
            }
            tray::CLICK_THROUGH.store(false, std::sync::atomic::Ordering::SeqCst);
            tray::setup(app)?;
            // 桌宠:随应用启动显示(设置里可关)
            if s.pet_enabled {
                if let Err(e) = pet::show(app.handle()) {
                    eprintln!("[pet] show failed: {e}");
                }
            }
            Ok(())
        })
        // 拦截窗口关闭:close_to_tray=true 时缩到托盘而非退出
        .on_window_event(tray::on_window_event)
        .invoke_handler(tauri::generate_handler![
            commands::get_quota,
            commands::get_personal_plan,
            commands::get_usage,
            commands::sync_usage,
            commands::set_provider_key,
            commands::set_huoshan_credential,
            commands::clear_provider_key,
            commands::get_settings,
            commands::set_settings,
            commands::get_history,
            commands::get_cached_quotas,
            commands::set_pet_visible,
            commands::save_pet_position,
            commands::set_always_on_top,
            commands::toggle_click_through,
            commands::set_autostart,
            commands::save_window_size
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
