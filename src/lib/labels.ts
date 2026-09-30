/**
 * 展示名映射:厂商 / 限速窗口 / 特殊 provider 常量。
 * App 悬浮窗、设置页、表盘共用同一份(此前三处各持一份副本)。
 */

/** 限速窗口的中文标签。 */
export const TIER_LABEL: Record<string, string> = {
  five_hour: "5小时窗",
  weekly_limit: "周限额",
  mcp_monthly: "MCP月度",
};

/** "利用率型"厂商(设置页可配 API Key 的三家)。label 用于设置页,short 用于悬浮窗。 */
export const PROVIDERS: { id: string; label: string; short: string }[] = [
  { id: "zhipu", label: "智谱 GLM", short: "智谱" },
  { id: "kimi", label: "Kimi", short: "Kimi" },
  { id: "minimax", label: "MiniMax", short: "MiniMax" },
];

export const PROVIDER_LABEL: Record<string, string> = Object.fromEntries(
  PROVIDERS.map((p) => [p.id, p.short]),
);

/** 非利用率型的特殊 provider(套餐/用量),不进 providers 列表。 */
export const HUOSHAN_LABEL = "火山引擎";
