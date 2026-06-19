//! MiniMax 额度查询(移植自 cc-switch query_minimax,其解析正确)。
//! GET https://{api.minimaxi.com|api.minimax.io}/v1/api/openplatform/coding_plan/remains, Bearer 鉴权。
//! 返回 model_remains:5h 窗口(current_interval_*)+ 周限额(current_weekly_*)。
//! 注意:usage_count 字段是"剩余量",需反转为已用百分比。
use super::{now_millis, millis_to_iso8601, CredentialStatus, QuotaTier, SubscriptionQuota};
use serde_json::Value;

pub async fn query_minimax(api_key: &str) -> SubscriptionQuota {
    if api_key.trim().is_empty() {
        return SubscriptionQuota::not_found("minimax");
    }
    // 优先国际站,失败再中国站(cc-switch 按 base_url 区分;这里两站都试)
    for domain in ["api.minimax.io", "api.minimaxi.com"] {
        let url = format!("https://{domain}/v1/api/openplatform/coding_plan/remains");
        let client = match reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(10))
            .build()
        {
            Ok(c) => c,
            Err(e) => return minimax_err(format!("HTTP client build failed: {e}")),
        };
        let resp = match client
            .get(&url)
            .header("Authorization", format!("Bearer {api_key}"))
            .header("Content-Type", "application/json")
            .send()
            .await
        {
            Ok(r) => r,
            Err(_) => continue, // 此站网络失败,试另一站
        };
        let status = resp.status();
        if status == reqwest::StatusCode::UNAUTHORIZED || status == reqwest::StatusCode::FORBIDDEN {
            return SubscriptionQuota {
                provider: "minimax".into(),
                credential_status: CredentialStatus::Expired,
                credential_message: None,
                success: false, tiers: vec![], extra_usage: None,
                error: Some(format!("Authentication failed (HTTP {status})")),
                queried_at: Some(now_millis()),
            };
        }
        if !status.is_success() {
            let body = resp.text().await.unwrap_or_default();
            return minimax_err(format!("API error (HTTP {status}): {body}"));
        }
        let body: Value = match resp.json().await {
            Ok(v) => v,
            Err(e) => return minimax_err(format!("Failed to parse response: {e}")),
        };
        // 业务级错误
        if let Some(base) = body.get("base_resp") {
            let code = base.get("status_code").and_then(|v| v.as_i64()).unwrap_or(-1);
            if code != 0 {
                let msg = base.get("status_msg").and_then(|v| v.as_str()).unwrap_or("unknown");
                return minimax_err(format!("API error (code {code}): {msg}"));
            }
        }
        return parse_minimax(&body);
    }
    minimax_err("All MiniMax endpoints unreachable".into())
}

fn minimax_err(msg: String) -> SubscriptionQuota {
    SubscriptionQuota {
        provider: "minimax".into(),
        credential_status: CredentialStatus::Valid,
        credential_message: None,
        success: false,
        tiers: vec![],
        extra_usage: None,
        error: Some(msg),
        queried_at: Some(now_millis()),
    }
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
