/**
 * 窗口形态状态机:mode(compact/normal/expanded)+ overlay(settings/usage)。
 * 取代此前 4 个布尔(showSettings/showUsage/expanded/compact)+ modeRef 的双重记账。
 * 内含用户拖拽后的尺寸持久化:防抖 400ms;程序化 setSize 后 1.5s 内的
 * resize 事件忽略,避免覆盖记忆值。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { applySize, DEFAULT_SIZE, type Mode } from "../lib/window";
import { saveWindowSize, type Settings } from "../lib/quota";

/** 覆盖层页(设置/用量),打开时窗口形态与尺寸不变。 */
export type Overlay = "none" | "settings" | "usage";

export function useWindowMode(
  settings: Settings | null,
  /** 尺寸记忆变化时回写 App 的 settings state(仅 patch windowSizes/lastMode)。 */
  onSettingsUpdate: (next: Settings) => void,
) {
  const [mode, setModeState] = useState<Mode>("normal");
  const [overlay, setOverlay] = useState<Overlay>("none");

  const modeRef = useRef<Mode>("normal");
  const settingsRef = useRef<Settings | null>(null);
  const programmaticResizeAt = useRef(0);
  const saveTimer = useRef<number | null>(null);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    let unlistenResize: (() => void) | undefined;
    (async () => {
      unlistenResize = await getCurrentWindow().onResized(({ payload }) => {
        // 程序触发的 setSize 在 1.5s 内会触发 resize 事件,跳过避免覆盖记忆值
        if (Date.now() - programmaticResizeAt.current < 1500) return;
        const scale = window.devicePixelRatio || 1;
        const w = Math.round(payload.width / scale);
        const h = Math.round(payload.height / scale);
        if (w < 100 || h < 60) return;
        if (saveTimer.current) window.clearTimeout(saveTimer.current);
        saveTimer.current = window.setTimeout(() => {
          const m = modeRef.current;
          saveWindowSize(m, w, h).catch(() => {});
          // 同步到本地 settings ref/state,避免下次 setMode 误用旧值
          if (settingsRef.current) {
            settingsRef.current = {
              ...settingsRef.current,
              windowSizes: { ...settingsRef.current.windowSizes, [m]: { w, h } },
              lastMode: m,
            };
            onSettingsUpdate(settingsRef.current);
          }
        }, 400);
      });
    })();
    return () => {
      unlistenResize?.();
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** 用户切换形态:改尺寸 + 持久化 lastMode(尺寸已记忆,只确保 last_mode 更新)。 */
  const setMode = useCallback(async (m: Mode, s?: Settings | null) => {
    modeRef.current = m;
    setModeState(m);
    programmaticResizeAt.current = Date.now();
    const cfg = s ?? settingsRef.current;
    await applySize(m, cfg);
    const remembered = cfg?.windowSizes?.[m];
    const target = remembered ?? DEFAULT_SIZE[m];
    saveWindowSize(m, target.w, target.h).catch(() => {});
  }, []);

  /** 启动恢复上次形态:只对齐 state 与窗口尺寸,不落盘(后端已存 last_mode)。 */
  const applyInitialMode = useCallback(async (m: Mode, s?: Settings | null) => {
    modeRef.current = m;
    setModeState(m);
    programmaticResizeAt.current = Date.now();
    await applySize(m, s ?? settingsRef.current);
  }, []);

  return { mode, setMode, applyInitialMode, overlay, setOverlay };
}
