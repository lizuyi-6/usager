//! 本地存储:凭据加密(keyring)+ 配置(JSON)+ 历史快照(SQLite)。
pub mod db;
pub mod keyring;
pub mod settings;

/// 应用数据目录(%CONFIG%/mytome),不存在则创建。
/// settings.json 与 history.db 共用此目录。
pub(crate) fn data_dir() -> std::path::PathBuf {
    let dir = dirs::config_dir()
        .unwrap_or_else(|| std::path::PathBuf::from("."))
        .join("mytome");
    let _ = std::fs::create_dir_all(&dir);
    dir
}
