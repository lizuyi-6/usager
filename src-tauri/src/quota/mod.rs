//! 订阅额度数据类型(移植自 cc-switch subscription.rs,字段改名 provider 更语义化)
//! 三厂商(智谱/Kimi/MiniMax)共用同一套类型,前端按 tiers 渲染。
pub mod zhipu;
pub mod kimi;
pub mod minimax;
pub mod vibeusage;

use serde::{Deserialize, Serialize};

/// 凭据状态
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum CredentialStatus {
    Valid,
    Expired,
    NotFound,
    ParseError,
}

/// 单个限速窗口(5 小时 / 周 / MCP 月度)
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuotaTier {
    /// five_hour | weekly_limit | mcp_monthly
    pub name: String,
    /// 已用百分比 0–100
    pub utilization: f64,
    /// ISO 8601 重置时间
    pub resets_at: Option<String>,
}

/// 超额使用(智谱暂无,留作 Kimi/MiniMax 或未来扩展)
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtraUsage {
    pub is_enabled: bool,
    pub monthly_limit: Option<f64>,
    pub used_credits: Option<f64>,
    pub utilization: Option<f64>,
    pub currency: Option<String>,
}

/// 订阅额度查询结果
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubscriptionQuota {
    pub provider: String,
    pub credential_status: CredentialStatus,
    /// 智谱:套餐等级(lite/pro/max)
    pub credential_message: Option<String>,
    pub success: bool,
    pub tiers: Vec<QuotaTier>,
    pub extra_usage: Option<ExtraUsage>,
    pub error: Option<String>,
    /// 毫秒时间戳
    pub queried_at: Option<i64>,
}

impl SubscriptionQuota {
    pub fn not_found(provider: &str) -> Self {
        Self {
            provider: provider.to_string(),
            credential_status: CredentialStatus::NotFound,
            credential_message: None,
            success: false,
            tiers: vec![],
            extra_usage: None,
            error: None,
            queried_at: None,
        }
    }
}

pub(crate) fn now_millis() -> i64 {
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

pub(crate) fn millis_to_iso8601(ms: i64) -> Option<String> {
    chrono::DateTime::from_timestamp(ms / 1000, ((ms % 1000) * 1_000_000) as u32)
        .map(|dt| dt.to_rfc3339())
}
