mod quota;
mod store;

use quota::SubscriptionQuota;
use quota::vibeusage::UsageSummary;
use store::db::HistoryPoint;
use store::settings::Settings;
use tauri::{Emitter, Manager, WebviewWindow};
use tokio::io::{AsyncBufReadExt, BufReader};
/// sync 运行结果(返回给前端)。
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct SyncResult {
    success: bool,
    exit_code: Option<i32>,
    last_line: String,
    error: String,
}

/// sync 互斥锁:防止手动刷新与定时上传同时跑两个 vibe-usage sync。
static SYNC_RUNNING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// 保存某厂商的 api key(加密存 keyring)。空串=删除。
#[tauri::command]
fn set_provider_key(provider: String, api_key: String) -> Result<(), String> {
    store::keyring::set_key(&provider, &api_key).map_err(|e| e.to_string())
}

/// 清除某厂商的 api key 且从 providers 列表移除。一步完成,不再依赖前端协调。
#[tauri::command]
fn clear_provider_key(app: tauri::AppHandle, provider: String) -> Result<(), String> {
    store::keyring::delete_key(&provider).map_err(|e| e.to_string())?;
    let mut s = store::settings::load();
    s.providers.retain(|p| p != &provider);
    store::settings::save(&s).map_err(|e| e.to_string())?;
    let _ = app.emit("settings-changed", ());
    Ok(())
}

/// 读取全部设置(非敏感)。
#[tauri::command]
fn get_settings() -> Settings {
    store::settings::load()
}

/// 保存全部设置(非敏感)。保存后 emit 通知轮询任务应用新间隔。
#[tauri::command]
fn set_settings(app: tauri::AppHandle, settings: Settings) -> Result<(), String> {
    match store::settings::save(&settings) {
        Ok(()) => {
            let _ = app.emit("settings-changed", ());
            Ok(())
        }
        Err(e) => {
            eprintln!("[set_settings] save FAILED: path={:?} err={}", store::settings::settings_path_debug(), e);
            Err(e.to_string())
        }
    }
}

/// 查询某厂商额度 —— 自动从 keyring 取 key。成功后存快照。
async fn query_provider(provider: &str) -> SubscriptionQuota {
    let key = match store::keyring::get_key(provider) {
        Ok(Some(k)) => k,
        Ok(None) => return SubscriptionQuota::not_found(provider),
        Err(e) => {
            let mut q = SubscriptionQuota::not_found(provider);
            q.error = Some(format!("credential store error: {e}"));
            return q;
        }
    };
    let q = match provider {
        "zhipu" => quota::zhipu::query_zhipu(&key).await,
        "kimi" => quota::kimi::query_kimi(&key).await,
        "minimax" => quota::minimax::query_minimax(&key).await,
        _ => SubscriptionQuota::not_found(provider),
    };
    if q.success && !q.tiers.is_empty() {
        if let Err(e) = store::db::insert_snapshot(provider, &q.tiers) {
            eprintln!("[db] insert_snapshot failed: {e}");
        }
    }
    q
}

/// 前端手动查询某厂商额度(也存快照)。
#[tauri::command]
async fn get_quota(provider: String) -> SubscriptionQuota {
    query_provider(&provider).await
}

/// 查询 VibeUsage 用量统计与成本预估。key 从 keyring 读(provider="vibeusage")。
/// days: 时间范围(0=全部,N=最近N天),前端时间筛选用。
#[tauri::command]
async fn get_usage(days: Option<u32>) -> UsageSummary {
    let key = match store::keyring::get_key("vibeusage") {
        Ok(Some(k)) => k,
        Ok(None) => {
            let mut s = UsageSummary::empty("vibeusage");
            s.error = Some("VibeUsage API key not configured".to_string());
            return s;
        }
        Err(e) => {
            let mut s = UsageSummary::empty("vibeusage");
            s.error = Some(format!("credential store error: {e}"));
            return s;
        }
    };
    quota::vibeusage::query_vibeusage(&key, days.unwrap_or(0)).await
}

/// 实际执行 `npx @vibe-cafe/vibe-usage sync`。
/// 逐行读取 stdout/stderr,通过 `sync-log` 事件实时推前端。
/// 调用方需保证 SYNC_RUNNING 互斥(本函数不重复加锁,避免双重释放)。
async fn run_sync(app: &tauri::AppHandle) -> SyncResult {
    // Windows 上 npx 是 .cmd 脚本,必须经 cmd /C 调用;其他平台直接 npx。
    #[cfg(windows)]
    let mut cmd = {
        // CREATE_NO_WINDOW:禁止弹出 cmd 控制台窗口(否则绿色版每 30 分钟/点同步都会闪黑窗)
        // tokio::process::Command 自带 creation_flags(继承自 std::os::windows::process::CommandExt)
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let mut c = tokio::process::Command::new("cmd");
        c.arg("/C").arg("npx").arg("@vibe-cafe/vibe-usage").arg("sync");
        c.creation_flags(CREATE_NO_WINDOW);
        c
    };
    #[cfg(not(windows))]
    let mut cmd = {
        let mut c = tokio::process::Command::new("npx");
        c.arg("@vibe-cafe/vibe-usage").arg("sync");
        c
    };
    cmd.stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .stdin(std::process::Stdio::null());

    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            return SyncResult {
                success: false,
                exit_code: None,
                last_line: String::new(),
                error: format!("无法启动 npx(可能未安装 Node.js): {e}"),
            };
        }
    };

    let _ = app.emit("sync-log", &serde_json::json!({ "line": "vibe-usage sync 已启动", "done": false }));

    // stdout/stderr 从 child 里 take 出来,各自 spawn 一个读 task,
    // 通过 mpsc channel 汇总成一行行输出(不依赖 StreamExt)。
    let stdout = child.stdout.take().expect("stdout piped");
    let stderr = child.stderr.take().expect("stderr piped");
    let (tx, mut rx) = tokio::sync::mpsc::channel::<(String, bool)>(64);

    let tx1 = tx.clone();
    tokio::spawn(async move {
        let mut reader = BufReader::new(stdout);
        let mut buf = String::new();
        loop {
            buf.clear();
            match reader.read_line(&mut buf).await {
                Ok(0) => break, // EOF
                Ok(_) => {
                    let line = buf.trim().to_string();
                    if !line.is_empty() {
                        if tx1.send((line, false)).await.is_err() { break; }
                    }
                }
                Err(_) => break,
            }
        }
    });
    let tx2 = tx.clone();
    tokio::spawn(async move {
        let mut reader = BufReader::new(stderr);
        let mut buf = String::new();
        loop {
            buf.clear();
            match reader.read_line(&mut buf).await {
                Ok(0) => break,
                Ok(_) => {
                    let line = buf.trim().to_string();
                    if !line.is_empty() {
                        if tx2.send((line, true)).await.is_err() { break; }
                    }
                }
                Err(_) => break,
            }
        }
    });
    drop(tx); // 关掉原始 tx,两个 task 的 tx 一旦结束,rx 收到 None 即退出

    let mut last_line = String::new();
    let mut had_stderr = String::new();
    while let Some((line, is_err)) = rx.recv().await {
        if is_err {
            had_stderr = line.clone();
        } else {
            last_line = line.clone();
        }
        let _ = app.emit("sync-log", &serde_json::json!({ "line": line, "done": false }));
    }

    let status = match child.wait().await {
        Ok(s) => s,
        Err(e) => {
            SYNC_RUNNING.store(false, std::sync::atomic::Ordering::SeqCst);
            return SyncResult {
                success: false,
                exit_code: None,
                last_line,
                error: format!("等待 sync 进程失败: {e}"),
            };
        }
    };
    let code = status.code();
    let success = status.success();
    if !success && !had_stderr.is_empty() && last_line.is_empty() {
        last_line = had_stderr;
    }
    SyncResult {
        success,
        exit_code: code,
        last_line,
        error: if success {
            String::new()
        } else {
            format!("sync 失败(退出码 {code:?})")
        },
    }
}

/// 手动触发:先 sync 上传,再拉远端用量。实时推 sync-log,结束后返回 sync 结果。
#[tauri::command]
async fn sync_usage(app: tauri::AppHandle) -> SyncResult {
    // 互斥:若已有 sync 在跑(手动或定时),直接返回"忙"
    if SYNC_RUNNING.swap(true, std::sync::atomic::Ordering::SeqCst) {
        return SyncResult {
            success: false,
            exit_code: None,
            last_line: String::new(),
            error: "已有同步任务在运行".to_string(),
        };
    }
    let res = run_sync(&app).await;
    // sync 成功后才拉远端并推送(失败就不覆盖现有展示)
    if res.success {
        if let Some(key) = store::keyring::get_key("vibeusage").ok().flatten() {
            let summary = quota::vibeusage::query_vibeusage(&key, 0).await;
            let _ = app.emit("usage-update", &summary);
        }
    }
    let _ = app.emit("sync-log", &serde_json::json!({ "line": "", "done": true, "success": res.success, "error": res.error.clone() }));
    SYNC_RUNNING.store(false, std::sync::atomic::Ordering::SeqCst);
    res
}

/// 查某 provider 某 tier 的历史趋势。
#[tauri::command]
fn get_history(provider: String, tier: String, limit: Option<u32>) -> Result<Vec<HistoryPoint>, String> {
    let n = limit.unwrap_or(288);
    store::db::trend(&provider, &tier, n).map_err(|e| e.to_string())
}

/// 点击穿透状态(全局,供热键和命令共享)。启动时强制 false(防上次卡死残留)。
static CLICK_THROUGH: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// 运行时切换置顶(Task #7)。window 由 Tauri 自动注入(当前窗口)。
#[tauri::command]
fn set_always_on_top(window: WebviewWindow, on: bool) -> Result<(), String> {
    window.set_always_on_top(on).map_err(|e| e.to_string())
}

/// 运行时切换点击穿透(Task #7)。记录状态供全局热键读取。
#[tauri::command]
fn toggle_click_through(window: WebviewWindow, on: bool) -> Result<(), String> {
    CLICK_THROUGH.store(on, std::sync::atomic::Ordering::SeqCst);
    window
        .set_ignore_cursor_events(on)
        .map_err(|e| e.to_string())
}

/// 开机自启切换(Task #7)。
/// disable 时若启动项不存在(从未 enable 过),auto-launch 会报 os error 2;
/// 语义上"关掉一个本来就关着的开关"应当成功,故对该错误容错。
#[tauri::command]
fn set_autostart(app: tauri::AppHandle, on: bool) -> Result<(), String> {
    use tauri_plugin_autostart::ManagerExt;
    let mgr = app.autolaunch();
    if on {
        mgr.enable().map_err(|e| e.to_string())
    } else {
        match mgr.disable() {
            Ok(()) => Ok(()),
            Err(e) => {
                let msg = e.to_string();
                // os error 2 = 系统找不到指定的文件(启动项本就不存在),视为已达到目标状态
                if msg.contains("os error 2") || msg.contains("系统找不到") {
                    Ok(())
                } else {
                    Err(msg)
                }
            }
        }
    }
}

/// 保存某模式下的窗口尺寸 + 当前模式(用户拖拽后调用,持久化以便下次恢复)。
#[tauri::command]
fn save_window_size(mode: String, w: u32, h: u32) -> Result<(), String> {
    let mut s = store::settings::load();
    s.window_sizes.insert(mode.clone(), store::settings::WindowSize { w, h });
    s.last_mode = mode.clone();
    match store::settings::save(&s) {
        Ok(()) => Ok(()),
        Err(e) => {
            eprintln!("[save_window_size] FAILED mode={mode} w={w} h={h}: {e}");
            Err(e.to_string())
        }
    }
}

/// 轮询后台任务:按 settings 间隔查所有 provider,emit "quota-update" 推前端。
fn spawn_poller(app: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        loop {
            let settings = store::settings::load();
            if !settings.providers.is_empty() {
                let mut map = std::collections::HashMap::new();
                for p in &settings.providers {
                    map.insert(p.clone(), query_provider(p).await);
                }
                let _ = app.emit("quota-update", map);
            }
            // 间隔最小 60 秒(防滥用)。下一轮循环会读到最新的 settings。
            let interval = std::cmp::max(settings.poll_interval_sec, 60);
            tokio::time::sleep(std::time::Duration::from_secs(interval)).await;
        }
    });
}

/// 用量统计轮询:仅当配了 VibeUsage key 且间隔>0 时运行。
/// 语义已改:到点先跑 `vibe-usage sync` 上传本地新用量,再拉远端 emit。
/// (远端数据只有在本地上传后才变化,纯轮询拉取是浪费。)
fn spawn_usage_poller(app: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        loop {
            // 先睡满一个间隔,再 sync(避免 app 启动瞬间就 spawn npx 冷启动,
            // 也符合"每 N 分钟上传一次"的语义——首次上传发生在启动后 N 分钟)。
            let settings = store::settings::load();
            let interval_sec = settings.usage_sync_interval_sec;
            // 间隔最小 60 秒(防 vibecafe 风控);0=停(睡 60s 后重读配置,允许随时开启)
            let sleep_sec = if interval_sec == 0 { 60 } else { std::cmp::max(interval_sec, 60) };
            tokio::time::sleep(std::time::Duration::from_secs(sleep_sec)).await;

            // 醒来后:若间隔>0 且配了 key,先 sync 上传再拉远端 emit。
            if interval_sec > 0 && store::keyring::get_key("vibeusage").ok().flatten().is_some() {
                // 定时上传:复用 SYNC_RUNNING 互斥,与手动刷新不冲突。
                // 不推 sync-log(定时同步不打扰用户,静默)。
                if !SYNC_RUNNING.swap(true, std::sync::atomic::Ordering::SeqCst) {
                    let _ = run_sync(&app).await; // 上传
                    SYNC_RUNNING.store(false, std::sync::atomic::Ordering::SeqCst);
                    // 上传完拉远端并推送
                    if let Some(key) = store::keyring::get_key("vibeusage").ok().flatten() {
                        let summary = quota::vibeusage::query_vibeusage(&key, 0).await;
                        let _ = app.emit("usage-update", &summary);
                    }
                }
            }
        }
    });
}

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
            spawn_poller(app.handle().clone());
            spawn_usage_poller(app.handle().clone());
            // 启动时强制关闭点击穿透(防上次卡死状态残留)
            if let Some(win) = app.get_webview_window("widget") {
                let _ = win.set_ignore_cursor_events(false);
                // 恢复上次的窗口尺寸(若有持久化记录)
                let s = store::settings::load();
                if let Some(size) = s.window_sizes.get(&s.last_mode) {
                    if size.w >= 100 && size.h >= 60 {
                        let _ = win.set_size(tauri::LogicalSize::new(size.w, size.h));
                    }
                }
            }
            CLICK_THROUGH.store(false, std::sync::atomic::Ordering::SeqCst);

            // ── 系统托盘 + 菜单 ──
            // 菜单项:显示 / 隐藏 / 立即同步用量 / 设置 / 退出
            let show_i = tauri::menu::MenuItem::with_id(app, "tray_show", "显示窗口", true, None::<&str>)?;
            let hide_i = tauri::menu::MenuItem::with_id(app, "tray_hide", "隐藏窗口", true, None::<&str>)?;
            let sync_i = tauri::menu::MenuItem::with_id(app, "tray_sync", "立即同步用量", true, None::<&str>)?;
            let settings_i = tauri::menu::MenuItem::with_id(app, "tray_settings", "设置", true, None::<&str>)?;
            let quit_i = tauri::menu::MenuItem::with_id(app, "tray_quit", "退出 MyTome", true, None::<&str>)?;
            let sep = tauri::menu::PredefinedMenuItem::separator(app)?;
            let sep2 = tauri::menu::PredefinedMenuItem::separator(app)?;
            let menu = tauri::menu::MenuBuilder::new(app)
                .item(&show_i)
                .item(&hide_i)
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
                    if let tauri::tray::TrayIconEvent::Click { button: tauri::tray::MouseButton::Left, button_state: tauri::tray::MouseButtonState::Up, .. } = event {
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
                    "tray_sync" => {
                        // 后台静默同步(不弹进度窗)
                        let app = app.clone();
                        tauri::async_runtime::spawn(async move {
                            if !SYNC_RUNNING.swap(true, std::sync::atomic::Ordering::SeqCst) {
                                let _ = run_sync(&app).await;
                                SYNC_RUNNING.store(false, std::sync::atomic::Ordering::SeqCst);
                                if let Some(key) = store::keyring::get_key("vibeusage").ok().flatten() {
                                    let summary = quota::vibeusage::query_vibeusage(&key, 0).await;
                                    let _ = app.emit("usage-update", &summary);
                                }
                            }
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
                        let next = !CLICK_THROUGH.load(std::sync::atomic::Ordering::SeqCst);
                        if let Some(win) = app_handle.get_webview_window("widget") {
                            let _ = win.set_ignore_cursor_events(next);
                            CLICK_THROUGH.store(next, std::sync::atomic::Ordering::SeqCst);
                        }
                    }
                })
                .build();
            app.handle().plugin(gs)?;
            Ok(())
        })

        // 拦截窗口关闭:close_to_tray=true 时隐藏而非退出(缩到托盘),
        // 首次给一个提示让用户知道程序还在后台。
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let s = store::settings::load();
                if s.close_to_tray {
                    api.prevent_close();
                    let _ = window.hide();
                    // 首次提示:emit 事件给前端弹 toast(避免引入 notification 插件依赖)
                    if !s.tray_hint_shown {
                        let _ = window.app_handle().emit("tray-hint", ());
                        let mut s2 = s;
                        s2.tray_hint_shown = true;
                        let _ = store::settings::save(&s2);
                    }
                }
                // close_to_tray=false:不拦截,正常退出
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_quota,
            get_usage,
            sync_usage,
            set_provider_key,
            clear_provider_key,
            get_settings,
            set_settings,
            get_history,
            set_always_on_top,
            toggle_click_through,
            set_autostart,
            save_window_size
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
