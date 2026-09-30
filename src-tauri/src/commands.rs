//! 全部 Tauri 命令(invoke_handler 注册)。
//! 凭据 / 设置 / 查询 / 同步 / 窗口与系统集成开关。

use crate::quota;
use crate::quota::huoshan::PersonalPlan;
use crate::quota::vibeusage::UsageSummary;
use crate::store::db::HistoryPoint;
use crate::store::settings::Settings;
use crate::sync;
use tauri::{Emitter, WebviewWindow};

/// 保存某厂商的 api key(加密存 keyring)。空串=删除。
#[tauri::command]
pub fn set_provider_key(provider: String, api_key: String) -> Result<(), String> {
    crate::store::keyring::set_key(&provider, &api_key).map_err(|e| e.to_string())
}

/// 火山引擎需 AK + SK 一对凭据,统一拼成 "AK|SK" 存 keyring。前端单独调此命令,
/// 不复用 set_provider_key —— 否则前端需要手动拼接,易把分隔符泄漏到 UI。
#[tauri::command]
pub fn set_huoshan_credential(access_key: String, secret_key: String) -> Result<(), String> {
    let ak = access_key.trim();
    let sk = secret_key.trim();
    if ak.is_empty() && sk.is_empty() {
        // 双空 = 删除
        return crate::store::keyring::set_key("huoshan", "").map_err(|e| e.to_string());
    }
    if ak.is_empty() || sk.is_empty() {
        return Err("AccessKey 和 SecretKey 必须同时提供".to_string());
    }
    let raw = quota::huoshan::encode_credential(ak, sk);
    crate::store::keyring::set_key("huoshan", &raw).map_err(|e| e.to_string())
}

/// 清除某厂商的 api key 且从 providers 列表移除。一步完成,不再依赖前端协调。
#[tauri::command]
pub fn clear_provider_key(app: tauri::AppHandle, provider: String) -> Result<(), String> {
    crate::store::keyring::delete_key(&provider).map_err(|e| e.to_string())?;
    let mut s = crate::store::settings::load();
    s.providers.retain(|p| p != &provider);
    crate::store::settings::save(&s).map_err(|e| e.to_string())?;
    let _ = app.emit("settings-changed", ());
    Ok(())
}

/// 读取全部设置(非敏感)。
#[tauri::command]
pub fn get_settings() -> Settings {
    crate::store::settings::load()
}

/// 保存全部设置(非敏感)。保存后 emit 通知轮询任务应用新间隔。
/// pet_position 不走这里(只有 save_pet_position 写它):前端 draft 可能是拖拽前的
/// 旧快照,全量覆盖会把用户拖好的位置回滚,故保留磁盘现值。
#[tauri::command]
pub fn set_settings(app: tauri::AppHandle, mut settings: Settings) -> Result<(), String> {
    settings.pet_position = crate::store::settings::load().pet_position;
    match crate::store::settings::save(&settings) {
        Ok(()) => {
            let _ = app.emit("settings-changed", ());
            Ok(())
        }
        Err(e) => {
            eprintln!(
                "[set_settings] save FAILED: path={:?} err={}",
                crate::store::settings::settings_path_debug(),
                e
            );
            Err(e.to_string())
        }
    }
}

/// 前端手动查询某厂商额度(也存快照)。
#[tauri::command]
pub async fn get_quota(provider: String) -> quota::SubscriptionQuota {
    crate::poller::query_provider(&provider).await
}

/// 查询火山引擎个人版套餐(CodingPlan / AgentPlan)。
/// 默认 CodingPlan(本应用主战场是 Coding 工具,与 zhipu/kimi/minimax 同类)。
/// 套餐不是利用率,不入 snapshots 表。
#[tauri::command]
pub async fn get_personal_plan(plan: Option<String>) -> PersonalPlan {
    let plan = plan.unwrap_or_else(|| "CodingPlan".to_string());
    let raw = match crate::store::keyring::get_credential("huoshan") {
        Ok(Some(k)) => k,
        Ok(None) => return PersonalPlan::not_configured(),
        Err(msg) => {
            let mut p = PersonalPlan::not_configured();
            p.error = Some(msg);
            return p;
        }
    };
    quota::huoshan::query_huoshan(&raw, &plan).await
}

/// 查询 VibeUsage 用量统计与成本预估。key 从 keyring 读(provider="vibeusage")。
/// days: 时间范围(0=全部,N=最近N天),前端时间筛选用。
#[tauri::command]
pub async fn get_usage(days: Option<u32>) -> UsageSummary {
    let key = match crate::store::keyring::get_credential("vibeusage") {
        Ok(Some(k)) => k,
        Ok(None) => {
            let mut s = UsageSummary::empty("vibeusage");
            s.error = Some("VibeUsage API key not configured".to_string());
            return s;
        }
        Err(msg) => {
            let mut s = UsageSummary::empty("vibeusage");
            s.error = Some(msg);
            return s;
        }
    };
    quota::vibeusage::query_vibeusage(&key, days.unwrap_or(0)).await
}

/// 手动触发:先 sync 上传,再拉远端用量。实时推 sync-log,结束后返回 sync 结果。
#[tauri::command]
pub async fn sync_usage(app: tauri::AppHandle) -> sync::SyncResult {
    let res = sync::sync_and_pull(&app).await;
    let _ = app.emit(
        "sync-log",
        &serde_json::json!({ "line": "", "done": true, "success": res.success, "error": res.error.clone() }),
    );
    res
}

/// 查某 provider 某 tier 的历史趋势。
#[tauri::command]
pub fn get_history(provider: String, tier: String, limit: Option<u32>) -> Result<Vec<HistoryPoint>, String> {
    let n = limit.unwrap_or(288);
    crate::store::db::trend(&provider, &tier, n).map_err(|e| e.to_string())
}

/// 返回最近一次轮询的额度快照(桌宠窗口晚于轮询启动时立即有数据,不再重查 API)。
#[tauri::command]
pub fn get_cached_quotas() -> std::collections::HashMap<String, quota::SubscriptionQuota> {
    crate::poller::cached_quotas()
}

/// 显示/隐藏桌宠(设置页开关即时生效)。
#[tauri::command]
pub fn set_pet_visible(app: tauri::AppHandle, on: bool) -> Result<(), String> {
    if on {
        crate::pet::show(&app).map_err(|e| e.to_string())
    } else {
        crate::pet::hide(&app);
        Ok(())
    }
}

/// 保存桌宠位置(桌宠拖拽结束后由前端防抖调用)。物理像素。
#[tauri::command]
pub fn save_pet_position(x: i32, y: i32) -> Result<(), String> {
    let mut s = crate::store::settings::load();
    s.pet_position = Some(crate::store::settings::PetPosition { x, y });
    crate::store::settings::save(&s).map_err(|e| e.to_string())
}

/// 运行时切换置顶。window 由 Tauri 自动注入(当前窗口)。
#[tauri::command]
pub fn set_always_on_top(window: WebviewWindow, on: bool) -> Result<(), String> {
    window.set_always_on_top(on).map_err(|e| e.to_string())
}

/// 运行时切换点击穿透。记录状态供全局热键读取。
#[tauri::command]
pub fn toggle_click_through(window: WebviewWindow, on: bool) -> Result<(), String> {
    crate::tray::CLICK_THROUGH.store(on, std::sync::atomic::Ordering::SeqCst);
    window
        .set_ignore_cursor_events(on)
        .map_err(|e| e.to_string())
}

/// 开机自启切换。
/// disable 时若启动项不存在(从未 enable 过),auto-launch 会报 os error 2;
/// 语义上"关掉一个本来就关着的开关"应当成功,故对该错误容错。
#[tauri::command]
pub fn set_autostart(app: tauri::AppHandle, on: bool) -> Result<(), String> {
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
pub fn save_window_size(mode: String, w: u32, h: u32) -> Result<(), String> {
    let mut s = crate::store::settings::load();
    s.window_sizes.insert(mode.clone(), crate::store::settings::WindowSize { w, h });
    s.last_mode = mode.clone();
    match crate::store::settings::save(&s) {
        Ok(()) => Ok(()),
        Err(e) => {
            eprintln!("[save_window_size] FAILED mode={mode} w={w} h={h}: {e}");
            Err(e.to_string())
        }
    }
}
