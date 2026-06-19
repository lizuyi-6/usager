//! Kimi For Coding 额度查询(移植自 cc-switch query_kimi,其解析正确)。
//! GET https://api.kimi.com/coding/v1/usages, Bearer 鉴权。
//! 返回 limits(5h 窗口)+ usage(周限额)。
use super::{now_millis, millis_to_iso8601, CredentialStatus, QuotaTier, SubscriptionQuota};
use serde_json::Value;

const ENDPOINT: &str = "https://api.kimi.com/coding/v1/usages";

fn err(msg: String) -> SubscriptionQuota {
    SubscriptionQuota {
        provider: "kimi".to_string(),
        credential_status: CredentialStatus::Valid,
        credential_message: None,
        success: false,
        tiers: vec![],
        extra_usage: None,
        error: Some(msg),
        queried_at: Some(now_millis()),
    }
}

fn parse_f64(v: &Value) -> Option<f64> {
    v.as_f64().or_else(|| v.as_str().and_then(|s| s.parse().ok()))
}

fn reset_time(v: &Value) -> Option<String> {
    if let Some(s) = v.as_str() {
        return Some(s.to_string());
    }
    if let Some(n) = v.as_i64() {
        let ms = if n < 1_000_000_000_000 { n * 1000 } else { n };
        return millis_to_iso8601(ms);
    }
    None
}

pub async fn query_kimi(api_key: &str) -> SubscriptionQuota {
    if api_key.trim().is_empty() {
        return SubscriptionQuota::not_found("kimi");
    }
    let client = match reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .build()
    {
        Ok(c) => c,
        Err(e) => return err(format!("HTTP client build failed: {e}")),
    };
    let resp = match client
        .get(ENDPOINT)
        .header("Authorization", format!("Bearer {api_key}"))
        .header("Accept", "application/json")
        .send()
        .await
    {
        Ok(r) => r,
        Err(e) => return err(format!("Network error: {e}")),
    };
    let status = resp.status();
    if status == reqwest::StatusCode::UNAUTHORIZED || status == reqwest::StatusCode::FORBIDDEN {
        return SubscriptionQuota {
            provider: "kimi".into(),
            credential_status: CredentialStatus::Expired,
            credential_message: None,
            success: false, tiers: vec![], extra_usage: None,
            error: Some(format!("Authentication failed (HTTP {status})")),
            queried_at: Some(now_millis()),
        };
    }
    if !status.is_success() {
        let body = resp.text().await.unwrap_or_default();
        return err(format!("API error (HTTP {status}): {body}"));
    }
    let body: Value = match resp.json().await {
        Ok(v) => v,
        Err(e) => return err(format!("Failed to parse response: {e}")),
    };

    let mut tiers = Vec::new();
    // 5 小时窗口
    if let Some(limits) = body.get("limits").and_then(|v| v.as_array()) {
        for item in limits {
            if let Some(detail) = item.get("detail") {
                let limit = parse_f64(detail.get("limit").unwrap_or(&Value::Null)).unwrap_or(1.0);
                let remaining = parse_f64(detail.get("remaining").unwrap_or(&Value::Null)).unwrap_or(0.0);
                let resets = detail.get("resetTime").and_then(reset_time);
                let used = (limit - remaining).max(0.0);
                let util = if limit > 0.0 { (used / limit) * 100.0 } else { 0.0 };
                tiers.push(QuotaTier { name: "five_hour".into(), utilization: util, resets_at: resets });
            }
        }
    }
    // 周限额
    if let Some(usage) = body.get("usage") {
        let limit = parse_f64(usage.get("limit").unwrap_or(&Value::Null)).unwrap_or(1.0);
        let remaining = parse_f64(usage.get("remaining").unwrap_or(&Value::Null)).unwrap_or(0.0);
        let resets = usage.get("resetTime").and_then(reset_time);
        let used = (limit - remaining).max(0.0);
        let util = if limit > 0.0 { (used / limit) * 100.0 } else { 0.0 };
        tiers.push(QuotaTier { name: "weekly_limit".into(), utilization: util, resets_at: resets });
    }

    SubscriptionQuota {
        provider: "kimi".into(),
        credential_status: CredentialStatus::Valid,
        credential_message: None,
        success: true,
        tiers,
        extra_usage: None,
        error: None,
        queried_at: Some(now_millis()),
    }
}
