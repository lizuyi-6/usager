//! 系统托盘、全局热键与窗口关闭行为。

use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{Emitter, Manager};

/// 点击穿透状态(全局,供热键和命令共享)。启动时强制 false(防上次卡死残留)。
pub(crate) static CLICK_THROUGH: AtomicBool = AtomicBool::new(false);

/// 建托盘(菜单:显示/隐藏/立即同步用量/设置/退出)+ 注册 Ctrl+Shift+P 全局热键。
/// 返回类型与 tauri setup 闭包一致(菜单构建与快捷键解析的错误类型不同,统一装 Box)。
pub(crate) fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    // ── 系统托盘 + 菜单 ──
    let show_i = tauri::menu::MenuItem::with_id(app, "tray_show", "显示窗口", true, None::<&str>)?;
    let hide_i = tauri::menu::MenuItem::with_id(app, "tray_hide", "隐藏窗口", true, None::<&str>)?;
    let pet_i = tauri::menu::MenuItem::with_id(app, "tray_pet", "显示/隐藏桌宠", true, None::<&str>)?;
    let sync_i = tauri::menu::MenuItem::with_id(app, "tray_sync", "立即同步用量", true, None::<&str>)?;
    let settings_i = tauri::menu::MenuItem::with_id(app, "tray_settings", "设置", true, None::<&str>)?;
    let quit_i = tauri::menu::MenuItem::with_id(app, "tray_quit", "退出 MyTome", true, None::<&str>)?;
    let sep = tauri::menu::PredefinedMenuItem::separator(app)?;
    let sep2 = tauri::menu::PredefinedMenuItem::separator(app)?;
    let menu = tauri::menu::MenuBuilder::new(app)
        .item(&show_i)
        .item(&hide_i)
        .item(&pet_i)
        .item(&sep)
        .item(&sync_i)
        .item(&sep2)
        .item(&settings_i)
        .item(&quit_i)
        .build()?;
    let _tray = tauri::tray::TrayIconBuilder::with_id("main")
        .icon(app.default_window_icon().cloned().expect("window icon"))
        .tooltip("MyTome · 模型额度监控")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            // 左键单击托盘图标:切换显示/隐藏
            if let tauri::tray::TrayIconEvent::Click {
                button: tauri::tray::MouseButton::Left,
                button_state: tauri::tray::MouseButtonState::Up,
                ..
            } = event
            {
                if let Some(win) = tray.app_handle().get_webview_window("widget") {
                    let _ = if win.is_visible().unwrap_or(false) { win.hide() } else { win.show() };
                }
            }
        })
        .on_menu_event(|app, event| match event.id().as_ref() {
            "tray_show" => {
                if let Some(win) = app.get_webview_window("widget") {
                    let _ = win.show();
                    let _ = win.set_focus();
                }
            }
            "tray_hide" => {
                if let Some(win) = app.get_webview_window("widget") {
                    let _ = win.hide();
                }
            }
            "tray_pet" => {
                crate::pet::toggle(app);
            }
            "tray_sync" => {
                // 后台静默同步(不弹进度窗)
                let app = app.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = crate::sync::sync_and_pull(&app).await;
                });
            }
            "tray_settings" => {
                if let Some(win) = app.get_webview_window("widget") {
                    let _ = win.show();
                    let _ = win.set_focus();
                    let _ = win.emit("open-settings", ());
                }
            }
            "tray_quit" => {
                app.exit(0);
            }
            _ => {}
        })
        .build(app)?;

    // 全局热键 Ctrl+Shift+P:切换点击穿透(开启后唯一的恢复手段)
    let app_handle = app.handle().clone();
    let gs = tauri_plugin_global_shortcut::Builder::new()
        .with_shortcut("Control+Shift+KeyP")?
        .with_handler(move |_app, _shortcut, event| {
            use tauri_plugin_global_shortcut::ShortcutState;
            if event.state() == ShortcutState::Pressed {
                let next = !CLICK_THROUGH.load(Ordering::SeqCst);
                if let Some(win) = app_handle.get_webview_window("widget") {
                    let _ = win.set_ignore_cursor_events(next);
                    CLICK_THROUGH.store(next, Ordering::SeqCst);
                }
            }
        })
        .build();
    app.handle().plugin(gs)?;
    Ok(())
}

/// 拦截窗口关闭:close_to_tray=true 时隐藏而非退出(缩到托盘),
/// 首次给一个提示让用户知道程序还在后台。
pub(crate) fn on_window_event(window: &tauri::Window, event: &tauri::WindowEvent) {
    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
        let s = crate::store::settings::load();
        if s.close_to_tray {
            api.prevent_close();
            let _ = window.hide();
            // 首次提示:emit 事件给前端弹 toast(避免引入 notification 插件依赖)
            if !s.tray_hint_shown {
                let _ = window.app_handle().emit("tray-hint", ());
                let mut s2 = s;
                s2.tray_hint_shown = true;
                let _ = crate::store::settings::save(&s2);
            }
        }
        // close_to_tray=false:不拦截,正常退出
    }
}
