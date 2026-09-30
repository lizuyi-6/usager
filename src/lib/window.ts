/**
 * 窗口操作工具:模式尺寸、拖动、尺寸记忆。
 * 各面板(悬浮窗/设置/表盘/用量)共用。
 */
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { Settings } from "./quota";

/** 悬浮窗形态:紧凑 / 普通 / 展开表盘(也是窗口尺寸记忆的 key)。 */
export type Mode = "compact" | "normal" | "expanded";

export const DEFAULT_SIZE: Record<Mode, { w: number; h: number }> = {
  compact: { w: 220, h: 92 },
  normal: { w: 340, h: 180 },
  expanded: { w: 420, h: 520 },
};

/** 应用某模式的窗口尺寸:优先用记忆值,过小/缺失时用默认值。 */
export async function applySize(mode: Mode, settings: Settings | null) {
  const remembered = settings?.windowSizes?.[mode];
  const s = remembered && remembered.w >= 100 && remembered.h >= 60
    ? remembered
    : DEFAULT_SIZE[mode];
  try {
    const { LogicalSize } = await import("@tauri-apps/api/window");
    await getCurrentWindow().setSize(new LogicalSize(s.w, s.h));
  } catch {
    /* dev 环境偶尔拿不到窗口,忽略 */
  }
}

/** 拖动窗口:Tauri 2 透明无边框窗口下,startDragging 比属性方式可靠。 */
export async function startDrag() {
  try {
    await getCurrentWindow().startDragging();
  } catch {
    /* ignore */
  }
}
