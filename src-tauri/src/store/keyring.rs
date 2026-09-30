//! 凭据加密存储(keyring → Windows 凭据管理器 / DPAPI)。
//! key 永不明文落盘:只存在系统凭据库。settings.json 里只存非敏感配置。
use keyring::Entry;
use std::error::Error;

type R<T> = Result<T, Box<dyn Error>>;

const SERVICE: &str = "com.mytome.app";

fn entry(provider: &str) -> R<Entry> {
    Ok(Entry::new(SERVICE, provider)?)
}

/// 保存某厂商的 api key 到系统凭据库。
pub fn set_key(provider: &str, api_key: &str) -> R<()> {
    if api_key.is_empty() {
        return delete_key(provider);
    }
    entry(provider)?.set_password(api_key)?;
    Ok(())
}

/// 读取某厂商的 api key。无则返回 None。
pub fn get_key(provider: &str) -> R<Option<String>> {
    match entry(provider)?.get_password() {
        Ok(s) => Ok(Some(s)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.into()),
    }
}

/// 读凭据并把存储层错误转成统一的失败文案。
/// 各查询命令的 keyring 前奏共用此入口(错误直接进结果结构的 error 字段)。
pub fn get_credential(provider: &str) -> Result<Option<String>, String> {
    get_key(provider).map_err(|e| format!("credential store error: {e}"))
}

/// 删除某厂商的 api key。
pub fn delete_key(provider: &str) -> R<()> {
    match entry(provider)?.delete_credential() {
        Ok(()) => Ok(()),
        Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 真实 keyring 读写往返测试(默认 ignored,需真实系统凭据库)。
    /// 验证 set_key 后 get_key 能读回。手动跑:
    ///   cargo test --manifest-path src-tauri/Cargo.toml keyring_roundtrip -- --ignored --nocapture
    #[test]
    #[ignore]
    fn keyring_roundtrip() {
        let prov = "zhipu_test";
        let val = "test-key-12345";
        // 先清理
        let _ = delete_key(prov);
        match set_key(prov, val) {
            Ok(()) => eprintln!("set_key OK"),
            Err(e) => panic!("set_key failed: {e}"),
        }
        match get_key(prov) {
            Ok(Some(k)) => {
                assert_eq!(k, val, "读回的 key 不一致");
                eprintln!("roundtrip OK, read back len={}", k.len());
            }
            Ok(None) => panic!("set_key 成功但 get_key 返回 None —— keyring 写入静默失败!"),
            Err(e) => panic!("get_key error: {e}"),
        }
        let _ = delete_key(prov);
    }
}
