import { useEffect, useState } from "react";
import { getHistory, type HistoryPoint, type QuotaTier, type SubscriptionQuota } from "../lib/quota";
import { PROVIDER_LABEL, TIER_LABEL } from "../lib/labels";
import { countdownStr } from "../lib/format";
import { WidgetHeader } from "./WidgetHeader";
import { TierView, type TierStyle } from "./TierView";
import Aurora from "./fx/Aurora";
import Reveal from "./fx/Reveal";
import type { ThemeDef } from "../theme";

/** 轻量 SVG 消耗速率线:相邻历史点求 Δ利用率/Δt → %/小时(重置导致的回落截为 0),
 *  高度按窗口内峰值归一。颜色仍跟随当前利用率的状态色。 */
function Trend({ points, threshold }: { points: HistoryPoint[]; threshold: number }) {
  if (points.length < 2) {
    return <div className="trend-empty">数据积累中…</div>;
  }
  const w = 200;
  const h = 28;
  const rates: number[] = [];
  for (let i = 1; i < points.length; i++) {
    const dtH = (points[i].queriedAt - points[i - 1].queriedAt) / 3_600_000;
    const d = points[i].utilization - points[i - 1].utilization;
    rates.push(dtH > 0 ? Math.max(0, d) / dtH : 0);
  }
  const max = Math.max(...rates, 0.001);
  const step = rates.length > 1 ? w / (rates.length - 1) : w;
  const coords = rates.map((r, i) => [i * step, h - (r / max) * (h - 2) - 1] as const);
  const line = coords
    .map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`)
    .join(" ");
  const area = `${line} L${w},${h} L0,${h} Z`;
  // 颜色跟随告警阈值(与 TierView 的 stateFor 同一规则)
  const last = points[points.length - 1];
  const color =
    last.utilization >= threshold ? "var(--danger)"
    : last.utilization >= 70 ? "var(--warn)"
    : "var(--accent)";
  return (
    <svg className="trend" width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img">
      <title>消耗速率(%/小时)· 随额度查询每 5 分钟采样</title>
      <path d={area} fill={color} opacity="0.14" stroke="none" />
      <path
        d={line} fill="none" stroke={color} strokeWidth="1.5"
        strokeLinecap="round" strokeLinejoin="round"
      />
      <circle cx={coords[coords.length - 1][0]} cy={coords[coords.length - 1][1]} r="2" fill={color} />
    </svg>
  );
}

function TierBlock({
  tier,
  threshold,
  points,
  style,
}: {
  tier: QuotaTier;
  threshold: number;
  points: HistoryPoint[];
  style: TierStyle;
}) {
  return (
    <div className={`dash-tier dash-tier-${style}`}>
      <TierView
        tier={tier}
        label={TIER_LABEL[tier.name] ?? tier.name}
        threshold={threshold}
        style={style}
        size="lg"
        cd={countdownStr(tier.resetsAt)}
      />
      <Trend points={points} threshold={threshold} />
    </div>
  );
}

export function Dashboard({
  quotas,
  threshold,
  opacity,
  style,
  theme,
  onClose,
}: {
  quotas: Record<string, SubscriptionQuota>;
  threshold: number;
  opacity: number;
  style: TierStyle;
  theme: ThemeDef;
  onClose: () => void;
}) {
  const providers = Object.keys(quotas);
  const [trends, setTrends] = useState<Record<string, HistoryPoint[]>>({});
  const quotasKey = JSON.stringify(quotas);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      // 并行拉取全部 provider:tier 的历史(此前逐个 await)
      const jobs: Promise<[string, HistoryPoint[]]>[] = [];
      for (const p of providers) {
        const q = quotas[p];
        if (!q?.success) continue;
        for (const t of q.tiers) {
          const key = `${p}:${t.name}`;
          jobs.push(
            getHistory(p, t.name, 288)
              .then((pts) => [key, pts] as [string, HistoryPoint[]])
              .catch(() => [key, []] as [string, HistoryPoint[]]),
          );
        }
      }
      const entries = await Promise.all(jobs);
      if (!cancelled) setTrends(Object.fromEntries(entries));
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quotasKey]);

  return (
    <div
      className="dashboard"
      style={{ "--card-opacity": opacity } as Record<string, number>}
    >
      <div className="fx-aurora fx-aurora-dim" aria-hidden>
        <Aurora
          colorStops={theme.stops}
          lightMode={theme.light}
          amplitude={0.55}
          blend={0.42}
          speed={0.7}
        />
      </div>
      <WidgetHeader
        title="表盘"
        buttons={[{ icon: "▼", title: "收起", onClick: onClose }]}
      />
      <div className="dash-providers">
        {providers.map((p, pi) => {
          const q = quotas[p];
          if (!q?.success) return null;
          return (
            <Reveal key={p} delay={pi * 0.06}>
              <div className="dash-provider">
                <div className="dash-prov-head">
                  {PROVIDER_LABEL[p] ?? p}
                  {q.credentialMessage && (
                    <span className="level">{q.credentialMessage.toUpperCase()}</span>
                  )}
                </div>
                {q.tiers.map((t) => (
                  <TierBlock
                    key={t.name}
                    tier={t}
                    threshold={threshold}
                    points={trends[`${p}:${t.name}`] ?? []}
                    style={style}
                  />
                ))}
              </div>
            </Reveal>
          );
        })}
      </div>
    </div>
  );
}
