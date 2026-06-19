import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  getHistory,
  type HistoryPoint,
  type QuotaTier,
  type SubscriptionQuota,
} from "../lib/quota";
import { TierView, type TierStyle } from "./TierView";

async function startDrag() {
  try {
    await getCurrentWindow().startDragging();
  } catch {
    /* ignore */
  }
}

const TIER_LABEL: Record<string, string> = {
  five_hour: "5小时窗",
  weekly_limit: "周限额",
  mcp_monthly: "MCP月度",
};

/** 轻量 SVG 趋势线:把 utilization 序列画成折线(0–100 映射到高度)。 */
function Trend({ points }: { points: HistoryPoint[] }) {
  if (points.length < 2) {
    return <div className="trend-empty">数据积累中…</div>;
  }
  const w = 200;
  const h = 28;
  const max = 100;
  const step = w / (points.length - 1);
  const path = points
    .map((p, i) => {
      const x = i * step;
      const y = h - (Math.min(p.utilization, max) / max) * h;
      return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  const last = points[points.length - 1];
  const color = last.utilization >= 90 ? "#ef4444" : last.utilization >= 70 ? "#f59e0b" : "#22c55e";
  return (
    <svg className="trend" width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
      <path d={path} fill="none" stroke={color} strokeWidth="1.5" />
      <circle cx={w} cy={h - (Math.min(last.utilization, max) / max) * h} r="2" fill={color} />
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
    <div className="dash-tier">
      <TierView
        tier={tier}
        label={TIER_LABEL[tier.name] ?? tier.name}
        threshold={threshold}
        style={style}
        size="lg"
      />
      <Trend points={points} />
    </div>
  );
}

export function Dashboard({
  quotas,
  threshold,
  opacity,
  style,
  onClose,
}: {
  quotas: Record<string, SubscriptionQuota>;
  threshold: number;
  opacity: number;
  style: TierStyle;
  onClose: () => void;
}) {
  const providers = Object.keys(quotas);
  const [trends, setTrends] = useState<Record<string, HistoryPoint[]>>({});

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const all: Record<string, HistoryPoint[]> = {};
      for (const p of providers) {
        const q = quotas[p];
        if (!q?.success) continue;
        for (const t of q.tiers) {
          const key = `${p}:${t.name}`;
          try {
            all[key] = await getHistory(p, t.name, 288);
          } catch {
            all[key] = [];
          }
        }
      }
      if (!cancelled) setTrends(all);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(quotas)]);

  return (
    <div
      className="dashboard"
      style={{ "--card-opacity": opacity } as Record<string, number>}
    >
      <header
        className="widget-header"
        data-tauri-drag-region
        onMouseDown={() => startDrag()}
      >
        <span className="brand">表盘</span>
        <button className="refresh" onMouseDown={(e) => e.stopPropagation()} onClick={onClose} title="收起">▼</button>
      </header>
      <div className="dash-providers">
        {providers.map((p) => {
          const q = quotas[p];
          if (!q?.success) return null;
          return (
            <div key={p} className="dash-provider">
              <div className="dash-prov-head">
                {p}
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
          );
        })}
      </div>
    </div>
  );
}
