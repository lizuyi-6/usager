/**
 * 紧凑模式的汇总视图:跨厂商找最高利用率,按所选样式(card/ring/bar/pill)展示。
 * 从 App.tsx 抽出;状态判定复用 TierView 的 stateFor。
 */
import { stateFor } from "./TierView";
import { PROVIDER_LABEL, TIER_LABEL } from "../lib/labels";
import { pct } from "../lib/format";
import type { SubscriptionQuota } from "../lib/quota";

/** 跨厂商扫描结果:利用率最高的 tier + 告警计数。 */
export function maxTierAcross(
  providers: string[],
  quotas: Record<string, SubscriptionQuota>,
  threshold: number,
): { maxUtil: number; maxProvider: string | null; maxTierName: string; alarmedCount: number } {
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
  return { maxUtil, maxProvider, maxTierName, alarmedCount };
}

export function CompactSummary({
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

  const { maxUtil, maxProvider, maxTierName, alarmedCount } = maxTierAcross(
    providers,
    quotas,
    threshold,
  );
  const alarmed = alarmedCount > 0;
  const state = stateFor(maxUtil, threshold);

  if (!maxProvider) {
    // 没有可用的 quota 数据(查询失败或无 tier)
    const anyFailed = providers.some((p) => {
      const q = quotas[p];
      return q && !q.success;
    });
    return (
      <div className="compact-summary" onClick={onExpand} title="点击展开">
        {alarmed ? (
          <span className="compact-alarm">⚠ 额度告警</span>
        ) : anyFailed ? (
          <span className="compact-alarm compact-alarm-soft">查询失败 · {providers.length} 厂商</span>
        ) : (
          <span className="muted">额度正常 · {providers.length} 个厂商</span>
        )}
      </div>
    );
  }

  const providerLabel = PROVIDER_LABEL[maxProvider] ?? maxProvider;
  const tierLabel = TIER_LABEL[maxTierName] ?? maxTierName;
  const value = pct(maxUtil);

  // ── 圆环样式 ──
  if (style === "ring") {
    const size = 52;
    const stroke = 4;
    const r = (size - stroke) / 2;
    const c = 2 * Math.PI * r;
    const dash = (Math.min(value, 100) / 100) * c;
    return (
      <div className="compact-summary compact-ring-wrap" onClick={onExpand} title="点击展开">
        <div className="ring-container">
          <svg width={size} height={size} className="ring-svg">
            <circle
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke="var(--track)"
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
          <div className={`ring-pct ring-${state}`}>{value}%</div>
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
          <span className={`compact-pct compact-pct-sm`} data-state={state}>{value}%</span>
        </div>
        <div className="compact-bar">
          <div
            className={`compact-bar-fill bar-${state}`}
            style={{ width: `${Math.min(value, 100)}%` }}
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
          <span className="compact-pill-pct">{value}%</span>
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
        <div className="compact-pct" data-state={state}>{value}%</div>
        {alarmed && <span className="compact-dot" />}
      </div>
    </div>
  );
}
