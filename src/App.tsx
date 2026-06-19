import { useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  getQuota,
  getSettings,
  saveWindowSize,
  type QuotaTier,
  type Settings,
  type SubscriptionQuota,
} from "./lib/quota";
import { SettingsPanel } from "./components/SettingsPanel";
import { Dashboard } from "./components/Dashboard";
import { UsagePanel } from "./components/UsagePanel";
import { TierView, type TierStyle } from "./components/TierView";
import "./App.css";

type Mode = "compact" | "normal" | "expanded";

const DEFAULT_SIZE: Record<Mode, { w: number; h: number }> = {
  compact: { w: 220, h: 92 },
  normal: { w: 340, h: 180 },
  expanded: { w: 420, h: 520 },
};

async function applySize(mode: Mode, settings: Settings | null) {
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
async function startDrag() {
  try {
    await getCurrentWindow().startDragging();
  } catch {
    /* ignore */
  }
}

function countdownStr(resetsAt: string | null): string | null {
  if (!resetsAt) return null;
  const diffMs = new Date(resetsAt).getTime() - Date.now();
  if (diffMs <= 0) return null;
  const hours = Math.floor(diffMs / 3_600_000);
  const minutes = Math.floor((diffMs % 3_600_000) / 60_000);
  if (hours > 24) {
    const days = Math.floor(hours / 24);
    return `${days}d${hours % 24}h`;
  }
  if (hours > 0) return `${hours}h${minutes}m`;
  return `${minutes}m`;
}

const TIER_LABEL: Record<string, string> = {
  five_hour: "5小时窗",
  weekly_limit: "周限额",
  mcp_monthly: "MCP月度",
};

const PROVIDER_LABEL: Record<string, string> = {
  zhipu: "智谱",
  kimi: "Kimi",
  minimax: "MiniMax",
};

function CompactSummary({
  providers,
  quotas,
  threshold,
  style,
  onExpand,
}: {
  providers: string[];
  quotas: Record<string, SubscriptionQuota>;
  threshold: number;
  style: string;
  onExpand: () => void;
}) {
  if (providers.length === 0) {
    return (
      <div className="compact-summary compact-empty" onClick={onExpand} title="点击配置">
        <span className="muted">未配置厂商</span>
      </div>
    );
  }

  // 找到最高利用率
  let maxUtil = 0;
  let maxProvider: string | null = null;
  let maxTierName = "";
  let alarmedCount = 0;
  for (const p of providers) {
    const q = quotas[p];
    if (!q?.success) continue;
    for (const t of q.tiers) {
      if (t.utilization >= threshold) alarmedCount++;
      if (t.utilization > maxUtil) {
        maxUtil = t.utilization;
        maxProvider = p;
        maxTierName = t.name;
      }
    }
  }

  const alarmed = alarmedCount > 0;
  const state = maxUtil >= threshold ? "danger" : maxUtil >= 70 ? "warn" : "ok";

  // 诊断:打印实际传入的 style 与计算结果,确认渲染分支
  console.log("[CompactSummary] style=", style, "maxProvider=", maxProvider, "maxUtil=", maxUtil);

  if (!maxProvider) {
    // 没有可用的 quota 数据(查询失败或无 tier)。区分"有厂商但查不到"和"完全没数据"
    const hasProvider = providers.length > 0;
    const anyFailed = providers.some((p) => {
      const q = quotas[p];
      return q && !q.success;
    });
    return (
      <div className="compact-summary" onClick={onExpand} title="点击展开">
        {alarmed ? (
          <span className="compact-alarm">⚠ 额度告警</span>
        ) : anyFailed ? (
          <span className="compact-alarm compact-alarm-soft">查询失败 · {hasProvider ? providers.length : 0} 厂商</span>
        ) : (
          <span className="muted">额度正常 · {providers.length} 个厂商</span>
        )}
      </div>
    );
  }

  const providerLabel = PROVIDER_LABEL[maxProvider] ?? maxProvider;
  const tierLabel = TIER_LABEL[maxTierName] ?? maxTierName;
  const pct = Math.round(maxUtil);

  // ── 圆环样式 ──
  if (style === "ring") {
    const size = 52;
    const stroke = 4;
    const r = (size - stroke) / 2;
    const c = 2 * Math.PI * r;
    const dash = (Math.min(pct, 100) / 100) * c;
    return (
      <div className="compact-summary compact-ring-wrap" onClick={onExpand} title="点击展开">
        <div className="ring-container">
          <svg width={size} height={size} className="ring-svg">
            <circle
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke="rgba(255,255,255,0.08)"
              strokeWidth={stroke}
            />
            <circle
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke="currentColor"
              strokeWidth={stroke}
              strokeDasharray={`${dash} ${c}`}
              strokeLinecap="round"
              transform={`rotate(-90 ${size / 2} ${size / 2})`}
              className={`ring-fg ring-${state}`}
            />
          </svg>
          <div className={`ring-pct ring-${state}`}>{pct}%</div>
        </div>
        <div className="ring-meta">
          <div className="ring-provider">{providerLabel}</div>
          <div className="ring-tier">{tierLabel}</div>
        </div>
      </div>
    );
  }

  // ── 进度条样式 ──
  if (style === "bar") {
    return (
      <div className="compact-summary compact-bar-wrap" onClick={onExpand} title="点击展开">
        <div className="bar-row-top">
          <span className="compact-provider">{providerLabel}</span>
          <span className={`compact-pct compact-pct-sm`} data-state={state}>{pct}%</span>
        </div>
        <div className="compact-bar">
          <div
            className={`compact-bar-fill bar-${state}`}
            style={{ width: `${Math.min(pct, 100)}%` }}
          />
        </div>
        <div className="bar-row-bot">
          <span className="compact-tier">{tierLabel}</span>
        </div>
      </div>
    );
  }

  // ── 状态胶囊样式 ──
  if (style === "pill") {
    const cls = state === "danger" ? "danger" : state === "warn" ? "warn" : "";
    return (
      <div className="compact-summary compact-pill-wrap" onClick={onExpand} title="点击展开">
        <div className={`compact-pill ${cls}`}>
          <span className="compact-pill-dot" />
          <span>{providerLabel}</span>
          <span className="compact-pill-sep">·</span>
          <span>{tierLabel}</span>
          <span className="compact-pill-pct">{pct}%</span>
        </div>
      </div>
    );
  }

  // ── 默认:简洁卡片 ──
  return (
    <div className="compact-summary" onClick={onExpand} title="点击展开">
      <div className="compact-card">
        <div className="compact-meta">
          <div className="compact-top">
            <span className="compact-provider">{providerLabel}</span>
            <span className="compact-tier">{tierLabel}</span>
          </div>
        </div>
        <div className="compact-pct" data-state={state}>{pct}%</div>
        {alarmed && <span className="compact-dot" />}
      </div>
    </div>
  );
}

function TierRow({
  tier,
  threshold,
  style,
}: {
  tier: QuotaTier;
  threshold: number;
  style: TierStyle;
}) {
  const cd = countdownStr(tier.resetsAt);
  return (
    <>
      <TierView
        tier={tier}
        label={TIER_LABEL[tier.name] ?? tier.name}
        threshold={threshold}
        style={style}
        size="sm"
      />
      {cd && style !== "ring" && style !== "pill" && (
        <span className="tier-cd">重置 {cd} 后</span>
      )}
    </>
  );
}

function App() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showUsage, setShowUsage] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [compact, setCompact] = useState(false);
  const [quotas, setQuotas] = useState<Record<string, SubscriptionQuota>>({});
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  // 当前模式 ref:让 resize 监听器读到最新值,且只在用户拖拽后保存
  const modeRef = useRef<Mode>("normal");
  const settingsRef = useRef<Settings | null>(null);
  const programmaticResizeAt = useRef<number>(0);
  const saveTimer = useRef<number | null>(null);

  async function loadSettings() {
    const s = await getSettings();
    setSettings(s);
    return s;
  }

  async function refresh(providers?: string[]) {
    const ps = providers ?? settings?.providers ?? [];
    if (ps.length === 0) return;
    setLoading(true);
    const results = await Promise.all(
      ps.map(async (p) => {
        try {
          return [p, await getQuota(p)] as const;
        } catch (e) {
          console.error("[refresh] getQuota failed for", p, e);
          return [p, { provider: p, success: false, error: String(e) } as SubscriptionQuota] as const;
        }
      }),
    );
    setQuotas(Object.fromEntries(results));
    setLoading(false);
  }

  useEffect(() => {
    (async () => {
      const s = await loadSettings();
      settingsRef.current = s;
      if (s.providers.length === 0) setShowSettings(true);
      else await refresh(s.providers);
      // 恢复上次模式 + 该模式下的尺寸(后端 setup 已设过初始尺寸,此处对齐前端 state)
      const last = (s.lastMode as Mode) ?? "normal";
      modeRef.current = last;
      setExpanded(last === "expanded");
      setCompact(last === "compact");
      programmaticResizeAt.current = Date.now();
      await applySize(last, s);
    })();
    // 监听轮询事件:后端按间隔查询后推送,前端自动更新
    let unlistenQuota: (() => void) | undefined;
    let unlistenResize: (() => void) | undefined;
    let unlistenTrayHint: (() => void) | undefined;
    let unlistenOpenSettings: (() => void) | undefined;
    (async () => {
      const { listen } = await import("@tauri-apps/api/event");
      unlistenQuota = await listen<Record<string, SubscriptionQuota>>(
        "quota-update",
        (e) => setQuotas(e.payload),
      );
      // 首次缩到托盘时后端 emit 的提示
      unlistenTrayHint = await listen("tray-hint", () => {
        setToast("已最小化到系统托盘 · 后台继续监控");
        window.setTimeout(() => setToast(null), 4000);
      });
      // 托盘菜单"设置" → 打开设置页
      unlistenOpenSettings = await listen("open-settings", () => {
        setShowSettings(true);
      });
    })();
    // 监听窗口尺寸变化(用户拖拽缩放) → 防抖 400ms 后持久化到该模式
    (async () => {
      const win = getCurrentWindow();
      unlistenResize = await win.onResized(({ payload }) => {
        // 程序触发的 setSize 在 1.5s 内会触发 resize 事件,跳过避免覆盖记忆值
        if (Date.now() - programmaticResizeAt.current < 1500) return;
        const scale = window.devicePixelRatio || 1;
        const w = Math.round(payload.width / scale);
        const h = Math.round(payload.height / scale);
        if (w < 100 || h < 60) return;
        if (saveTimer.current) window.clearTimeout(saveTimer.current);
        saveTimer.current = window.setTimeout(() => {
          const mode = modeRef.current;
          saveWindowSize(mode, w, h).catch(() => {});
          // 同步到本地 settings ref/state,避免下次 setMode 误用旧值
          if (settingsRef.current) {
            settingsRef.current = {
              ...settingsRef.current,
              windowSizes: { ...settingsRef.current.windowSizes, [mode]: { w, h } },
              lastMode: mode,
            };
            setSettings(settingsRef.current);
          }
        }, 400);
      });
    })();
    return () => {
      unlistenQuota?.();
      unlistenResize?.();
      unlistenTrayHint?.();
      unlistenOpenSettings?.();
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 同步 settings 到 ref(供 resize 监听器使用)
  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  async function setMode(mode: Mode) {
    modeRef.current = mode;
    const isExpand = mode === "expanded";
    if (isExpand !== expanded) setExpanded(isExpand);
    const isCompact = mode === "compact";
    if (isCompact !== compact) setCompact(isCompact);
    programmaticResizeAt.current = Date.now();
    await applySize(mode, settingsRef.current);
    // 切换模式时立刻持久化 lastMode(尺寸已记忆,这里只确保 last_mode 更新)
    const remembered = settingsRef.current?.windowSizes?.[mode];
    const target = remembered ?? DEFAULT_SIZE[mode];
    saveWindowSize(mode, target.w, target.h).catch(() => {});
  }

  function toggleCompact() {
    setMode(compact ? "normal" : "compact");
  }

  function toggleExpand() {
    setMode(expanded ? "normal" : "expanded");
  }

  if (!settings) return <div className="widget"><p className="muted">加载中…</p></div>;

  const toastEl = toast && (
    <div className="tray-toast" onClick={() => setToast(null)}>{toast}</div>
  );

  if (showSettings) {
    return (
      <SettingsPanel
        settings={settings}
        onSaved={async (s) => {
          // 样式选择会实时调 onSaved;这里更新 state 但不关设置页(样式可继续切)
          setSettings(s);
          settingsRef.current = s;
          // refresh 单独捕获:额度查询失败不应阻断样式切换/保存反馈
          try {
            await refresh(s.providers);
          } catch (e) {
            console.warn("[onSaved] refresh failed:", e);
          }
        }}
        onClose={() => setShowSettings(false)}
      />
    );
  }

  if (showUsage) {
    return (
      <UsagePanel
        opacity={settings.opacity}
        onClose={() => setShowUsage(false)}
      />
    );
  }

  if (expanded) {
    return (
      <Dashboard
        quotas={quotas}
        threshold={settings.alarmThreshold}
        opacity={settings.opacity}
        style={(settings.compactStyle ?? "card") as TierStyle}
        onClose={() => setMode("normal")}
      />
    );
  }

  const providers = settings.providers;
  const threshold = settings.alarmThreshold;
  const anyAlarmed = Object.values(quotas).some((q) =>
    q.tiers.some((t) => t.utilization >= threshold),
  );

  if (compact) {
    return (
      <div
        className={`widget widget-compact ${anyAlarmed ? "widget-alarmed" : ""}`}
        style={{ "--card-opacity": settings.opacity } as Record<string, number>}
      >
        <header
          className="widget-header"
          data-tauri-drag-region
          onMouseDown={() => startDrag()}
        >
          <span className="brand">MyTome</span>
          <button
            className="refresh"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={() => refresh()}
            disabled={loading}
            title="刷新"
          >
            {loading ? "…" : "↻"}
          </button>
          <button
            className="refresh"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={toggleExpand}
            title="展开表盘"
          >
            ▲
          </button>
          <button
            className="refresh"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={() => setShowSettings(true)}
            title="设置"
          >
            ⚙
          </button>
        </header>
        <CompactSummary
          providers={providers}
          quotas={quotas}
          threshold={threshold}
          style={settings.compactStyle ?? "card"}
          onExpand={() => setMode("normal")}
        />
      </div>
    );
  }

  return (
    <div
      className={`widget ${anyAlarmed ? "widget-alarmed" : ""}`}
      style={{ "--card-opacity": settings.opacity } as Record<string, number>}
    >
      <header
        className="widget-header"
        data-tauri-drag-region
        onMouseDown={() => startDrag()}
      >
        <span className="brand">MyTome</span>
        <button
          className="refresh"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={() => refresh()}
          disabled={loading}
          title="刷新"
        >
          {loading ? "…" : "↻"}
        </button>
        <button
          className="refresh"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={toggleExpand}
          title="展开表盘"
        >
          ▲
        </button>
        <button
          className="refresh"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={() => setShowUsage(true)}
          title="用量统计"
        >
          $
        </button>
        <button
          className="refresh"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={toggleCompact}
          title="收起"
        >
          −
        </button>
        <button
          className="refresh"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={() => setShowSettings(true)}
          title="设置"
        >
          ⚙
        </button>
      </header>

      {providers.length === 0 ? (
        <div className="empty" onClick={() => setShowSettings(true)}>
          <p className="muted">未配置厂商</p>
          <p className="muted">点此添加 API Key →</p>
        </div>
      ) : (
        <div className="providers">
          {providers.map((p) => {
            const q = quotas[p];
            return (
              <div key={p} className="provider-block">
                <div className="provider-head">
                  <span>{PROVIDER_LABEL[p] ?? p}</span>
                  {q?.credentialMessage && (
                    <span className="level">{q.credentialMessage.toUpperCase()}</span>
                  )}
                </div>
                {q && !q.success ? (
                  <div className="error-box">
                    查询失败: {q.error ?? "(无错误信息)"} | 状态: {q.credentialStatus}
                  </div>
                ) : q && q.tiers.length > 0 ? (
                  <div className={`tiers tiers-tv-${settings.compactStyle ?? "card"}`}>
                    {q.tiers.map((t) => (
                      <TierRow
                        key={t.name}
                        tier={t}
                        threshold={threshold}
                        style={(settings.compactStyle ?? "card") as TierStyle}
                      />
                    ))}
                  </div>
                ) : (
                  <p className="muted">无数据</p>
                )}
              </div>
            );
          })}
        </div>
      )}
      {toastEl}
    </div>
  );
}

export default App;
