/**
 * 展示格式化工具:日期/倒计时/百分比/数字。
 * 全应用唯一一份(此前 formatDate/dayKey/countdownStr/usd 等散落在 5 个文件里)。
 */

/** 百分比取整(利用率展示统一走这里)。 */
export function pct(v: number): number {
  return Math.round(v);
}

/** 距重置时间的倒计时:"3d5h" / "4h12m" / "35m"。已过期返回 null。 */
export function countdownStr(resetsAt: string | null): string | null {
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

/** 距某个未来时间的整天数(套餐剩余天数)。过去/无效时间返回 null。 */
export function daysUntil(endTime: string | null): number | null {
  if (!endTime) return null;
  const t = new Date(endTime).getTime();
  if (isNaN(t)) return null;
  const diff = t - Date.now();
  return Math.floor(diff / 86_400_000);
}

/** ISO 时间 → "YYYY-MM-DD"(本地时区)。无效时原样返回。 */
export function formatDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** 取 ISO8601/日期串里的 YYYY-MM-DD(本地时区)。无效日期退化取前 10 字符。 */
export function dayKey(iso: string): string | null {
  if (!iso) return null;
  const t = new Date(iso);
  if (isNaN(t.getTime())) {
    return iso.length >= 10 ? iso.slice(0, 10) : null;
  }
  const y = t.getFullYear();
  const m = String(t.getMonth() + 1).padStart(2, "0");
  const d = String(t.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** "最近 N 天"切片的起始日(今天本地时区的 YYYY-MM-DD)。 */
export function cutoffKey(days: number): string {
  const c = new Date();
  c.setHours(0, 0, 0, 0);
  c.setDate(c.getDate() - (days - 1));
  return `${c.getFullYear()}-${String(c.getMonth() + 1).padStart(2, "0")}-${String(c.getDate()).padStart(2, "0")}`;
}

// ── 用量数字格式化 ──

export function usd(n: number): string {
  if (n >= 1000) return `$${(n / 1000).toFixed(2)}k`;
  return `$${n.toFixed(2)}`;
}

export function tokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}K`;
  return `${n}`;
}

/** 消息/会话等计数:千分位,不用 K/M 缩写。 */
export function count(n: number): string {
  return n.toLocaleString("zh-CN");
}

export function mins(n: number): string {
  if (n >= 60) return `${(n / 60).toFixed(1)}h`;
  return `${n}m`;
}
