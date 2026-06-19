import type { QuotaTier } from "../lib/quota";

export type TierStyle = "card" | "ring" | "bar" | "pill";

function colorFor(util: number, threshold: number): string {
  if (util >= threshold) return "var(--danger)";
  if (util >= 70) return "var(--warn)";
  return "var(--ok)";
}

function stateFor(util: number, threshold: number): "ok" | "warn" | "danger" {
  if (util >= threshold) return "danger";
  if (util >= 70) return "warn";
  return "ok";
}

/**
 * 统一的 tier 展示组件:普通悬浮窗 / 展开表盘 / 紧凑模式共用。
 * 根据 style 渲染 card / ring / bar / pill 四种形态。
 * size: "sm"(紧凑/普通) | "lg"(展开表盘)。
 */
export function TierView({
  tier,
  label,
  threshold,
  style,
  size = "sm",
}: {
  tier: QuotaTier;
  label: string;
  threshold: number;
  style: TierStyle;
  size?: "sm" | "lg";
}) {
  const pct = Math.round(tier.utilization);
  const clamped = Math.min(tier.utilization, 100);
  const state = stateFor(tier.utilization, threshold);
  const color = colorFor(tier.utilization, threshold);
  const alarmed = tier.utilization >= threshold;
  const wrapCls = `tv tv-${style} tv-${size} ${alarmed ? "tv-alarmed" : ""}`;

  // ── 圆环 ──
  if (style === "ring") {
    const px = size === "lg" ? 56 : 40;
    const stroke = size === "lg" ? 5 : 4;
    const r = (px - stroke) / 2;
    const c = 2 * Math.PI * r;
    const dash = (clamped / 100) * c;
    return (
      <div className={wrapCls}>
        <div className="tv-ring-box" style={{ color }}>
          <svg width={px} height={px} className="tv-ring-svg">
            <circle cx={px / 2} cy={px / 2} r={r} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth={stroke} />
            <circle
              cx={px / 2} cy={px / 2} r={r} fill="none"
              stroke="currentColor" strokeWidth={stroke}
              strokeDasharray={`${dash} ${c}`} strokeLinecap="round"
              transform={`rotate(-90 ${px / 2} ${px / 2})`}
              className="tv-ring-fg"
            />
          </svg>
          <span className={`tv-ring-pct tv-state-${state}`}>{pct}%</span>
        </div>
        <span className="tv-ring-label">{label}</span>
      </div>
    );
  }

  // ── 胶囊 ──
  if (style === "pill") {
    return (
      <div className={wrapCls}>
        <span className={`tv-pill tv-state-${state}`}>
          <span className="tv-pill-dot" />
          <span className="tv-pill-label">{label}</span>
          <span className="tv-pill-pct">{pct}%</span>
        </span>
      </div>
    );
  }

  // ── 进度条 ──
  if (style === "bar") {
    return (
      <div className={wrapCls}>
        <div className="tv-bar-top">
          <span className="tv-name">{label}</span>
          <span className={`tv-pct tv-state-${state}`}>{pct}%</span>
        </div>
        <div className="tv-bar-track">
          <div className={`tv-bar-fill tv-state-${state}`} style={{ width: `${clamped}%` }} />
        </div>
      </div>
    );
  }

  // ── 默认卡片:标签 + 大百分比 + 进度条 ──
  return (
    <div className={wrapCls}>
      <div className="tv-card-top">
        <span className="tv-name">{label}</span>
        <span className={`tv-pct tv-state-${state}`}>{pct}%</span>
      </div>
      <div className="tv-bar-track">
        <div className={`tv-bar-fill tv-state-${state}`} style={{ width: `${clamped}%` }} />
      </div>
    </div>
  );
}
