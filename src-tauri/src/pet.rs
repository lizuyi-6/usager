//! 桌宠窗口(七海凛):透明置顶小窗,加载 pet.html 精灵动画。
//!
//! 窗口只在需要时创建(首次 show);托盘/设置页经 show/hide/toggle 控制。
//! 尺寸公式与前端 src/pet/pet.css 保持一致:精灵 192×208 逻辑像素 × pet_scale,
//! 窗口高度额外留 88×scale 的气泡区(精灵贴底,气泡悬浮在头顶)。

use crate::store::settings::{self, PetPosition};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

/// 精灵单元逻辑尺寸(与图集 cellWidth/cellHeight 一致)。
const SPRITE_W: f32 = 192.0;
const SPRITE_H: f32 = 208.0;
/// 窗口内精灵上方的气泡区高度(逻辑像素)。
const BUBBLE_ZONE_H: f32 = 88.0;

pub(crate) const PET_LABEL: &str = "pet";

fn pet_logical_size(scale: f32) -> (f64, f64) {
    (
        (SPRITE_W * scale) as f64,
        ((SPRITE_H + BUBBLE_ZONE_H) * scale) as f64,
    )
}

/// 显示桌宠(不存在则创建)。
pub(crate) fn show(app: &AppHandle) -> tauri::Result<()> {
    let s = settings::load();
    if let Some(win) = app.get_webview_window(PET_LABEL) {
        let _ = win.show();
        return Ok(());
    }
    let pet_scale = s.pet_scale.clamp(0.5, 3.0);
    let (w, h) = pet_logical_size(pet_scale);
    let win = WebviewWindowBuilder::new(
        app,
        PET_LABEL,
        WebviewUrl::App("pet.html".into()),
    )
    .title("MyTome 桌宠")
    .decorations(false)
    .transparent(true)
    .always_on_top(true)
    .skip_taskbar(true)
    .resizable(false)
    .maximizable(false)
    .minimizable(false)
    .shadow(false)
    .focused(false)
    .inner_size(w, h)
    .build()?;
    place_window(&win, &s.pet_position, pet_scale);
    if s.pet_position.is_none() {
        // setup 阶段事件循环未启动,显示器枚举可能失败(窗口落到系统级联默认位);
        // 后台线程短暂重试,拿到显示器信息后重新摆放
        let pos = s.pet_position.clone();
        let win2 = win.clone();
        std::thread::spawn(move || {
            for _ in 0..25 {
                std::thread::sleep(std::time::Duration::from_millis(200));
                if win2.current_monitor().ok().flatten().is_some() {
                    place_window(&win2, &pos, pet_scale);
                    return;
                }
            }
        });
    }
    Ok(())
}

/// 隐藏桌宠(窗口保留,再显示不用重建)。
pub(crate) fn hide(app: &AppHandle) {
    if let Some(win) = app.get_webview_window(PET_LABEL) {
        let _ = win.hide();
    }
}

/// 切换显示/隐藏,返回切换后是否可见。
pub(crate) fn toggle(app: &AppHandle) -> bool {
    match app.get_webview_window(PET_LABEL) {
        Some(win) => {
            let visible = win.is_visible().unwrap_or(false);
            if visible {
                let _ = win.hide();
            } else {
                let _ = win.show();
            }
            !visible
        }
        None => {
            let _ = show(app);
            true
        }
    }
}

/// 摆放窗口:持久化位置优先;否则主屏右下角(留 16 物理像素边距)。
/// pet_scale 是桌宠倍率(逻辑尺寸乘数),与显示器 scale_factor 无关,勿混淆。
fn place_window(win: &tauri::WebviewWindow, pos: &Option<PetPosition>, pet_scale: f32) {
    if let Some(p) = pos {
        let _ = win.set_position(tauri::PhysicalPosition::new(p.x, p.y));
        return;
    }
    // current_monitor 在窗口未映射时可能为 None,逐级回退到主屏/任一可用屏
    let cur = win.current_monitor().ok().flatten();
    let monitor = cur.clone().or_else(|| {
        win.app_handle()
            .primary_monitor()
            .ok()
            .flatten()
    }).or_else(|| {
        win.app_handle()
            .available_monitors()
            .ok()
            .and_then(|ms| ms.into_iter().next())
    });
    let Some(m) = monitor else {
        return; // 拿不到显示器信息就交给系统默认位置(前端就绪后还会兜底校一次)
    };
    let scale = m.scale_factor();
    let (lw, lh) = pet_logical_size(pet_scale);
    let win_w = (lw * scale) as i32;
    let win_h = (lh * scale) as i32;
    let margin = 16;
    let x = m.position().x + m.size().width as i32 - win_w - margin;
    let y = m.position().y + m.size().height as i32 - win_h - margin;
    let _ = win.set_position(tauri::PhysicalPosition::new(x.max(0), y.max(0)));
}
