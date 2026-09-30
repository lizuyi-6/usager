/**
 * 桌宠窗口主组件(独立于主悬浮窗的第二个 webview,pet.html 入口)。
 *
 * 精灵引擎:canvas 2D + rAF,按各动画 fps 步进帧,dpr 缩放保证清晰。
 * 状态机优先级:拖拽奔跑 > 一次性反应(wave/jump/failed)> 悬停视线 > 等待 > 基础动画(idle/漫步)。
 * 数据零新增轮询:全部来自后端 app.emit 广播(quota-update/plan-update/sync-log)
 * 与主窗口的 pet-react 事件;冷启动经 get_cached_quotas 取上次轮询快照。
 */
import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { getCurrentWindow, currentMonitor } from "@tauri-apps/api/window";
import { LogicalSize, PhysicalPosition } from "@tauri-apps/api/dpi";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { listen } from "@tauri-apps/api/event";
import {
  getCachedQuotas,
  getPersonalPlan,
  getSettings,
  savePetPosition,
  type PersonalPlan,
  type Settings,
  type SubscriptionQuota,
} from "../lib/quota";
import type { SyncLogEvent } from "../lib/usage";
import { PROVIDER_LABEL, TIER_LABEL } from "../lib/labels";
import { maxTierAcross } from "../components/CompactSummary";
import { daysUntil, pct } from "../lib/format";
import { ANIMS, CELL_H, CELL_W, lookCell, type AnimName } from "./animations";

interface PetReactPayload {
  action: "waiting" | "jump" | "failed";
}

/** 气泡区高度(逻辑像素),与 animations.ts 的 BUBBLE_ZONE_H 及后端 pet.rs 一致。 */
const BUBBLE_ZONE = 88;
const SPRITE_URL = `${import.meta.env.BASE_URL}pet/spritesheet-extended.webp`;
const REACT_COOLDOWN_MS = 120_000; // 告警委屈脸冷却,避免轮询期间反复哭
const LOOK_HOLD_MS = 1_200; // 指针停下多久后收回视线
const LOOK_HYSTERESIS_DEG = 10; // 视线换格所需的最小角度变化,防头部抖动
const DRAG_FLIP_PX = 14; // 拖拽换向所需的反向累计位移,防左右闪跳
const WALK_SPEED = 60; // 漫步滑行速度(px/s,60fps 逐帧移动,不是老版 80ms/4px 的跳步)
const WALK_MIN_PX = 60;
const WALK_MAX_PX = 160;
const WANDER_MIN_GAP_MS = 15_000;
const WANDER_MAX_GAP_MS = 40_000;

function clampScale(v: number): number {
  return Math.max(0.5, Math.min(3, Number.isFinite(v) && v > 0 ? v : 1));
}

export default function PetApp() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [scale, setScale] = useState(1);
  const [bubble, setBubble] = useState<string | null>(null);
  const [draggingUi, setDraggingUi] = useState(false);

  // 事件回调要读的最新值都走 ref,监听器只注册一次
  const settingsRef = useRef<Settings | null>(null);
  const dataRef = useRef<{ quotas: Record<string, SubscriptionQuota>; plan: PersonalPlan | null }>({
    quotas: {},
    plan: null,
  });
  const bubbleTimer = useRef<number | null>(null);

  // 引擎可变状态(rAF 与事件处理器共享,不触发 React 渲染)
  const eng = useRef({
    img: null as HTMLImageElement | null,
    ctx: null as CanvasRenderingContext2D | null,
    // 当前基础动画(idle 或漫步的 runLeft/runRight)
    anim: "idle" as AnimName,
    // 一次性反应播完后回基础动画
    react: null as { name: AnimName; loopsLeft: number } | null,
    // 悬停视线:lookDeg 只用于新鲜度判定,格子经迟滞平滑后存 lookRow/lookCol
    lookDeg: null as number | null,
    lookRow: 9,
    lookCol: 0,
    lastLookDeg: 0,
    lastLookAt: 0,
    busy: false, // 同步/刷新进行中 → waiting
    // 拖拽
    dragging: false,
    dragMovedPx: 0,
    dragStartedAt: 0,
    movingDir: 0 as -1 | 0 | 1,
    dirAccum: 0, // 换向迟滞:反向累计位移(负值)
    lastWinPos: null as { x: number; y: number } | null,
    lastMoveAt: 0,
    saveTimer: null as number | null,
    // 漫步:rAF 逐帧滑行(起步加速/收尾减速),不再是定时跳步
    walk: null as {
      dir: -1 | 1;
      total: number;
      moved: number;
      baseX: number;
      y: number;
      appliedX: number;
    } | null,
    wanderTimer: null as number | null,
    // 环境(显示器边界与窗口物理尺寸,漫步夹取用)
    monitor: null as { x: number; y: number; w: number; h: number } | null,
    winSize: null as { w: number; h: number } | null,
    // 绘制游标
    curKey: "",
    animTime: 0,
    // 告警边沿检测
    alarmed: false,
    lastFailAt: 0,
  });

  // 画布尺寸随倍率/设备像素比调整
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(CELL_W * scale);
    const h = Math.round(CELL_H * scale);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
    }
    eng.current.ctx = ctx; // rAF 循环复用,避免每帧 getContext
  }, [scale]);

  useEffect(() => {
    const img = new Image();
    img.src = SPRITE_URL;
    img.decoding = "async";
    eng.current.img = img;
  }, []);

  // 主挂载效果:设置加载、事件监听、指针交互、漫步、rAF 绘制循环
  useEffect(() => {
    const e = eng.current;
    const win = getCurrentWindow();
    const unls: Array<() => void> = [];
    let disposed = false;
    let raf = 0;
    let lastClickAt = 0;

    const track = (u: () => void) => {
      if (disposed) u();
      else unls.push(u);
    };

    const stopWander = () => {
      e.walk = null;
      e.anim = "idle";
    };

    const playReact = (name: AnimName, loops: number) => {
      stopWander();
      e.react = { name, loopsLeft: loops };
    };

    const showBubble = (text: string) => {
      setBubble(text);
      if (bubbleTimer.current !== null) window.clearTimeout(bubbleTimer.current);
      bubbleTimer.current = window.setTimeout(() => setBubble(null), 6000);
    };

    /** 单击弹出的额度摘要:最高利用 tier + 告警数 + 套餐剩余天数。 */
    const buildSummary = (): string => {
      const s = settingsRef.current;
      const { quotas, plan } = dataRef.current;
      const providers = s?.providers ?? [];
      const lines: string[] = [];
      if (providers.length > 0) {
        const threshold = s?.alarmThreshold ?? 90;
        const r = maxTierAcross(providers, quotas, threshold);
        if (r.maxProvider) {
          const tier = TIER_LABEL[r.maxTierName] ?? r.maxTierName;
          lines.push(`${PROVIDER_LABEL[r.maxProvider] ?? r.maxProvider} ${tier} ${pct(r.maxUtil)}%`);
        } else {
          lines.push("额度查询中…");
        }
        if (r.alarmedCount > 0) lines.push(`⚠ ${r.alarmedCount} 项额度告警`);
      }
      if (plan?.success && plan.endTime) {
        const d = daysUntil(plan.endTime);
        if (d !== null && d >= 0) lines.push(`${plan.plan} · 剩 ${d} 天`);
      }
      if (lines.length === 0) lines.push("先到主窗口配置 API Key 吧!");
      lines.push("单击刷新摘要 · 双击打开主窗");
      return lines.join("\n");
    };

    const openMain = async () => {
      try {
        const w = await WebviewWindow.getByLabel("widget");
        if (w) {
          await w.show();
          await w.setFocus();
        }
      } catch {
        // 主窗可能尚未创建,忽略
      }
    };

    const handleClick = () => {
      const now = Date.now();
      if (now - lastClickAt < 350) {
        // 双击:唤起主悬浮窗
        lastClickAt = 0;
        setBubble(null);
        void openMain();
      } else {
        lastClickAt = now;
        showBubble(buildSummary());
      }
    };

    const endDrag = (released: boolean) => {
      if (!e.dragging) return;
      e.dragging = false;
      e.movingDir = 0;
      e.dirAccum = 0;
      setDraggingUi(false);
      e.anim = "idle";
      const elapsed = Date.now() - e.dragStartedAt;
      // 位移极小且时间短 → 视为单击(而非拖拽)
      if (released && e.dragMovedPx < 8 && elapsed < 600) handleClick();
      if (e.saveTimer !== null) window.clearTimeout(e.saveTimer);
      e.saveTimer = null;
      win
        .outerPosition()
        .then((p) => savePetPosition(p.x, p.y).catch(() => {}))
        .catch(() => {});
    };

    // ── 漫步:每 15-40s 走一段,由 rAF 逐帧滑行(见 tick),起步/收尾有加减速 ──
    const scheduleWander = () => {
      e.wanderTimer = window.setTimeout(
        () => startWander(),
        WANDER_MIN_GAP_MS + Math.random() * (WANDER_MAX_GAP_MS - WANDER_MIN_GAP_MS),
      );
    };
    const startWander = () => {
      const s = settingsRef.current;
      if (!s?.petWander || e.dragging || e.busy || e.react || e.walk) {
        scheduleWander();
        return;
      }
      win
        .outerPosition()
        .then((p) => {
          const mon = e.monitor;
          const size = e.winSize;
          if (disposed || e.dragging || e.busy || e.react || e.walk) return;
          if (!mon || !size) {
            scheduleWander();
            return;
          }
          const leftMin = mon.x + 16;
          const rightMax = mon.x + mon.w - size.w - 16;
          let dir: -1 | 1 = Math.random() < 0.5 ? -1 : 1;
          // 朝所选方向没多少余地而另一侧更宽裕时,换成更宽的一侧
          const room = (d: -1 | 1) => (d === -1 ? p.x - leftMin : rightMax - p.x);
          if (room(dir) < 40 && room((dir * -1) as -1 | 1) > room(dir)) {
            dir = (dir * -1) as -1 | 1;
          }
          const total = Math.min(room(dir), WALK_MIN_PX + Math.random() * (WALK_MAX_PX - WALK_MIN_PX));
          if (total < 24) {
            scheduleWander(); // 两边都贴边了,原地休息
            return;
          }
          e.anim = dir === -1 ? "runLeft" : "runRight";
          e.walk = { dir, total, moved: 0, baseX: p.x, y: p.y, appliedX: p.x };
        })
        .catch(() => {
          scheduleWander();
        });
    };

    // ── 后端广播:额度告警边沿 → 委屈(带冷却)──
    const onQuotaUpdate = (payload: Record<string, SubscriptionQuota>) => {
      dataRef.current.quotas = payload;
      const threshold = settingsRef.current?.alarmThreshold ?? 90;
      const now = Object.values(payload).some(
        (q) => !q.success || q.tiers.some((t) => t.utilization >= threshold),
      );
      const was = e.alarmed;
      e.alarmed = now;
      if (now && !was && Date.now() - e.lastFailAt > REACT_COOLDOWN_MS) {
        e.lastFailAt = Date.now();
        playReact("failed", 1);
      }
    };

    // ── 指针交互 ──
    const onDown = (ev: PointerEvent) => {
      ev.preventDefault();
      stopWander();
      e.dragging = true;
      e.dragMovedPx = 0;
      e.dragStartedAt = Date.now();
      e.movingDir = 0;
      e.dirAccum = 0;
      e.lastWinPos = null;
      e.lastMoveAt = Date.now();
      setDraggingUi(true);
      win
        .outerPosition()
        .then((p) => {
          e.lastWinPos = { x: p.x, y: p.y };
        })
        .catch(() => {});
      win.startDragging().catch(() => {
        e.dragging = false;
        setDraggingUi(false);
      });
    };
    const onMove = (ev: PointerEvent) => {
      if (e.dragging) return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      // 以头部(约画布上 1/3 处)为视线基准,算指针角度
      const dx = ev.clientX - rect.left - rect.width / 2;
      const dy = ev.clientY - rect.top - rect.height * 0.32;
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) {
        e.lookDeg = null;
        return;
      }
      const deg = (Math.atan2(dx, -dy) * 180) / Math.PI; // 0°=正上,顺时针
      // 迟滞:角度累计变化超过阈值才换格,否则 16 方向间高频跳变看着像抽搐
      const delta = Math.abs(((deg - e.lastLookDeg + 540) % 360) - 180);
      if (delta > LOOK_HYSTERESIS_DEG) {
        const c = lookCell(deg);
        e.lookRow = c.row;
        e.lookCol = c.col;
        e.lastLookDeg = deg;
      }
      e.lookDeg = deg;
      e.lastLookAt = Date.now();
    };
    const onUp = () => endDrag(true);
    const onCancel = () => endDrag(false);

    // ── rAF 绘制循环 ──
    let last = performance.now();
    const tick = (now: number) => {
      if (disposed) return;
      raf = requestAnimationFrame(tick);
      const dt = Math.min(now - last, 200); // 切后台回来防跳帧
      last = now;
      // 拖拽看门狗:平台吞掉 pointerup 时兜底结束拖拽
      if (e.dragging && Date.now() - e.lastMoveAt > 3000) endDrag(false);

      // 漫步滑行:起步加速、收尾减速;整数像素有变化才 setPosition(约 60 次/秒)
      if (e.walk && !e.dragging) {
        const w = e.walk;
        const t = w.moved / w.total;
        const ease = Math.max(0.3, Math.min(1, t / 0.12, (1 - t) / 0.25));
        w.moved = Math.min(w.total, w.moved + (WALK_SPEED * ease * dt) / 1000);
        let nx = w.baseX + w.dir * w.moved;
        const mon = e.monitor;
        const size = e.winSize;
        if (mon && size) {
          nx = Math.max(mon.x + 16, Math.min(nx, mon.x + mon.w - size.w - 16));
        }
        nx = Math.round(nx);
        if (nx !== w.appliedX) {
          w.appliedX = nx;
          win.setPosition(new PhysicalPosition(nx, w.y)).catch(() => {});
        }
        if (w.moved >= w.total) {
          stopWander();
          scheduleWander();
        }
      }

      const img = e.img;
      if (!img || !img.complete || img.naturalWidth === 0) return;
      const ctx = e.ctx;
      if (!ctx) return;

      // 决定当前帧(优先级见文件头注释)
      let key: string;
      let row = 0;
      let col = 0;
      let frames = 1;
      let fps = 8;
      let loop = true;
      let gap = 0; // 循环轮次间的静息停顿(ms)
      if (e.dragging && e.movingDir !== 0) {
        const n: AnimName = e.movingDir > 0 ? "runRight" : "runLeft";
        key = n;
        row = ANIMS[n].row;
        frames = ANIMS[n].frames;
        fps = ANIMS[n].fps;
      } else if (e.react) {
        const a = ANIMS[e.react.name];
        key = `react:${e.react.name}`;
        row = a.row;
        frames = a.frames;
        fps = a.fps;
        loop = false;
      } else if (e.lookDeg !== null && Date.now() - e.lastLookAt < LOOK_HOLD_MS) {
        key = `look:${e.lookRow}:${e.lookCol}`;
        row = e.lookRow;
        col = e.lookCol;
      } else if (e.busy) {
        key = "waiting";
        row = ANIMS.waiting.row;
        frames = ANIMS.waiting.frames;
        fps = ANIMS.waiting.fps;
        gap = ANIMS.waiting.loopGapMs ?? 0;
      } else {
        key = e.anim;
        const a = ANIMS[e.anim];
        row = a.row;
        frames = a.frames;
        fps = a.fps;
        gap = a.loopGapMs ?? 0;
      }

      if (key !== e.curKey) {
        e.curKey = key;
        e.animTime = 0;
      }
      e.animTime += dt;
      const fi = Math.floor((e.animTime / 1000) * fps);
      let frame: number;
      if (loop) {
        if (gap > 0) {
          // 带停顿的循环:一轮播完后保持第 0 帧(静息姿势)gap 毫秒再播下一轮
          const cycleMs = (frames / fps) * 1000;
          const tc = e.animTime % (cycleMs + gap);
          frame = tc < cycleMs ? (Math.floor((tc / cycleMs) * frames) % frames) : 0;
        } else {
          frame = fi % frames;
        }
      } else {
        frame = Math.min(fi, frames - 1);
        // 一次性动画:每播完一遍 loopsLeft-1,归零回基础动画
        if (e.react && fi >= frames) {
          e.react.loopsLeft -= 1;
          if (e.react.loopsLeft <= 0) e.react = null;
          else e.animTime = 0;
        }
      }
      if (!key.startsWith("look")) col = frame;

      const cw = ctx.canvas.width;
      const ch = ctx.canvas.height;
      ctx.clearRect(0, 0, cw, ch);
      ctx.drawImage(img, col * CELL_W, row * CELL_H, CELL_W, CELL_H, 0, 0, cw, ch);
    };

    // ── 初始化(异步)──
    (async () => {
      try {
        const s = await getSettings();
        settingsRef.current = s;
        setScale(clampScale(s.petScale));
      } catch {
        // 设置读失败按默认来
      }
      try {
        dataRef.current.quotas = await getCachedQuotas();
      } catch {
        // 无缓存(后端还没轮询过)
      }
      getPersonalPlan("CodingPlan")
        .then((p) => {
          dataRef.current.plan = p;
        })
        .catch(() => {});
      // 窗口首显:打招呼
      playReact("wave", 2);

      track(
        await listen<Record<string, SubscriptionQuota>>("quota-update", (ev) =>
          onQuotaUpdate(ev.payload),
        ),
      );
      track(
        await listen<PersonalPlan>("plan-update", (ev) => {
          dataRef.current.plan = ev.payload;
        }),
      );
      track(
        await listen<SyncLogEvent>("sync-log", (ev) => {
          if (!ev.payload.done) {
            if (!e.busy) {
              e.busy = true;
              stopWander();
              e.react = null;
            }
          } else if (e.busy) {
            // 仅在一次同步收尾时反应一次(done 事件不会重复,防御性判断)
            e.busy = false;
            playReact(ev.payload.success === false ? "failed" : "jump", 2);
          }
        }),
      );
      track(
        await listen<PetReactPayload>("pet-react", (ev) => {
          if (ev.payload.action === "waiting") {
            if (!e.busy) {
              e.busy = true;
              stopWander();
              e.react = null;
            }
          } else {
            e.busy = false;
            playReact(ev.payload.action, 2);
          }
        }),
      );
      track(
        await listen("settings-changed", () => {
          getSettings()
            .then((s2) => {
              const old = settingsRef.current;
              settingsRef.current = s2;
              const ns = clampScale(s2.petScale);
              const changed = !old || Math.abs(clampScale(old.petScale) - ns) > 1e-6;
              setScale(ns);
              if (changed) {
                win
                  .setSize(
                    new LogicalSize(Math.round(CELL_W * ns), Math.round((CELL_H + BUBBLE_ZONE) * ns)),
                  )
                  .catch(() => {});
              }
            })
            .catch(() => {});
        }),
      );
      track(
        await win.onMoved(({ payload }) => {
          if (!e.dragging) return; // 漫步滑行的 setPosition 回显也走这里,直接忽略
          if (e.lastWinPos) {
            const dx = payload.x - e.lastWinPos.x;
            const dy = payload.y - e.lastWinPos.y;
            e.dragMovedPx += Math.abs(dx) + Math.abs(dy);
            if (e.movingDir === 0) {
              // 水平分量明显 → 按方向奔跑;近纯竖直拖动 → 保持 idle
              if (Math.abs(dx) > 2 && Math.abs(dx) > Math.abs(dy)) e.movingDir = dx > 0 ? 1 : -1;
            } else {
              // 换向迟滞:反向累计拖过 14px 才换向,防手抖时左右两套动画闪跳
              e.dirAccum = Math.min(0, e.dirAccum + dx * e.movingDir);
              if (e.dirAccum < -DRAG_FLIP_PX) {
                e.movingDir = e.movingDir === 1 ? -1 : 1;
                e.dirAccum = 0;
              }
            }
          }
          e.lastWinPos = { x: payload.x, y: payload.y };
          e.lastMoveAt = Date.now();
          // 拖拽停手 600ms 后持久化位置
          if (e.saveTimer !== null) window.clearTimeout(e.saveTimer);
          e.saveTimer = window.setTimeout(() => {
            e.saveTimer = null;
            savePetPosition(payload.x, payload.y).catch(() => {});
          }, 600);
        }),
      );

      // 显示器边界与窗口尺寸(漫步夹取用)
      const [mon, size] = await Promise.all([
        currentMonitor().catch(() => null),
        win.outerSize().catch(() => null),
      ]);
      if (mon) e.monitor = { x: mon.position.x, y: mon.position.y, w: mon.size.width, h: mon.size.height };
      if (size) e.winSize = { w: size.width, h: size.height };
      // 定位兜底:后端 place_window 在 setup 阶段可能拿不到显示器(窗口落到级联默认位),
      // 页面就绪后校一次;用户拖过的位置(petPosition)不覆盖
      if (mon && size && !settingsRef.current?.petPosition) {
        const px = Math.max(mon.position.x, mon.position.x + mon.size.width - size.width - 16);
        const py = Math.max(mon.position.y, mon.position.y + mon.size.height - size.height - 16);
        await win.setPosition(new PhysicalPosition(px, py)).catch(() => {});
      }

      // 指针事件:down/move 挂画布,up/cancel 挂 document(原生拖拽后指针可能移出画布)
      const canvas = canvasRef.current;
      if (canvas) {
        canvas.addEventListener("pointerdown", onDown);
        canvas.addEventListener("pointermove", onMove);
      }
      document.addEventListener("pointerup", onUp);
      document.addEventListener("pointercancel", onCancel);

      scheduleWander();
      raf = requestAnimationFrame(tick);
    })();

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      unls.forEach((u) => u());
      if (e.wanderTimer !== null) window.clearTimeout(e.wanderTimer);
      if (e.saveTimer !== null) window.clearTimeout(e.saveTimer);
      if (bubbleTimer.current !== null) window.clearTimeout(bubbleTimer.current);
      const canvas = canvasRef.current;
      if (canvas) {
        canvas.removeEventListener("pointerdown", onDown);
        canvas.removeEventListener("pointermove", onMove);
      }
      document.removeEventListener("pointerup", onUp);
      document.removeEventListener("pointercancel", onCancel);
    };
  }, []);

  return (
    <div className="pet-root" style={{ "--pet-scale": scale } as CSSProperties}>
      {bubble !== null && (
        <div className="pet-bubble">
          {bubble.split("\n").map((line, i) => (
            <div key={i} className={line.startsWith("单击") ? "pet-bubble-hint" : undefined}>
              {line}
            </div>
          ))}
        </div>
      )}
      <canvas ref={canvasRef} className={`pet-sprite${draggingUi ? " dragging" : ""}`} />
    </div>
  );
}
