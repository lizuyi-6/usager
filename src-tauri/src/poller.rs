//! 后台轮询任务:
//! - spawn_poller:按 settings 间隔查所有 provider 额度 + 火山套餐,推前端。
//! - spawn_usage_poller:到点先 `vibe-usage sync` 上传本地新用量,再拉远端推前端
//!   (远端数据只有在本地上传后才变化,纯轮询拉取是浪费)。

use crate::quota;
use std::sync::Mutex;
use tauri::Emitter;

/// 最近一次轮询的额度快照(桌宠窗口冷启动时经 get_cached_quotas 取)。
static LAST_QUOTAS: Mutex<Option<std::collections::HashMap<String, quota::SubscriptionQuota>>> =
    Mutex::new(None);

pub(crate) fn cache_quotas(map: std::collections::HashMap<String, quota::SubscriptionQuota>) {
    if let Ok(mut slot) = LAST_QUOTAS.lock() {
        *slot = Some(map);
    }
}

pub(crate) fn cached_quotas() -> std::collections::HashMap<String, quota::SubscriptionQuota> {
    LAST_QUOTAS
        .lock()
        .ok()
        .and_then(|slot| slot.clone())
        .unwrap_or_default()
}

/// 查询某厂商额度 —— 自动从 keyring 取 key。成功后存快照。
/// 手动刷新命令(get_quota)与额度轮询共用。
pub(crate) async fn query_provider(provider: &str) -> quota::SubscriptionQuota {
    let key = match crate::store::keyring::get_credential(provider) {
        Ok(Some(k)) => k,
        Ok(None) => return quota::SubscriptionQuota::not_found(provider),
        Err(msg) => {
            let mut q = quota::SubscriptionQuota::not_found(provider);
            q.error = Some(msg);
            return q;
        }
    };
    let q = quota::query_subscription(provider, &key).await;
    if q.success && !q.tiers.is_empty() {
        if let Err(e) = crate::store::db::insert_snapshot(provider, &q.tiers) {
            eprintln!("[db] insert_snapshot failed: {e}");
        }
    }
    q
}

/// 额度轮询:按 settings 间隔查所有 provider,emit "quota-update" 推前端。
/// 火山引擎个人版套餐数据形态不同(无利用率,有起止日期),走单独的 plan-update 事件。
pub(crate) fn spawn_poller(app: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        loop {
            let settings = crate::store::settings::load();
            if !settings.providers.is_empty() {
                let mut map = std::collections::HashMap::new();
                for p in &settings.providers {
                    map.insert(p.clone(), query_provider(p).await);
                }
                cache_quotas(map.clone());
                let _ = app.emit("quota-update", map);
            }
            // 火山引擎个人版套餐:配了 AK/SK 就一并拉。失败不影响 quota 轮询。
            if let Some(cred) = crate::store::keyring::get_key("huoshan").ok().flatten() {
                let plan = quota::huoshan::query_huoshan(&cred, "CodingPlan").await;
                let _ = app.emit("plan-update", &plan);
            }
            // 间隔最小 60 秒(防滥用)。下一轮循环会读到最新的 settings。
            let interval = std::cmp::max(settings.poll_interval_sec, 60);
            tokio::time::sleep(std::time::Duration::from_secs(interval)).await;
        }
    });
}

/// 用量轮询:仅当配了 VibeUsage key 且间隔>0 时运行。
pub(crate) fn spawn_usage_poller(app: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        loop {
            // 先睡满一个间隔,再 sync(避免 app 启动瞬间就 spawn npx 冷启动,
            // 也符合"每 N 分钟上传一次"的语义——首次上传发生在启动后 N 分钟)。
            let settings = crate::store::settings::load();
            let interval_sec = settings.usage_sync_interval_sec;
            // 间隔最小 60 秒(防 vibecafe 风控);0=停(睡 60s 后重读配置,允许随时开启)
            let sleep_sec = if interval_sec == 0 { 60 } else { std::cmp::max(interval_sec, 60) };
            tokio::time::sleep(std::time::Duration::from_secs(sleep_sec)).await;

            // 醒来后:若间隔>0 且配了 key,静默同步(复用互斥,与手动刷新不冲突)。
            if interval_sec > 0 && crate::store::keyring::get_key("vibeusage").ok().flatten().is_some()
            {
                let _ = crate::sync::sync_and_pull(&app).await;
            }
        }
    });
}
