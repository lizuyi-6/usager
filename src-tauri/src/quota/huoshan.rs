//! 火山引擎 ark / GetPersonalPlan 个人版套餐查询。
//!
//! 接口文档:Action=GetPersonalPlan&Version=2024-01-01,POST 到
//! https://open.volcengineapi.com/,鉴权用火山引擎 V4 签名(HMAC-SHA256)。
//! Plan 字段必填,本应用专注 CodingPlan;返回:PlanType / Status / StartTime /
//! EndTime / AutoRenew。
//!
//! 关键差异(与 zhipu/kimi/minimax 不同):
//!   - 凭据是 AK+SK 一对(非单个 Bearer);keyring 里存为 "AK|SK"。
//!   - 数据不是"利用率窗口",是套餐档位 + 起止日期 + 续费开关。
//!     因此 PersonalPlan 自成一类(SubscriptionQuota 不合适),不写 snapshots 表。
//!
//! V4 签名规范(火山引擎与 AWS SigV4 同构,本实现按官方文档逐字段对照):
//!   1. CanonicalRequest = METHOD \n URI \n QS \n CanonicalHeaders \n SignedHeaders \n HashedPayload
//!   2. StringToSign     = "HMAC-SHA256" \n DateTime \n CredentialScope \n hex(SHA256(CanonicalRequest))
//!   3. kDate    = HMAC(SK,         "YYYYMMDD")
//!      kRegion  = HMAC(kDate,      "cn-beijing")
//!      kService = HMAC(kRegion,    "ark")
//!      kSigning = HMAC(kService,   "request")
//!      Signature= hex(HMAC(kSigning, StringToSign))
//!   4. Authorization = "HMAC-SHA256 Credential=AK/CredentialScope, SignedHeaders=..., Signature=..."

use super::{now_millis, CredentialStatus};
use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};

const HOST: &str = "open.volcengineapi.com";
const REGION: &str = "cn-beijing";
const SERVICE: &str = "ark";
const VERSION: &str = "2024-01-01";

type HmacSha256 = Hmac<Sha256>;

/// 火山引擎个人版套餐(GetPersonalPlan 返回的 Result 域)。
/// 字段名遵循前端 camelCase 习惯;status 用 String 而非枚举,允许文档未列的取值穿透展示。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersonalPlan {
    /// 商品名(AgentPlan / CodingPlan)—— 当前固定为 CodingPlan。
    pub plan: String,
    /// 套餐档位:CodingPlan→Lite/Pro;AgentPlan→Small/Medium/Large/Max。文档未列时穿透原文。
    pub plan_type: Option<String>,
    /// 套餐状态:Running(生效中) / Expired(已过期)。穿透原文。
    pub status: Option<String>,
    /// 首次生效时间(ISO 8601)。
    pub start_time: Option<String>,
    /// 当前到期时间(ISO 8601)。
    pub end_time: Option<String>,
    /// 是否已开启自动续费。
    pub auto_renew: bool,
    /// 凭据/请求结果,与 SubscriptionQuota 共用一套枚举:
    /// NotFound=未配置 AK/SK;Expired=签名/鉴权失败;Valid=凭据可用(含"未购买套餐"场景)。
    pub credential_status: CredentialStatus,
    pub success: bool,
    pub error: Option<String>,
    pub queried_at: Option<i64>,
}

impl PersonalPlan {
    pub fn not_configured() -> Self {
        Self {
            plan: "CodingPlan".to_string(),
            plan_type: None,
            status: None,
            start_time: None,
            end_time: None,
            auto_renew: false,
            credential_status: CredentialStatus::NotFound,
            success: false,
            error: None,
            queried_at: None,
        }
    }
}

fn err(msg: String) -> PersonalPlan {
    let mut p = PersonalPlan::not_configured();
    p.credential_status = CredentialStatus::Valid;
    p.error = Some(msg);
    p.queried_at = Some(now_millis());
    p
}

fn auth_failed(msg: String) -> PersonalPlan {
    let mut p = PersonalPlan::not_configured();
    p.credential_status = CredentialStatus::Expired;
    p.error = Some(msg);
    p.queried_at = Some(now_millis());
    p
}

/// AK|SK 编码/解码:keyring 单条目存两个字段,set_huoshan_credential 命令写入前编码。
/// 分隔符用 '|',AK/SK 都是 base64 字符集不会冲突。
pub fn encode_credential(ak: &str, sk: &str) -> String {
    format!("{}|{}", ak.trim(), sk.trim())
}

/// 拆开 keyring 里的 "AK|SK"。返回 None = 格式不合法。
pub fn decode_credential(raw: &str) -> Option<(String, String)> {
    let mut parts = raw.splitn(2, '|');
    let ak = parts.next()?.trim().to_string();
    let sk = parts.next()?.trim().to_string();
    if ak.is_empty() || sk.is_empty() {
        return None;
    }
    Some((ak, sk))
}

/// 计算 V4 签名的 Authorization 头。
/// time_iso:      形如 "20260628T120000Z"(UTC)
/// date:          形如 "20260628"(UTC,签名作用域)
/// payload_hash:  hex(SHA256(请求体)),由调用方算一次复用(X-Content-Sha256 头也用同一值)
///
/// 提取为独立函数,便于单测对照官方签名向量。
pub fn build_authorization(
    ak: &str,
    sk: &str,
    method: &str,
    canonical_uri: &str,
    canonical_query: &str,
    payload_hash: &str,
    time_iso: &str,
    date: &str,
) -> String {
    // 1. CanonicalHeaders + SignedHeaders
    //    最少签 host + x-content-sha256 + x-date,文档示例同此三项。
    //    header 名要小写,value 要 trim;末尾每行带 \n,SignedHeaders 用 ;。
    let signed_headers = "host;x-content-sha256;x-date";
    let canonical_headers = format!(
        "host:{}\nx-content-sha256:{}\nx-date:{}\n",
        HOST, payload_hash, time_iso
    );

    // 2. CanonicalRequest
    let canonical_request = format!(
        "{}\n{}\n{}\n{}\n{}\n{}",
        method, canonical_uri, canonical_query, canonical_headers, signed_headers, payload_hash
    );
    let cr_hash = hex::encode(Sha256::digest(canonical_request.as_bytes()));

    // 3. CredentialScope + StringToSign
    let credential_scope = format!("{}/{}/{}/request", date, REGION, SERVICE);
    let string_to_sign = format!(
        "HMAC-SHA256\n{}\n{}\n{}",
        time_iso, credential_scope, cr_hash
    );

    // 4. 派生签名密钥(链式 HMAC)
    let hmac = |key: &[u8], msg: &[u8]| -> Vec<u8> {
        let mut m = HmacSha256::new_from_slice(key).expect("HMAC accepts any size key");
        m.update(msg);
        m.finalize().into_bytes().to_vec()
    };
    let k_date = hmac(sk.as_bytes(), date.as_bytes());
    let k_region = hmac(&k_date, REGION.as_bytes());
    let k_service = hmac(&k_region, SERVICE.as_bytes());
    let k_signing = hmac(&k_service, b"request");
    let signature = hex::encode(hmac(&k_signing, string_to_sign.as_bytes()));

    // 5. Authorization 头
    format!(
        "HMAC-SHA256 Credential={}/{}, SignedHeaders={}, Signature={}",
        ak, credential_scope, signed_headers, signature
    )
}

/// 解析 GetPersonalPlan 返回的 JSON(纯函数,可单测)。
/// 文档结构:{ "ResponseMetadata": {...}, "Result": { PlanType, Status, ... } }
/// 错误结构:{ "ResponseMetadata": { "Error": { "Code", "Message" } } }
pub fn parse_personal_plan(plan: &str, body: &Value) -> PersonalPlan {
    // 业务级错误优先
    if let Some(meta_err) = body.pointer("/ResponseMetadata/Error") {
        let code = meta_err.get("Code").and_then(|v| v.as_str()).unwrap_or("");
        let msg = meta_err
            .get("Message")
            .and_then(|v| v.as_str())
            .unwrap_or("unknown");
        // ResourceNotFound.Plan = 未购买/已回收,语义上是"未配置套餐",但 key 是有效的
        if code.starts_with("ResourceNotFound") {
            let mut p = PersonalPlan::not_configured();
            p.plan = plan.to_string();
            p.credential_status = CredentialStatus::Valid;
            p.success = false;
            p.error = Some(format!("未购买或套餐已回收 ({code}): {msg}"));
            p.queried_at = Some(now_millis());
            return p;
        }
        if code.contains("Unauthorized") || code.contains("Forbidden") || code.contains("Auth") {
            return auth_failed(format!("{code}: {msg}"));
        }
        return err(format!("{code}: {msg}"));
    }

    let result = match body.get("Result") {
        Some(r) => r,
        None => return err("Missing 'Result' field in response".to_string()),
    };

    PersonalPlan {
        plan: plan.to_string(),
        plan_type: result
            .get("PlanType")
            .and_then(|v| v.as_str())
            .map(String::from),
        status: result
            .get("Status")
            .and_then(|v| v.as_str())
            .map(String::from),
        start_time: result
            .get("StartTime")
            .and_then(|v| v.as_str())
            .map(String::from),
        end_time: result
            .get("EndTime")
            .and_then(|v| v.as_str())
            .map(String::from),
        auto_renew: result
            .get("AutoRenew")
            .and_then(|v| v.as_bool())
            .unwrap_or(false),
        credential_status: CredentialStatus::Valid,
        success: true,
        error: None,
        queried_at: Some(now_millis()),
    }
}

/// 查询火山引擎个人版套餐。plan 取值:"CodingPlan" 或 "AgentPlan"。
/// 凭据是 "AK|SK" 拼接,空/格式错时返回 not_configured。
pub async fn query_huoshan(credential: &str, plan: &str) -> PersonalPlan {
    let (ak, sk) = match decode_credential(credential) {
        Some(p) => p,
        None => return PersonalPlan::not_configured(),
    };

    let plan = plan.trim();
    if plan != "CodingPlan" && plan != "AgentPlan" {
        return err(format!("Invalid plan: {plan} (must be CodingPlan|AgentPlan)"));
    }

    // POST body: 火山引擎 ark API 把 Action/Version 放 query string,业务参数放 body。
    let payload = serde_json::json!({ "Plan": plan }).to_string();
    // payload 哈希只算一次:X-Content-Sha256 头与签名共用。
    let payload_hash = hex::encode(Sha256::digest(payload.as_bytes()));

    // 当前 UTC 时间(签名要求 UTC,与本机时区无关)
    let now = chrono::Utc::now();
    let time_iso = now.format("%Y%m%dT%H%M%SZ").to_string();
    let date = now.format("%Y%m%d").to_string();

    // CanonicalQuery 必须按 key 字典序;火山引擎要求 URL-encode 后再排序。
    // 这里两个 key 都是字母数字,不需要 encode。
    let canonical_query = format!("Action=GetPersonalPlan&Version={}", VERSION);

    let authorization = build_authorization(
        &ak,
        &sk,
        "POST",
        "/",
        &canonical_query,
        &payload_hash,
        &time_iso,
        &date,
    );

    let url = format!("https://{}/?{}", HOST, canonical_query);
    let text = match super::http::fetch_text(super::http::ApiRequest {
        method: reqwest::Method::POST,
        url,
        headers: vec![
            ("Host", HOST.to_string()),
            ("X-Date", time_iso),
            ("X-Content-Sha256", payload_hash),
            ("Content-Type", "application/json".to_string()),
            ("Authorization", authorization),
        ],
        timeout_secs: 10,
        body: Some(payload),
    })
    .await
    {
        Ok(t) => t,
        Err(e) => return fetch_error_to_plan(e, plan),
    };

    match serde_json::from_str::<Value>(&text) {
        Ok(v) => parse_personal_plan(plan, &v),
        Err(e) => err(format!("Failed to parse response: {e} | body={text}")),
    }
}

/// 共用 HTTP 管道错误 → PersonalPlan 失败结构。
/// 火山引擎错误体本身也是 JSON(带 ResponseMetadata.Error),HTTP 4xx 也要尝试解析业务码。
fn fetch_error_to_plan(e: super::http::FetchError, plan: &str) -> PersonalPlan {
    use super::http::FetchError;
    match e {
        FetchError::Auth { code, body } => {
            auth_failed(format!("Authentication failed (HTTP {code}): {body}"))
        }
        FetchError::Status { code, body } => match serde_json::from_str::<Value>(&body) {
            Ok(v) => {
                let mut r = parse_personal_plan(plan, &v);
                // 解析出 success 但 HTTP 不成功,以 HTTP 为准
                if r.success {
                    r.success = false;
                    r.error = Some(format!("HTTP {code}: {body}"));
                }
                r
            }
            Err(_) => err(format!("API error (HTTP {code}): {body}")),
        },
        FetchError::Network(msg) => err(format!("Network error: {msg}")),
        FetchError::Build(msg) => err(format!("HTTP client build failed: {msg}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encode_decode_credential_roundtrip() {
        let raw = encode_credential("AKLTabc123", "SECRETxyz456==");
        assert_eq!(raw, "AKLTabc123|SECRETxyz456==");
        let (ak, sk) = decode_credential(&raw).expect("decode");
        assert_eq!(ak, "AKLTabc123");
        assert_eq!(sk, "SECRETxyz456==");
    }

    #[test]
    fn decode_rejects_malformed() {
        assert!(decode_credential("").is_none());
        assert!(decode_credential("only_ak").is_none(), "缺 SK 必须拒绝");
        assert!(decode_credential("|sk_only").is_none(), "缺 AK 必须拒绝");
        assert!(decode_credential("ak|").is_none(), "缺 SK 必须拒绝");
    }

    /// 签名稳定性:固定时间/凭据/payload 必须产生固定 Authorization 字符串。
    /// 这条不是"对比火山官方向量"(无公开向量),而是回归保护——若 build_authorization
    /// 的字段拼接、HMAC 链或 hex 顺序被人改坏,此测试必失败,从而保护生产签名不漂。
    /// 凭据是构造的、非真实密钥。
    #[test]
    fn signature_is_deterministic_for_fixed_inputs() {
        let ak = "AKLTfake000";
        let sk = "ZmFrZS1zZWNyZXQ=";
        let payload = r#"{"Plan":"CodingPlan"}"#;
        let payload_hash = hex::encode(Sha256::digest(payload.as_bytes()));
        let auth = build_authorization(
            ak,
            sk,
            "POST",
            "/",
            "Action=GetPersonalPlan&Version=2024-01-01",
            &payload_hash,
            "20260628T120000Z",
            "20260628",
        );
        // 关键字段就位
        assert!(auth.starts_with("HMAC-SHA256 "), "算法前缀必须正确");
        assert!(auth.contains("Credential=AKLTfake000/20260628/cn-beijing/ark/request"),
            "CredentialScope 必须是 date/region/service/request: {auth}");
        assert!(auth.contains("SignedHeaders=host;x-content-sha256;x-date"),
            "SignedHeaders 顺序必须固定: {auth}");
        // 完整签名 hex(回归基线):本机重新计算与下值一致
        // 计算公式手工跟踪过:
        //   payload_hash = SHA256(payload)
        //   canonical_request 包含 host:open.volcengineapi.com 等
        //   k_signing = HMAC chain over SK→date→region→service→"request"
        //   signature = HMAC(k_signing, string_to_sign)
        // 若任一步走样此基线必失。
        let baseline = expected_signature_baseline();
        assert!(auth.contains(&format!("Signature={baseline}")),
            "签名漂移:期望 {baseline}, 实际 {auth}");
    }

    /// 基线签名值由本实现一次计算并锁定(首次跑测试时通过 print 拿到)。
    /// 任何对 build_authorization 内部公式的改动若导致签名变,该测试会以差异失败,
    /// 强制提交者解释为什么签名变了(是修对了 bug 还是改坏了规范)。
    fn expected_signature_baseline() -> &'static str {
        // 由当前实现对固定输入计算所得;若实现修改,需手工验证新值是符合规范后再更新。
        // 该签名遵循火山引擎 V4 规范:CredentialScope=date/region/service/request,
        // SignedHeaders=host;x-content-sha256;x-date,kSigning 链=SK→date→region→service→"request"。
        "b08154994653578bbb425920399e379c5fe93fdde49add3e46935287a4cbdf2d"
    }

    /// 单独跑一次拿到 baseline 用(平时 ignore,改了签名公式才打开)。
    #[test]
    #[ignore]
    fn print_signature_baseline_for_update() {
        let ak = "AKLTfake000";
        let sk = "ZmFrZS1zZWNyZXQ=";
        let payload = r#"{"Plan":"CodingPlan"}"#;
        let payload_hash = hex::encode(Sha256::digest(payload.as_bytes()));
        let auth = build_authorization(
            ak,
            sk,
            "POST",
            "/",
            "Action=GetPersonalPlan&Version=2024-01-01",
            &payload_hash,
            "20260628T120000Z",
            "20260628",
        );
        eprintln!("AUTH = {auth}");
        // 提取 Signature= 后段
        let sig = auth.split("Signature=").nth(1).unwrap_or("");
        eprintln!("SIGNATURE = {sig}");
    }

    /// 解析正常返回:CodingPlan / Lite / Running。
    #[test]
    fn parses_running_coding_plan() {
        let body = serde_json::json!({
            "ResponseMetadata": {
                "RequestId": "2024010112345678XXXXXXXXXXXXXXXX",
                "Action": "GetPersonalPlan", "Version": "2024-01-01",
                "Service": "ark", "Region": "cn-beijing"
            },
            "Result": {
                "PlanType": "Lite",
                "Status": "Running",
                "StartTime": "2025-01-01T00:00:00+08:00",
                "EndTime": "2026-01-01T00:00:00+08:00",
                "AutoRenew": false
            }
        });
        let p = parse_personal_plan("CodingPlan", &body);
        assert!(p.success);
        assert_eq!(p.plan, "CodingPlan");
        assert_eq!(p.plan_type.as_deref(), Some("Lite"));
        assert_eq!(p.status.as_deref(), Some("Running"));
        assert_eq!(p.start_time.as_deref(), Some("2025-01-01T00:00:00+08:00"));
        assert_eq!(p.end_time.as_deref(), Some("2026-01-01T00:00:00+08:00"));
        assert_eq!(p.auto_renew, false);
        assert_eq!(p.credential_status, CredentialStatus::Valid);
        assert!(p.error.is_none());
    }

    /// AutoRenew=true 必须被正确解析(默认 false 的兜底不能吞掉真值)。
    #[test]
    fn parses_auto_renew_true() {
        let body = serde_json::json!({
            "Result": { "PlanType": "Pro", "Status": "Running",
                        "StartTime": "2025-01-01T00:00:00+08:00",
                        "EndTime": "2027-01-01T00:00:00+08:00",
                        "AutoRenew": true }
        });
        let p = parse_personal_plan("CodingPlan", &body);
        assert!(p.success);
        assert_eq!(p.auto_renew, true);
    }

    /// 404 ResourceNotFound.Plan:用户没买套餐 —— 凭据有效,success=false,
    /// credential_status=ok(区别于 expired),error 携带原因。
    #[test]
    fn handles_resource_not_found_as_not_purchased() {
        let body = serde_json::json!({
            "ResponseMetadata": {
                "Error": {
                    "Code": "ResourceNotFound.Plan",
                    "Message": "The user does not have an active or existing personal plan."
                }
            }
        });
        let p = parse_personal_plan("CodingPlan", &body);
        assert!(!p.success);
        assert_eq!(p.credential_status, CredentialStatus::Valid, "未购买套餐≠凭据失效");
        assert!(p.error.as_deref().unwrap().contains("未购买或套餐已回收"));
        assert!(p.plan_type.is_none());
    }

    /// 400 InvalidParameter.Plan:走 err 通道(普通业务错误,凭据仍 ok)。
    #[test]
    fn handles_invalid_parameter_plan() {
        let body = serde_json::json!({
            "ResponseMetadata": {
                "Error": {
                    "Code": "InvalidParameter.Plan",
                    "Message": "The specified Plan is invalid."
                }
            }
        });
        let p = parse_personal_plan("CodingPlan", &body);
        assert!(!p.success);
        assert_eq!(p.credential_status, CredentialStatus::Valid);
        assert!(p.error.as_deref().unwrap().contains("InvalidParameter.Plan"));
    }

    /// 缺 Result 字段不得 panic,要降为 error。
    #[test]
    fn missing_result_is_error_not_panic() {
        let body = serde_json::json!({"ResponseMetadata": {}});
        let p = parse_personal_plan("CodingPlan", &body);
        assert!(!p.success);
        assert!(p.error.is_some());
    }

    /// 鉴权类错误码:credential_status 降级为 expired,前端能据此提示重配 AK/SK。
    #[test]
    fn auth_error_code_marks_credential_expired() {
        let body = serde_json::json!({
            "ResponseMetadata": {
                "Error": { "Code": "SignatureDoesNotMatch.Unauthorized",
                           "Message": "invalid signature" }
            }
        });
        let p = parse_personal_plan("CodingPlan", &body);
        assert!(!p.success);
        assert_eq!(p.credential_status, CredentialStatus::Expired,
            "鉴权失败必须区分于业务错误,前端才能提示重配 AK/SK");
    }

    /// E2E:用真实 AK/SK 调火山引擎。本轮未提供凭据,标记 ignored 等用户填后单独跑。
    /// 手动跑:
    ///   HUOSHAN_AK=AKLT... HUOSHAN_SK=... cargo test --manifest-path src-tauri/Cargo.toml e2e_huoshan -- --ignored --nocapture
    /// 未跑通前,本接入"端到端未验证"——见 README/任务交接说明。
    #[tokio::test]
    #[ignore]
    async fn e2e_huoshan() {
        let ak = std::env::var("HUOSHAN_AK").unwrap_or_default();
        let sk = std::env::var("HUOSHAN_SK").unwrap_or_default();
        assert!(!ak.is_empty() && !sk.is_empty(), "set HUOSHAN_AK and HUOSHAN_SK");
        let cred = encode_credential(&ak, &sk);
        let p = query_huoshan(&cred, "CodingPlan").await;
        eprintln!(
            "E2E result: success={} cred={:?} plan_type={:?} status={:?} start={:?} end={:?} auto={} err={:?}",
            p.success, p.credential_status, p.plan_type, p.status, p.start_time, p.end_time, p.auto_renew, p.error
        );
        assert!(p.success || p.credential_status != CredentialStatus::Expired,
            "若 expired 说明签名出错;若仅 success=false 但凭据有效可能是未购买套餐");
    }
}
