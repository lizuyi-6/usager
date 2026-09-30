//! provider 共用 HTTP 管道:建 client → 发请求 → 状态码分诊。
//!
//! 五个 provider(zhipu/kimi/minimax/vibeusage/huoshan)原本各持一份
//! 几乎相同的 send/status/text 样板,统一收口在此。
//! 约定:2xx 返回响应体文本;401/403 归为 Auth(凭据失效);
//! 其余非 2xx 归为 Status 并携带响应体,由各 provider 按自身语义降级
//! (huoshan 需要从 4xx 响应体里解析业务错误码)。

/// 一次 provider API 请求的完整描述(方法/URL/头/超时/体)。
pub(crate) struct ApiRequest {
    pub method: reqwest::Method,
    pub url: String,
    pub headers: Vec<(&'static str, String)>,
    pub timeout_secs: u64,
    pub body: Option<String>,
}

/// 共用管道的错误分类。
pub(crate) enum FetchError {
    /// 401/403:凭据被拒。
    Auth { code: u16, body: String },
    /// 其它非 2xx(响应体带上,部分厂商错误体也是 JSON)。
    Status { code: u16, body: String },
    /// 网络/发送失败。
    Network(String),
    /// reqwest client 构建失败。
    Build(String),
}

/// 发请求并读取响应体。成功(2xx)返回文本,失败返回分类错误。
pub(crate) async fn fetch_text(req: ApiRequest) -> Result<String, FetchError> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(req.timeout_secs))
        .build()
        .map_err(|e| FetchError::Build(e.to_string()))?;
    let mut rb = client.request(req.method, &req.url);
    for (k, v) in &req.headers {
        rb = rb.header(*k, v);
    }
    if let Some(b) = req.body {
        rb = rb.body(b);
    }
    let resp = rb
        .send()
        .await
        .map_err(|e| FetchError::Network(e.to_string()))?;
    let status = resp.status();
    let text = resp.text().await.unwrap_or_default();
    if status == reqwest::StatusCode::UNAUTHORIZED || status == reqwest::StatusCode::FORBIDDEN {
        return Err(FetchError::Auth { code: status.as_u16(), body: text });
    }
    if !status.is_success() {
        return Err(FetchError::Status { code: status.as_u16(), body: text });
    }
    Ok(text)
}
