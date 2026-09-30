import { useEffect, useState } from "react";
import {
  getQuota,
  getSettings,
  getPersonalPlan,
  type PersonalPlan,
  type QuotaTier,
  type Settings,
  type SubscriptionQuota,
} from "./lib/quota";
import { PROVIDER_LABEL, TIER_LABEL } from "./lib/labels";
import { countdownStr } from "./lib/format";
import type { Mode } from "./lib/window";
import { applyTheme, themeByName } from "./theme";
import SpotlightCard from "./components/fx/SpotlightCard";
import { SettingsPanel } from "./components/SettingsPanel";
import { Dashboard } from "./components/Dashboard";
import { UsagePanel } from "./components/UsagePanel";
import { PersonalPlanCard } from "./components/PersonalPlanCard";
import { CompactSummary } from "./components/CompactSummary";
import { WidgetHeader } from "./components/WidgetHeader";
import { TierView, stateFor, type TierStyle } from "./components/TierView";
import { useAppEvents } from "./hooks/useAppEvents";
import { useToast } from "./hooks/useToast";
import { useWindowMode } from "./hooks/useWindowMode";
import { useReducedMotion } from "./lib/reducedMotion";
import { emit } from "@tauri-apps/api/event";
import "./App.css";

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
        cd={cd}
      />
      {cd && style !== "ring" && style !== "pill" && (
        <span className="tier-cd">重置 {cd} 后</span>
      )}
    </>
  );
}

/** 一眼结论行(ADHD 认知减负):一行字回答"现在状况如何",不必逐卡扫数字。
 *  取全窗最紧张的 tier 定状态;图标 + 文字 + 颜色三重编码,不单靠色。
 *  role="status" 让读屏器在状态变化时主动播报。 */
function Verdict({
  worst,
  threshold,
}: {
  worst: { provider: string; tier: QuotaTier } | null;
  threshold: number;
}) {
  if (!worst) return null;
  const st = stateFor(worst.tier.utilization, threshold);
  const label = TIER_LABEL[worst.tier.name] ?? worst.tier.name;
  const prov = PROVIDER_LABEL[worst.provider] ?? worst.provider;
  const text =
    st === "danger" ? `${label}将用尽` : st === "warn" ? `${label}额度吃紧` : "额度充足";
  return (
    <div className={`verdict verdict-${st}`} role="status">
      <span className="verdict-icon" aria-hidden="true">{st === "ok" ? "✓" : "⚠"}</span>
      <span className="verdict-text">{text}</span>
      <span className="verdict-detail">
        {st === "ok" ? "最高 " : ""}{prov} · {label} {Math.round(worst.tier.utilization)}%
      </span>
    </div>
  );
}

function App() {
  // 减少动效:App 常驻,由它保证 html[data-reduce-motion] 在所有视图下都被同步
  useReducedMotion();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [quotas, setQuotas] = useState<Record<string, SubscriptionQuota>>({});
  const [plan, setPlan] = useState<PersonalPlan | null>(null);
  const [loading, setLoading] = useState(false);
  const { toast, show: showToast, dismiss: dismissToast } = useToast();
  const { mode, setMode, applyInitialMode, overlay, setOverlay } = useWindowMode(
    settings,
    setSettings,
  );

  // 主题:PULSAR 配色系统,变量挂 :root;settings.theme 持久化("system" 等旧值回落暖阳)
  const theme = themeByName(settings?.theme);
  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  async function loadSettings() {
    const s = await getSettings();
    setSettings(s);
    return s;
  }

  async function refresh(providers?: string[]) {
    const ps = providers ?? settings?.providers ?? [];
    if (ps.length === 0) return;
    setLoading(true);
    // 桌宠联动:查询期间等待,结束后成功跳/失败哭(桌面无宠物窗口时 emit 无害)
    await emit("pet-react", { action: "waiting" });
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
    const failed = results.some(([, q]) => !q.success);
    await emit("pet-react", { action: failed ? "failed" : "jump" });
  }

  // 启动:加载设置 → 首次查询 → 恢复上次窗口形态
  useEffect(() => {
    (async () => {
      const s = await loadSettings();
      if (s.providers.length === 0) setOverlay("settings");
      else await refresh(s.providers);
      // 火山引擎套餐:与 quota 平行,初始化拉一次(若配了 AK/SK)
      getPersonalPlan("CodingPlan").then(setPlan).catch(() => {});
      // 恢复上次模式 + 该模式下的尺寸(后端 setup 已设过初始尺寸,此处对齐前端 state)
      await applyInitialMode((s.lastMode as Mode) ?? "normal", s);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 后端轮询事件:quota/plan 自动更新;托盘提示与打开设置
  useAppEvents({
    onQuotaUpdate: setQuotas,
    onPlanUpdate: setPlan,
    onTrayHint: () => showToast("已最小化到系统托盘 · 后台继续监控"),
    onOpenSettings: () => setOverlay("settings"),
  });

  if (!settings) return <div className="widget"><p className="muted">加载中…</p></div>;

  const toastEl = toast && (
    <div className="tray-toast" onClick={dismissToast}>{toast}</div>
  );

  if (overlay === "settings") {
    return (
      <SettingsPanel
        settings={settings}
        theme={theme}
        onThemeChange={setSettings}
        onSaved={async (s) => {
          // 样式选择会实时调 onSaved;这里更新 state 但不关设置页(样式可继续切)
          setSettings(s);
          // refresh 单独捕获:额度查询失败不应阻断样式切换/保存反馈
          try {
            await refresh(s.providers);
          } catch (e) {
            console.warn("[onSaved] refresh failed:", e);
          }
        }}
        onClose={() => setOverlay("none")}
      />
    );
  }

  if (overlay === "usage") {
    return (
      <UsagePanel
        opacity={settings.opacity}
        theme={theme}
        onClose={() => setOverlay("none")}
      />
    );
  }

  if (mode === "expanded") {
    return (
      <Dashboard
        quotas={quotas}
        threshold={settings.alarmThreshold}
        opacity={settings.opacity}
        style={(settings.compactStyle ?? "card") as TierStyle}
        theme={theme}
        onClose={() => setMode("normal")}
      />
    );
  }

  const providers = settings.providers;
  const threshold = settings.alarmThreshold;
  const anyAlarmed = Object.values(quotas).some((q) =>
    q.tiers.some((t) => t.utilization >= threshold),
  );
  // 全窗最紧张的 tier:决定一眼结论行的文字与状态
  const worst = providers
    .map((p) => {
      const q = quotas[p];
      return q?.success ? q.tiers.map((t) => ({ provider: p, tier: t })) : [];
    })
    .flat()
    .reduce<{ provider: string; tier: QuotaTier } | null>(
      (acc, x) => (!acc || x.tier.utilization > acc.tier.utilization ? x : acc),
      null,
    );

  if (mode === "compact") {
    return (
      <div
        className={`widget widget-compact ${anyAlarmed ? "widget-alarmed" : ""}`}
        style={{ "--card-opacity": settings.opacity } as Record<string, number>}
      >
        <WidgetHeader
          title="MyTome"
          buttons={[
            { icon: loading ? "…" : "↻", title: "刷新", onClick: () => refresh(), disabled: loading },
            { icon: "▲", title: "展开表盘", onClick: () => setMode("expanded") },
            { icon: "⚙", title: "设置", onClick: () => setOverlay("settings") },
          ]}
        />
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
      <WidgetHeader
        title="MyTome"
        buttons={[
          { icon: loading ? "…" : "↻", title: "刷新", onClick: () => refresh(), disabled: loading },
          { icon: "▲", title: "展开表盘", onClick: () => setMode("expanded") },
          { icon: "$", title: "用量统计", onClick: () => setOverlay("usage") },
          { icon: "−", title: "收起", onClick: () => setMode("compact") },
          { icon: "⚙", title: "设置", onClick: () => setOverlay("settings") },
        ]}
      />

      <Verdict worst={worst} threshold={threshold} />

      {providers.length === 0 && !plan ? (
        <div className="empty" onClick={() => setOverlay("settings")}>
          <p className="muted">未配置厂商</p>
          <p className="muted">点此添加 API Key →</p>
        </div>
      ) : (
        <div className="providers">
          {providers.map((p) => {
            const q = quotas[p];
            return (
              <SpotlightCard key={p} className="provider-block" spotlightColor="var(--accent-soft)">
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
              </SpotlightCard>
            );
          })}
          {plan && plan.credentialStatus !== "not_found" && (
            <PersonalPlanCard
              plan={plan}
              onRefresh={async () => {
                const p = await getPersonalPlan("CodingPlan");
                setPlan(p);
              }}
            />
          )}
        </div>
      )}
      {toastEl}
    </div>
  );
}

export default App;
