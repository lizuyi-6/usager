/**
 * 迷你柱状图(每日成本 / 24h 活跃分布共用)。
 * 固定 360x56,柱宽 70%、间距 30%,底部留 10px 标注空间。
 * 取代 UsagePanel 里 CostTrend / HourChart 两份雷同实现。
 */
export interface MiniBar {
  key: string;
  value: number;
  /** 柱色(CSS 变量或色值,由调用方按语义决定:峰值/热点高亮等)。 */
  fill: string;
  /** 底部标注文字;不传则该柱不画标注。 */
  label?: string;
}

export function MiniBars({ bars }: { bars: MiniBar[] }) {
  const w = 360;
  const h = 56;
  const max = Math.max(...bars.map((b) => b.value), 0.01);
  const slot = w / Math.max(bars.length, 1);
  const barW = slot * 0.7;
  const gap = slot * 0.3;
  return (
    <svg className="usage-trend" width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
      {bars.map((b, i) => {
        const bh = (b.value / max) * (h - 14);
        const x = i * (barW + gap) + gap / 2;
        const y = h - bh - 10;
        return (
          <g key={b.key}>
            <rect x={x} y={y} width={barW} height={Math.max(bh, 1)} rx={1.5} fill={b.fill} />
            {b.label && (
              <text
                x={x + barW / 2}
                y={h - 1}
                textAnchor="middle"
                fontSize="7"
                fill="var(--ghost)"
              >
                {b.label}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}
