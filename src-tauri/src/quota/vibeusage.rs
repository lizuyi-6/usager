//! VibeUsage 用量统计与成本预估。
//!
//! 数据源:vibecafe.ai 的 VibeUsage 服务。本地 AI 编程工具(Claude Code/Codex 等)
//! 通过 @vibe-cafe/vibe-usage CLI 把 token 用量同步上去,这里用用户的 API key 拉汇总。
//!
//! 端点:GET https://vibecafe.ai/api/usage?days=N
//! 鉴权:Authorization: Bearer vbu_xxx(key 从 keyring 读,provider="vibeusage")
//!
//! 返回:
//!   buckets[]  — 按 工具×模型×天 聚合的 token/成本(18 条/$481.72,实测)
//!   sessions[] — 会话级数据(192 条),含 userPromptHours[24] 小时分布
//! 真实返回结构见 tests/fixtures/vibeusage_sample.json。
use super::now_millis;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

const ENDPOINT: &str = "https://vibecafe.ai/api/usage";

/// 单个用量 bucket(按 工具×模型×天 聚合)
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageBucket {
    pub source: String,
    pub model: String,
    pub bucket_start: String,
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub cached_input_tokens: u64,
    pub reasoning_output_tokens: u64,
    pub total_tokens: u64,
    pub estimated_cost: f64,
}

/// 会话级数据(含 24 小时活跃分布)
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageSession {
    pub source: String,
    pub project: String,
    pub duration_seconds: u64,
    pub active_seconds: u64,
    pub message_count: u64,
    pub user_message_count: u64,
    /// 24 元素数组:每个小时(0-23)的活跃度(分钟数)
    pub user_prompt_hours: Vec<u32>,
    /// 会话首条/末条消息时间(ISO8601, vibecafe 返回)。lastMessageAt 用作归属日,
    /// 供前端按时间范围切片重算 24h 分布。
    #[serde(default)]
    pub first_message_at: Option<String>,
    #[serde(default)]
    pub last_message_at: Option<String>,
}

/// 按某维度聚合的汇总
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageGroup {
    pub key: String,
    pub total_tokens: u64,
    pub estimated_cost: f64,
}

/// 24 小时分布的一个桶
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HourBucket {
    pub hour: u32,
    pub minutes: u32,
}

/// 用量查询结果(汇总视图,供前端直接渲染)
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageSummary {
    pub provider: String,
    pub success: bool,
    pub error: Option<String>,
    pub queried_at: Option<i64>,
    pub buckets: Vec<UsageBucket>,
    pub total_cost: f64,
    pub total_tokens: u64,
    /// 按工具汇总,按成本降序
    pub by_source: Vec<UsageGroup>,
    /// 按模型汇总,按成本降序
    pub by_model: Vec<UsageGroup>,
    /// 按天汇总,按日期升序(趋势用)
    pub by_day: Vec<UsageGroup>,
    /// 24 小时活跃分布(0-23 点),按小时升序
    pub by_hour: Vec<HourBucket>,
    /// 会话统计:总会话数、总活跃分钟、总消息数
    pub session_count: u64,
    pub total_active_minutes: u64,
    pub total_messages: u64,
    /// 最活跃的小时段(0-23),无数据为 None
    pub peak_hour: Option<u32>,
    /// 最早/最晚 bucket 日期
    pub date_range: Option<(String, String)>,
    /// 会话明细(供前端按时间范围切片重算 24h 分布)。
    /// 每个会话带 firstMessageAt/lastMessageAt 时间戳,lastMessageAt 用作归属日。
    pub sessions: Vec<UsageSession>,
}

impl UsageSummary {
    pub(crate) fn empty(provider: &str) -> Self {
        Self {
            provider: provider.to_string(),
            success: false,
            error: None,
            queried_at: Some(now_millis()),
            buckets: vec![],
            total_cost: 0.0,
            total_tokens: 0,
            by_source: vec![],
            by_model: vec![],
            by_day: vec![],
            by_hour: vec![],
            session_count: 0,
            total_active_minutes: 0,
            total_messages: 0,
            peak_hour: None,
            date_range: None,
            sessions: vec![],
        }
    }
}

fn err(provider: &str, msg: String) -> UsageSummary {
    let mut s = UsageSummary::empty(provider);
    s.error = Some(msg);
    s
}

/// 把原始 buckets + sessions 聚合成汇总(纯函数,可单测;不触网)。
/// buckets 用于成本/token/趋势切片;sessions 明细一并带出供前端切片 24h 分布。
pub fn summarize(
    provider: &str,
    buckets: Vec<UsageBucket>,
    sessions: Vec<UsageSession>,
) -> UsageSummary {
    let mut total_cost = 0.0f64;
    let mut total_tokens = 0u64;
    let mut by_source: BTreeMap<String, (u64, f64)> = BTreeMap::new();
    let mut by_model: BTreeMap<String, (u64, f64)> = BTreeMap::new();
    let mut by_day: BTreeMap<String, (u64, f64)> = BTreeMap::new();
    let mut min_date: Option<String> = None;
    let mut max_date: Option<String> = None;

    for b in &buckets {
        total_cost += b.estimated_cost;
        total_tokens += b.total_tokens;

        let e = by_source.entry(b.source.clone()).or_insert((0, 0.0));
        e.0 += b.total_tokens;
        e.1 += b.estimated_cost;

        let e = by_model.entry(b.model.clone()).or_insert((0, 0.0));
        e.0 += b.total_tokens;
        e.1 += b.estimated_cost;

        let day = b.bucket_start.chars().take(10).collect::<String>();
        let e = by_day.entry(day.clone()).or_insert((0, 0.0));
        e.0 += b.total_tokens;
        e.1 += b.estimated_cost;

        if min_date.as_ref().map_or(true, |m| &day < m) {
            min_date = Some(day.clone());
        }
        if max_date.as_ref().map_or(true, |m| &day > m) {
            max_date = Some(day.clone());
        }
    }

    // 会话级:累计 24 小时分布 + 统计
    let mut hour_sum = [0u32; 24];
    let mut session_count = 0u64;
    let mut total_active_minutes = 0u64;
    let mut total_messages = 0u64;
    for s in &sessions {
        session_count += 1;
        total_active_minutes += (s.active_seconds / 60) as u64;
        total_messages += s.message_count;
        for (h, &val) in s.user_prompt_hours.iter().enumerate() {
            if h < 24 {
                hour_sum[h] += val;
            }
        }
    }
    let by_hour: Vec<HourBucket> = (0u32..24)
        .map(|h| HourBucket { hour: h, minutes: hour_sum[h as usize] })
        .collect();
    let peak_hour = (0u32..24).max_by_key(|&h| hour_sum[h as usize]).filter(|&h| hour_sum[h as usize] > 0);

    let to_groups = |m: BTreeMap<String, (u64, f64)>| {
        let mut v: Vec<UsageGroup> = m
            .into_iter()
            .map(|(key, (tok, cost))| UsageGroup { key, total_tokens: tok, estimated_cost: cost })
            .collect();
        v.sort_by(|a, b| b.estimated_cost.partial_cmp(&a.estimated_cost).unwrap_or(std::cmp::Ordering::Equal));
        v
    };
    let mut by_day = to_groups(by_day);
    by_day.sort_by(|a, b| a.key.cmp(&b.key));

    UsageSummary {
        provider: provider.to_string(),
        success: true,
        error: None,
        queried_at: Some(now_millis()),
        total_cost,
        total_tokens,
        by_source: to_groups(by_source),
        by_model: to_groups(by_model),
        by_day,
        by_hour,
        session_count,
        total_active_minutes,
        total_messages,
        peak_hour,
        date_range: match (min_date, max_date) {
            (Some(a), Some(b)) => Some((a, b)),
            _ => None,
        },
        buckets,
        sessions,
    }
}

/// 查询 VibeUsage 用量。days=N 限定最近 N 天(N=0 表示全部)。失败返回 success:false。
pub async fn query_vibeusage(api_key: &str, days: u32) -> UsageSummary {
    let provider = "vibeusage";
    if api_key.trim().is_empty() {
        let mut s = UsageSummary::empty(provider);
        s.error = Some("VibeUsage API key not configured".to_string());
        return s;
    }
    let client = match reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .build()
    {
        Ok(c) => c,
        Err(e) => return err(provider, format!("HTTP client build failed: {e}")),
    };
    let url = if days > 0 {
        format!("{ENDPOINT}?days={days}")
    } else {
        ENDPOINT.to_string()
    };
    let resp = match client
        .get(&url)
        .header("Authorization", format!("Bearer {api_key}"))
        .header("Accept", "application/json")
        .send()
        .await
    {
        Ok(r) => r,
        Err(e) => return err(provider, format!("Network error: {e}")),
    };
    let status = resp.status();
    if status == reqwest::StatusCode::UNAUTHORIZED || status == reqwest::StatusCode::FORBIDDEN {
        let mut s = UsageSummary::empty(provider);
        s.error = Some(format!("Authentication failed (HTTP {status})"));
        return s;
    }
    if !status.is_success() {
        let body = resp.text().await.unwrap_or_default();
        return err(provider, format!("API error (HTTP {status}): {body}"));
    }
    let body: Value = match resp.json().await {
        Ok(v) => v,
        Err(e) => return err(provider, format!("Failed to parse response: {e}")),
    };
    parse_vibeusage_body(provider, &body)
}

/// 解析 vibecafe /api/usage 返回(纯函数,可单测)。
pub fn parse_vibeusage_body(provider: &str, body: &Value) -> UsageSummary {
    let arr = match body.get("buckets").and_then(|v| v.as_array()) {
        Some(a) => a,
        None => return err(provider, "Missing 'buckets' field in VibeUsage response".to_string()),
    };
    let mut buckets = Vec::with_capacity(arr.len());
    for item in arr {
        let get_u = |k: &str| item.get(k).and_then(|v| v.as_u64()).unwrap_or(0);
        let get_s = |k: &str| item.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
        let get_f = |k: &str| item.get(k).and_then(|v| v.as_f64()).unwrap_or(0.0);
        buckets.push(UsageBucket {
            source: get_s("source"),
            model: get_s("model"),
            bucket_start: get_s("bucketStart"),
            input_tokens: get_u("inputTokens"),
            output_tokens: get_u("outputTokens"),
            cached_input_tokens: get_u("cachedInputTokens"),
            reasoning_output_tokens: get_u("reasoningOutputTokens"),
            total_tokens: get_u("totalTokens"),
            estimated_cost: get_f("estimatedCost"),
        });
    }

    // 解析 sessions
    let mut sessions = Vec::new();
    if let Some(sarr) = body.get("sessions").and_then(|v| v.as_array()) {
        for item in sarr {
            let get_u = |k: &str| item.get(k).and_then(|v| v.as_u64()).unwrap_or(0);
            let get_s = |k: &str| item.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
            let get_s_opt = |k: &str| item.get(k).and_then(|v| v.as_str()).map(|s| s.to_string());
            let hours: Vec<u32> = item
                .get("userPromptHours")
                .and_then(|v| v.as_array())
                .map(|a| a.iter().map(|x| x.as_u64().unwrap_or(0) as u32).collect())
                .unwrap_or_default();
            sessions.push(UsageSession {
                source: get_s("source"),
                project: get_s("project"),
                duration_seconds: get_u("durationSeconds"),
                active_seconds: get_u("activeSeconds"),
                message_count: get_u("messageCount"),
                user_message_count: get_u("userMessageCount"),
                user_prompt_hours: hours,
                first_message_at: get_s_opt("firstMessageAt"),
                last_message_at: get_s_opt("lastMessageAt"),
            });
        }
    }

    summarize(provider, buckets, sessions)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture_body() -> Value {
        serde_json::json!({
            "buckets": [
                {"source":"claude-code","model":"glm-x-preview","bucketStart":"2026-06-13T00:00:00.000Z",
                 "inputTokens":469973213,"outputTokens":1221482,"cachedInputTokens":524638592,
                 "reasoningOutputTokens":0,"totalTokens":471194695,"estimatedCost":0},
                {"source":"codex","model":"gpt-5.5","bucketStart":"2026-06-13T00:00:00.000Z",
                 "inputTokens":2103735,"outputTokens":93619,"cachedInputTokens":11710848,
                 "reasoningOutputTokens":61450,"totalTokens":2258804,"estimatedCost":21.026169},
                {"source":"zcode","model":"GLM-5.2","bucketStart":"2026-06-14T00:00:00.000Z",
                 "inputTokens":68897,"outputTokens":11779,"cachedInputTokens":1955840,
                 "reasoningOutputTokens":0,"totalTokens":80676,"estimatedCost":0.4977578},
                {"source":"claude-code","model":"claude-opus-4-8","bucketStart":"2026-06-15T00:00:00.000Z",
                 "inputTokens":135,"outputTokens":58928,"cachedInputTokens":17067150,
                 "reasoningOutputTokens":0,"totalTokens":59063,"estimatedCost":10.00745}
            ],
            "sessions": [
                {"source":"claude-code","project":"mytome","durationSeconds":31658,"activeSeconds":300,
                 "messageCount":747,"userMessageCount":257,
                 // 24 元素:第 9 点(=9 点)60 分钟最多
                 "userPromptHours":[0,0,0,0,0,0,0,0,0,60,0,0,0,0,0,0,0,0,0,0,0,0,0,0]},
                {"source":"codex","project":"other","durationSeconds":1200,"activeSeconds":180,
                 "messageCount":100,"userMessageCount":20,
                 "userPromptHours":[0,0,0,0,0,0,0,0,0,30,0,0,0,0,0,0,0,0,0,0,0,0,0,0]}
            ],
            "hasAnyData": true
        })
    }

    #[test]
    fn parses_buckets_and_sums_cost_and_tokens() {
        let s = parse_vibeusage_body("vibeusage", &fixture_body());
        assert!(s.success);
        assert_eq!(s.buckets.len(), 4);
        assert!((s.total_cost - 31.5313768).abs() < 1e-4, "total_cost={}", s.total_cost);
        assert_eq!(s.total_tokens, 473593238);
    }

    #[test]
    fn groups_by_source_descending_cost() {
        let s = parse_vibeusage_body("vibeusage", &fixture_body());
        assert_eq!(s.by_source.len(), 3);
        assert_eq!(s.by_source[0].key, "codex");
        assert_eq!(s.by_source[1].key, "claude-code");
        assert_eq!(s.by_source[2].key, "zcode");
    }

    #[test]
    fn groups_by_day_ascending_for_trend() {
        let s = parse_vibeusage_body("vibeusage", &fixture_body());
        assert_eq!(s.by_day.len(), 3);
        assert_eq!(s.by_day[0].key, "2026-06-13");
        assert_eq!(s.by_day[2].key, "2026-06-15");
    }

    #[test]
    fn hour_distribution_from_sessions() {
        let s = parse_vibeusage_body("vibeusage", &fixture_body());
        // 24 个小时桶
        assert_eq!(s.by_hour.len(), 24);
        // 9 点 = 60+30 = 90 分钟(峰值)
        assert_eq!(s.by_hour[9].minutes, 90, "9点应为90分钟");
        assert_eq!(s.by_hour[0].minutes, 0);
        assert_eq!(s.peak_hour, Some(9), "峰值时段应为9点");
    }

    #[test]
    fn session_stats_aggregated() {
        let s = parse_vibeusage_body("vibeusage", &fixture_body());
        assert_eq!(s.session_count, 2);
        // active_seconds: 300 + 180 = 480 秒 = 8 分钟
        assert_eq!(s.total_active_minutes, 8);
        // messages: 747 + 100
        assert_eq!(s.total_messages, 847);
    }

    #[test]
    fn date_range_correct() {
        let s = parse_vibeusage_body("vibeusage", &fixture_body());
        let (a, b) = s.date_range.expect("应有日期范围");
        assert_eq!(a, "2026-06-13");
        assert_eq!(b, "2026-06-15");
    }

    #[test]
    fn missing_buckets_is_error_not_panic() {
        let body = serde_json::json!({"hasAnyData": false});
        let s = parse_vibeusage_body("vibeusage", &body);
        assert!(!s.success);
        assert!(s.buckets.is_empty());
    }

    #[test]
    fn empty_buckets_is_success_with_zero_totals() {
        let body = serde_json::json!({"buckets": [], "sessions": [], "hasAnyData": false});
        let s = parse_vibeusage_body("vibeusage", &body);
        assert!(s.success);
        assert_eq!(s.total_cost, 0.0);
        assert_eq!(s.total_tokens, 0);
        assert_eq!(s.by_hour.len(), 24);
        assert!(s.peak_hour.is_none());
    }

    /// 端到端:用真实 key 调 vibecafe.ai。手动跑:
    ///   VIBEUSAGE_TEST_KEY=vbu_xxx cargo test --manifest-path src-tauri/Cargo.toml e2e_vibeusage -- --ignored --nocapture
    #[tokio::test]
    #[ignore]
    async fn e2e_vibeusage() {
        let key = std::env::var("VIBEUSAGE_TEST_KEY").unwrap_or_default();
        assert!(!key.is_empty(), "set VIBEUSAGE_TEST_KEY");
        let s = query_vibeusage(&key, 0).await;
        assert!(s.success, "e2e failed: {:?}", s.error);
        eprintln!(
            "E2E OK: buckets={} sessions={} cost=${:.2} tokens={} peak={:?} range={:?}",
            s.buckets.len(), s.session_count, s.total_cost, s.total_tokens, s.peak_hour, s.date_range
        );
    }
}
