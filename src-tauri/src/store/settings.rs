//! 非敏感配置:存 JSON 到 app data 目录。凭据(api key)不在这里,在 keyring。
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::error::Error;

type R<T> = Result<T, Box<dyn Error>>;

/// 单个模式下的窗口尺寸(逻辑像素)
#[derive(Debug, Clone, Copy, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct WindowSize {
    pub w: u32,
    pub h: u32,
}

/// 桌宠窗口在屏幕上的位置(物理像素)。None = 默认主屏右下角。
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PetPosition {
    pub x: i32,
    pub y: i32,
}

/// 应用设置(默认值见 Default:轮询 5 分钟、告警阈值 90%、可选功能全关)。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    /// 已配置的厂商列表(用户填过 key 的)
    pub providers: Vec<String>,
    /// 轮询间隔,秒(默认 300 = 5 分钟;最小 60)
    pub poll_interval_sec: u64,
    /// 告警阈值,百分比(默认 90)
    pub alarm_threshold: u8,
    /// 开机自启(默认关)
    pub autostart: bool,
    /// 置顶(默认关)
    pub always_on_top: bool,
    /// 点击穿透(默认关)
    pub click_through: bool,
    /// 窗口卡片透明度 0.5–1.0(默认 0.92)
    pub opacity: f32,
    /// 主题:"system" | "light" | "dark"(默认 system)
    pub theme: String,
    /// 各模式下的窗口尺寸记忆(key: "compact" | "normal" | "expanded")
    pub window_sizes: HashMap<String, WindowSize>,
    /// 上次退出时的窗口模式("compact" | "normal" | "expanded")
    pub last_mode: String,
    /// 紧凑模式样式("card" | "ring" | "bar" | "pill",默认 card)
    pub compact_style: String,
    /// 用量统计自动同步间隔,秒(默认 1800 = 30 分钟;最小 60)。0=不同步。
    /// 语义:到点先跑 `vibe-usage sync` 上传本地新用量,再拉远端展示。
    pub usage_sync_interval_sec: u64,
    /// 点 × 时的行为:true=缩到系统托盘(默认),false=真退出。
    pub close_to_tray: bool,
    /// 是否已提示过"已最小化到托盘"(仅首次提示,避免每次都弹)。true=已提示过。
    pub tray_hint_shown: bool,
    /// 桌宠开关(默认开;随应用启动显示,托盘可临时隐藏)。
    pub pet_enabled: bool,
    /// 桌宠缩放(1.0 = 原始 192×208 精灵)。
    pub pet_scale: f32,
    /// 桌宠随机漫步(默认开)。
    pub pet_wander: bool,
    /// 桌宠上次拖拽后的位置(物理像素);重启恢复。
    pub pet_position: Option<PetPosition>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            providers: vec![],
            poll_interval_sec: 300,
            alarm_threshold: 90,
            autostart: false,
            always_on_top: false,
            click_through: false,
            opacity: 0.92,
            theme: "system".to_string(),
            window_sizes: HashMap::new(),
            last_mode: "normal".to_string(),
            compact_style: "card".to_string(),
            usage_sync_interval_sec: 1800,
            close_to_tray: true,
            tray_hint_shown: false,
            pet_enabled: true,
            pet_scale: 1.0,
            pet_wander: true,
            pet_position: None,
        }
    }
}

fn settings_path() -> std::path::PathBuf {
    super::data_dir().join("settings.json")
}

pub fn load() -> Settings {
    match std::fs::read_to_string(settings_path()) {
        Ok(s) => serde_json::from_str(&s).unwrap_or_default(),
        Err(_) => Settings::default(),
    }
}

pub fn save(s: &Settings) -> R<()> {
    let p = settings_path();
    if let Some(parent) = p.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(p, serde_json::to_string_pretty(s)?)?;
    Ok(())
}

/// 调试用:返回 settings.json 完整路径(供命令打印诊断)。
pub fn settings_path_debug() -> std::path::PathBuf {
    settings_path()
}
