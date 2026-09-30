//! Kimi For Coding 额度查询(移植自 cc-switch query_kimi,其解析正确)。
//! GET https://api.kimi.com/coding/v1/usages, Bearer 鉴权。
//! 返回 limits(5h 窗口)+ usage(周限额)。
use super::{
    fetch_error_to_quota, json_or_err, millis_to_iso8601, now_millis, CredentialStatus, QuotaTier,
    SubscriptionQuota,
};
use serde_json::Value;

const ENDPOINT: &str = "https://api.kimi.com/coding/v1/usages";
const ME_ENDPOINT: &str = "https://api.kimi.com/coding/v1/me";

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

/// 解析 Kimi usages 返回的 JSON(纯函数,可单测;不触网)。
/// limits[] → five_hour;usage → weekly_limit(均为 limit/remaining 反转成已用百分比)。
pub fn parse_kimi_body(body: &Value) -> SubscriptionQuota {
    let mut tiers = Vec::new();
    // 5 小时窗口
    if let Some(limits) = body.get("limits").and_then(|v| v.as_array()) {
        for item in limits {
            if let Some(detail) = item.get("detail") {
                let limit = parse_f64(detail.get("limit").unwrap_or(&Value::Null)).unwrap_or(1.0);
                let remaining =
                    parse_f64(detail.get("remaining").unwrap_or(&Value::Null)).unwrap_or(0.0);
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

/// 从 /me 响应取会员等级名(如 "Allegretto")。usages 接口不含套餐字段,
/// 等级只能从这里拿;缺失/为空时返回 None(徽章不显示,不影响额度)。
pub fn parse_me_level(body: &Value) -> Option<String> {
    body.get("user_level_name")
        .and_then(|v| v.as_str())
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
}

/// 查询 Kimi 额度。失败时返回 success:false 的结构(不 panic、不 Result 抛错)。
pub async fn query_kimi(api_key: &str) -> SubscriptionQuota {
    if api_key.trim().is_empty() {
        return SubscriptionQuota::not_found("kimi");
    }
    let text = match super::http::fetch_text(super::http::ApiRequest {
        method: reqwest::Method::GET,
        url: ENDPOINT.to_string(),
        headers: vec![
            ("Authorization", format!("Bearer {api_key}")),
            ("Accept", "application/json".to_string()),
        ],
        timeout_secs: 10,
        body: None,
    })
    .await
    {
        Ok(t) => t,
        Err(e) => return fetch_error_to_quota("kimi", e),
    };
    let body = match json_or_err(&text) {
        Ok(v) => v,
        Err(msg) => return SubscriptionQuota::error("kimi", msg),
    };
    let mut q = parse_kimi_body(&body);
    // 等级是锦上添花:/me 失败时保持 None,额度照常展示
    let me_text = super::http::fetch_text(super::http::ApiRequest {
        method: reqwest::Method::GET,
        url: ME_ENDPOINT.to_string(),
        headers: vec![
            ("Authorization", format!("Bearer {api_key}")),
            ("Accept", "application/json".to_string()),
        ],
        timeout_secs: 10,
        body: None,
    })
    .await
    .ok();
    if let Some(t) = me_text {
        if let Ok(me) = json_or_err(&t) {
            q.credential_message = parse_me_level(&me);
        }
    }
    q
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn me_level_extracts_name() {
        let body = json!({
            "user_id": "abc",
            "nickname": "纸染",
            "user_level": 25,
            "user_level_name": "Allegretto"
        });
        assert_eq!(parse_me_level(&body).as_deref(), Some("Allegretto"));
    }

    #[test]
    fn me_level_missing_or_blank_is_none() {
        assert_eq!(parse_me_level(&json!({ "user_id": "abc" })), None);
        assert_eq!(parse_me_level(&json!({ "user_level_name": "  " })), None);
        assert_eq!(parse_me_level(&json!({ "user_level_name": 25 })), None);
    }
}
