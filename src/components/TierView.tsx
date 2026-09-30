import type { QuotaTier } from "../lib/quota";
import Counter from "./fx/Counter";

export type TierStyle = "card" | "ring" | "bar" | "pill";

/** 利用率 → 展示状态(告警阈值可配,≥70 固定为 warn)。全应用统一走这里。 */
export function stateFor(util: number, threshold: number): "ok" | "warn" | "danger" {
  if (util >= threshold) return "danger";
  if (util >= 70) return "warn";
  return "ok";
}

function colorFor(util: number, threshold: number): string {
  if (util >= threshold) return "var(--danger)";
  if (util >= 70) return "var(--warn)";
  return "var(--accent)";
}

/**
 * 统一的 tier 展示组件:普通悬浮窗 / 展开表盘 / 紧凑模式共用。
 * 根据 style 渲染 card / ring / bar / pill 四种形态。
 * size: "sm"(紧凑/普通) | "lg"(展开表盘,百分比用 Counter 数字滚动)。
 * 颜色全部走 CSS 变量,主题切换即时跟随。
 */
export function TierView({
  tier,
  label,
  threshold,
  style,
  size = "sm",
  cd,
}: {
  tier: QuotaTier;
  label: string;
  threshold: number;
  style: TierStyle;
  size?: "sm" | "lg";
  /** 距重置倒计时(countdownStr);ring/pill 形态在组件内渲染,card/bar 由调用方渲染 */
  cd?: string | null;
}) {
  const pct = Math.round(tier.utilization);
  const clamped = Math.min(tier.utilization, 100);
  const state = stateFor(tier.utilization, threshold);
  const color = colorFor(tier.utilization, threshold);
  const alarmed = tier.utilization >= threshold;
  const wrapCls = `tv tv-${style} tv-${size} ${alarmed ? "tv-alarmed" : ""}`;
  // 告警三重编码(HIG:不单靠颜色):状态色 + ⚠ 图标 + 加粗
  const alertEl = alarmed ? (
    <span className="tv-alert" title="已达告警阈值">⚠</span>
  ) : null;

  // lg 的百分比数字滚动(sm 保持静态:小窗克制)
  const pctEl =
    size === "lg" ? (
      <>
        <Counter value={pct} fontSize={16} digitStyle={{ fontVariantNumeric: "tabular-nums" }} />
        {"%"}
      </>
    ) : (
      <>{pct}%</>
    );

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
            <circle cx={px / 2} cy={px / 2} r={r} fill="none" stroke="var(--track)" strokeWidth={stroke} />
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
        <span className="tv-ring-label">{alertEl}{label}</span>
        {cd && <span className="tv-ring-cd">重置 {cd} 后</span>}
      </div>
    );
  }

  // ── 胶囊 ──
  if (style === "pill") {
    return (
      <div className={wrapCls}>
        <span className={`tv-pill tv-state-${state}`}>
          <span className="tv-pill-dot" />
          <span className="tv-pill-label">{alertEl}{label}</span>
          <span className="tv-pill-pct">{pct}%</span>
          {cd && <span className="tv-pill-cd">重置 {cd} 后</span>}
        </span>
      </div>
    );
  }

  // ── 进度条 ──
  if (style === "bar") {
    return (
      <div className={wrapCls}>
        <div className="tv-bar-top">
          <span className="tv-name">{alertEl}{label}</span>
          <span className={`tv-pct tv-state-${state}`}>{pctEl}</span>
        </div>
        <div className="tv-bar-track">
          <div className={`tv-bar-fill tv-state-${state}`} style={{ width: `${clamped}%` }} />
        </div>
      </div>
    );
  }

  // ── 默认卡片:标签 + 大百分比 + 渐变进度条 ──
  return (
    <div className={wrapCls}>
      <div className="tv-card-top">
        <span className="tv-name">{alertEl}{label}</span>
        <span className={`tv-pct tv-state-${state}`}>{pctEl}</span>
      </div>
      <div className="tv-bar-track">
        <div className={`tv-bar-fill tv-state-${state}`} style={{ width: `${clamped}%` }} />
      </div>
    </div>
  );
}
