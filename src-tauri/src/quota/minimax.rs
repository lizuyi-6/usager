//! MiniMax 额度查询(移植自 cc-switch query_minimax,其解析正确)。
//! GET https://{api.minimaxi.com|api.minimax.io}/v1/api/openplatform/coding_plan/remains, Bearer 鉴权。
//! 返回 model_remains:5h 窗口(current_interval_*)+ 周限额(current_weekly_*)。
//! 注意:usage_count 字段是"剩余量",需反转为已用百分比。
use super::{
    fetch_error_to_quota, json_or_err, millis_to_iso8601, now_millis, CredentialStatus, QuotaTier,
    SubscriptionQuota,
};
use serde_json::Value;

/// 查询 MiniMax 额度。失败时返回 success:false 的结构(不 panic、不 Result 抛错)。
pub async fn query_minimax(api_key: &str) -> SubscriptionQuota {
    if api_key.trim().is_empty() {
        return SubscriptionQuota::not_found("minimax");
    }
    // 优先国际站,失败再中国站(cc-switch 按 base_url 区分;这里两站都试)
    for domain in ["api.minimax.io", "api.minimaxi.com"] {
        let url = format!("https://{domain}/v1/api/openplatform/coding_plan/remains");
        let text = match super::http::fetch_text(super::http::ApiRequest {
            method: reqwest::Method::GET,
            url,
            headers: vec![
                ("Authorization", format!("Bearer {api_key}")),
                ("Content-Type", "application/json".to_string()),
            ],
            timeout_secs: 10,
            body: None,
        })
        .await
        {
            Ok(t) => t,
            // 此站网络失败,试另一站;其余错误(凭据/HTTP 状态)直接返回
            Err(super::http::FetchError::Network(_)) => continue,
            Err(e) => return fetch_error_to_quota("minimax", e),
        };
        let body = match json_or_err(&text) {
            Ok(v) => v,
            Err(msg) => return SubscriptionQuota::error("minimax", msg),
        };
        // 业务级错误
        if let Some(base) = body.get("base_resp") {
            let code = base.get("status_code").and_then(|v| v.as_i64()).unwrap_or(-1);
            if code != 0 {
                let msg = base.get("status_msg").and_then(|v| v.as_str()).unwrap_or("unknown");
                return SubscriptionQuota::error("minimax", format!("API error (code {code}): {msg}"));
            }
        }
        return parse_minimax(&body);
    }
    SubscriptionQuota::error("minimax", "All MiniMax endpoints unreachable".into())
}

fn parse_minimax(body: &Value) -> SubscriptionQuota {
    let mut tiers = Vec::new();
    if let Some(arr) = body.get("model_remains").and_then(|v| v.as_array()) {
        if let Some(item) = arr.first() {
            // 5h 窗口(usage 字段是剩余量,反转为已用%)
            let total = item.get("current_interval_total_count").and_then(|v| v.as_f64()).unwrap_or(0.0);
            let remaining = item.get("current_interval_usage_count").and_then(|v| v.as_f64()).unwrap_or(0.0);
            let end = item.get("end_time").and_then(|v| v.as_i64()).and_then(millis_to_iso8601);
            if total > 0.0 {
                tiers.push(QuotaTier {
                    name: "five_hour".into(),
                    utilization: ((total - remaining) / total) * 100.0,
                    resets_at: end,
                });
            }
            // 周限额
            let wtotal = item.get("current_weekly_total_count").and_then(|v| v.as_f64()).unwrap_or(0.0);
            let wrem = item.get("current_weekly_usage_count").and_then(|v| v.as_f64()).unwrap_or(0.0);
            let wend = item.get("weekly_end_time").and_then(|v| v.as_i64()).and_then(millis_to_iso8601);
            if wtotal > 0.0 {
                tiers.push(QuotaTier {
                    name: "weekly_limit".into(),
                    utilization: ((wtotal - wrem) / wtotal) * 100.0,
                    resets_at: wend,
                });
            }
        }
    }
    SubscriptionQuota {
        provider: "minimax".into(),
        credential_status: CredentialStatus::Valid,
        credential_message: None,
        success: true,
        tiers,
        extra_usage: None,
        error: None,
        queried_at: Some(now_millis()),
    }
}
