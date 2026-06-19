//! 智谱 GLM Coding Plan 额度查询。
//!
//! 端点 https://api.z.ai/api/monitor/usage/quota/limit 不在智谱公开文档里,
//! 但网页端用量页和 cc-switch 都在用。鉴权:Authorization 头直接放 api_key,**不加 Bearer**。
//!
//! 返回的 limits 数组有 3 条,必须正确区分(这是 cc-switch 弄错的点):
//!   - TOKENS_LIMIT number=5  → 5 小时窗口(cc-switch: 对)
//!   - TOKENS_LIMIT number=1  → 周限额 (cc-switch: 误标成"5小时")
//!   - TIME_LIMIT             → MCP 月度  (cc-switch: 直接跳过)
use super::{millis_to_iso8601, now_millis, CredentialStatus, QuotaTier, SubscriptionQuota};
use serde_json::Value;

const ENDPOINT: &str = "https://api.z.ai/api/monitor/usage/quota/limit";

fn error_quota(msg: String) -> SubscriptionQuota {
    SubscriptionQuota {
        provider: "zhipu".to_string(),
        credential_status: CredentialStatus::Valid,
        credential_message: None,
        success: false,
        tiers: vec![],
        extra_usage: None,
        error: Some(msg),
        queried_at: Some(now_millis()),
    }
}

/// 解析智谱 monitor 接口返回的 JSON(纯函数,可单测;不触网)。
pub fn parse_zhipu_body(body: &Value) -> SubscriptionQuota {
    // 业务级错误
    if body.get("success").and_then(|v| v.as_bool()) == Some(false) {
        let msg = body
            .get("msg")
            .and_then(|v| v.as_str())
            .unwrap_or("Unknown error");
        return error_quota(format!("Zhipu API error: {msg}"));
    }
    let data = match body.get("data") {
        Some(d) => d,
        None => return error_quota("Missing 'data' field in Zhipu response".to_string()),
    };

    let level = data
        .get("level")
        .and_then(|v| v.as_str())
        .map(String::from);

    let mut tiers = Vec::new();
    if let Some(limits) = data.get("limits").and_then(|v| v.as_array()) {
        for item in limits {
            let ty = item.get("type").and_then(|v| v.as_str()).unwrap_or("");
            let number = item.get("number").and_then(|v| v.as_i64()).unwrap_or(0);
            let percentage = item
                .get("percentage")
                .and_then(|v| v.as_f64())
                .unwrap_or(0.0);
            let next_reset = item
                .get("nextResetTime")
                .and_then(|v| v.as_i64())
                .and_then(millis_to_iso8601);

            // number = 窗口大小:5 → 5 小时;1 → 1 周。TIME_LIMIT = MCP 月度。
            let name: &str = match (ty, number) {
                ("TIME_LIMIT", _) => "mcp_monthly",
                ("TOKENS_LIMIT", 5) => "five_hour",
                ("TOKENS_LIMIT", 1) => "weekly_limit",
                _ => continue, // 未知类型,跳过(不崩,为未来字段变化留余地)
            };
            tiers.push(QuotaTier {
                name: name.to_string(),
                utilization: percentage,
                resets_at: next_reset,
            });
        }
    }

    SubscriptionQuota {
        provider: "zhipu".to_string(),
        credential_status: CredentialStatus::Valid,
        credential_message: level,
        success: true,
        tiers,
        extra_usage: None,
        error: None,
        queried_at: Some(now_millis()),
    }
}

/// 查询智谱额度(reqwest HTTP)。失败时返回 success:false 的结构(不 panic、不 Result 抛错)。
pub async fn query_zhipu(api_key: &str) -> SubscriptionQuota {
    if api_key.trim().is_empty() {
        return SubscriptionQuota::not_found("zhipu");
    }
    let client = match reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .build()
    {
        Ok(c) => c,
        Err(e) => return error_quota(format!("HTTP client build failed: {e}")),
    };
    let resp = match client
        .get(ENDPOINT)
        .header("Authorization", api_key) // 智谱不加 Bearer 前缀
        .header("Content-Type", "application/json")
        .header("Accept-Language", "en-US,en")
        .send()
        .await
    {
        Ok(r) => r,
        Err(e) => return error_quota(format!("Network error: {e}")),
    };
    let status = resp.status();
    if status == reqwest::StatusCode::UNAUTHORIZED || status == reqwest::StatusCode::FORBIDDEN {
        return SubscriptionQuota {
            provider: "zhipu".to_string(),
            credential_status: CredentialStatus::Expired,
            credential_message: None,
            success: false,
            tiers: vec![],
            extra_usage: None,
            error: Some(format!("Authentication failed (HTTP {status})")),
            queried_at: Some(now_millis()),
        };
    }
    if !status.is_success() {
        let body = resp.text().await.unwrap_or_default();
        return error_quota(format!("API error (HTTP {status}): {body}"));
    }
    let body: Value = match resp.json().await {
        Ok(v) => v,
        Err(e) => return error_quota(format!("Failed to parse response: {e}")),
    };
    parse_zhipu_body(&body)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 本轮用真实 key(lite 套餐)实测的返回,作 fixture 锁定解析。
    /// nextResetTime 是毫秒时间戳(>i32 上限),json! 默认按 i32 推断会溢出,用常量声明成 i64。
    fn fixture() -> Value {
        const R5: i64 = 1781847278251;
        const RW: i64 = 1782179999998;
        const RM: i64 = 1784167199988;
        serde_json::json!({
            "code": 200, "msg": "Operation successful", "success": true,
            "data": {
                "limits": [
                    {"type":"TOKENS_LIMIT","unit":3,"number":5,"percentage":13,"nextResetTime":R5},
                    {"type":"TOKENS_LIMIT","unit":6,"number":1,"percentage":90,"nextResetTime":RW},
                    {"type":"TIME_LIMIT","unit":5,"number":1,"percentage":27,"nextResetTime":RM,
                     "usageDetails":[{"modelCode":"search-prime","usage":15},{"modelCode":"web-reader","usage":12},{"modelCode":"zread","usage":0}]}
                ],
                "level": "lite"
            }
        })
    }

    #[test]
    fn parses_three_tiers_with_correct_names_and_utilization() {
        let q = parse_zhipu_body(&fixture());
        assert!(q.success);
        assert_eq!(q.provider, "zhipu");
        assert_eq!(q.credential_message.as_deref(), Some("lite"));
        // 关键:必须解析出三个维度。cc-switch 的 bug 是只认 TOKENS_LIMIT 且都标 five_hour,
        // 导致这里只会有 2 个重复的"5小时"(把周限额误标)。本测试是回归保护。
        assert_eq!(q.tiers.len(), 3, "应有三个 tier(5h/周/MCP月度)");
        assert_eq!(q.tiers[0].name, "five_hour");
        assert_eq!(q.tiers[0].utilization, 13.0);
        assert_eq!(q.tiers[1].name, "weekly_limit");
        assert_eq!(q.tiers[1].utilization, 90.0);
        assert_eq!(q.tiers[2].name, "mcp_monthly");
        assert_eq!(q.tiers[2].utilization, 27.0);
    }

    #[test]
    fn weekly_limit_reset_time_is_preserved() {
        // 周限额的 nextResetTime 必须被解析成 ISO(cc-switch 把它当 5h,重置时间语义虽在但标签错)。
        let q = parse_zhipu_body(&fixture());
        let weekly = q
            .tiers
            .iter()
            .find(|t| t.name == "weekly_limit")
            .expect("weekly_limit tier 必须存在");
        assert!(weekly.resets_at.is_some(), "周限额重置时间不能丢");
    }

    #[test]
    fn handles_business_level_error() {
        let body = serde_json::json!({"success": false, "msg": "rate limited"});
        let q = parse_zhipu_body(&body);
        assert!(!q.success);
        assert!(q.error.as_deref().unwrap().contains("rate limited"));
        assert!(q.tiers.is_empty());
    }

    #[test]
    fn skips_unknown_limit_type_without_panicking() {
        // 未来智谱可能新增 type,解析必须跳过未知项而不崩。
        let body = serde_json::json!({"success": true, "data": {"limits": [
            {"type":"TOKENS_LIMIT","number":5,"percentage":10},
            {"type":"SOME_FUTURE_TYPE","number":99,"percentage":50}
        ], "level": "pro"}});
        let q = parse_zhipu_body(&body);
        assert_eq!(q.tiers.len(), 1, "未知 type 跳过");
        assert_eq!(q.tiers[0].name, "five_hour");
        assert_eq!(q.credential_message.as_deref(), Some("pro"));
    }

    #[test]
    fn missing_data_field_is_error_not_panic() {
        let body = serde_json::json!({"success": true});
        let q = parse_zhipu_body(&body);
        assert!(!q.success);
        assert!(q.error.is_some());
    }

    /// 端到端:复现 get_quota 命令的完整链路 —— set_key 存 → get_key 读 → query_zhipu 调接口。
    /// 验证"存储 + 读取 + HTTP"三段拼接是否真的工作。手动跑:
    ///   ZHIPU_TEST_KEY=xxx cargo test --manifest-path src-tauri/Cargo.toml e2e_zhipu -- --ignored --nocapture
    #[tokio::test]
    #[ignore]
    async fn e2e_zhipu() {
        let key = std::env::var("ZHIPU_TEST_KEY").unwrap_or_default();
        assert!(!key.is_empty(), "set ZHIPU_TEST_KEY");
        let prov = "zhipu_e2e";
        // 1. 存 key(keyring windows-native)
        crate::store::keyring::set_key(prov, &key).expect("set_key failed");
        // 2. 读回
        let read_back = crate::store::keyring::get_key(prov)
            .expect("get_key error")
            .expect("get_key 返回 None —— keyring 仍未持久化");
        assert_eq!(read_back, key, "读回 key 不一致");
        // 3. 用读回的 key 调智谱
        let q = query_zhipu(&read_back).await;
        assert!(q.success, "e2e query failed: cred={:?} err={:?}", q.credential_status, q.error);
        eprintln!("E2E OK: level={:?} tiers={}", q.credential_message, q.tiers.len());
        let _ = crate::store::keyring::delete_key(prov);
    }
}
