/**
 * VibeUsage 用量统计:类型 + invoke 封装 + 本地切片聚合。
 * 与额度(quota.ts)分属两个数据域,拆开维护。
 */
import { cmd } from "./tauri";
import { cutoffKey, dayKey } from "./format";

export interface UsageBucket {
  source: string;
  model: string;
  bucketStart: string;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  reasoningOutputTokens: number;
  totalTokens: number;
  estimatedCost: number;
}
export interface UsageSession {
  source: string;
  project: string;
  durationSeconds: number;
  activeSeconds: number;
  messageCount: number;
  userMessageCount: number;
  userPromptHours: number[];
  /** 会话首/末消息时间(ISO8601)。lastMessageAt 用作归属日,供按范围切片。 */
  firstMessageAt: string | null;
  lastMessageAt: string | null;
}
export interface UsageGroup {
  key: string;
  totalTokens: number;
  estimatedCost: number;
}
export interface HourBucket {
  hour: number;
  minutes: number;
}
export interface UsageSummary {
  provider: string;
  success: boolean;
  error: string | null;
  queriedAt: number | null;
  buckets: UsageBucket[];
  totalCost: number;
  totalTokens: number;
  bySource: UsageGroup[];
  byModel: UsageGroup[];
  byDay: UsageGroup[];
  byHour: HourBucket[];
  sessionCount: number;
  totalActiveMinutes: number;
  totalMessages: number;
  peakHour: number | null;
  dateRange: [string, string] | null;
  /** 会话明细(全量),供前端按时间范围切片重算 24h 分布。 */
  sessions: UsageSession[];
}

/** 查询 VibeUsage 用量与成本。days=0全部,N=最近N天。 */
export async function getUsage(days = 0): Promise<UsageSummary> {
  return cmd<UsageSummary>("get_usage", { days });
}

// ── vibe-usage sync:上传本地用量到 vibecafe.ai ──

/** sync_usage 命令返回结果。 */
export interface SyncResult {
  success: boolean;
  exitCode: number | null;
  lastLine: string;
  error: string;
}

/** sync-log 事件 payload(后端逐行推送)。 */
export interface SyncLogEvent {
  line: string;
  done: boolean;
  success?: boolean;
  error?: string;
}

/** 手动触发上传:先 sync 再拉远端(后端内部完成拉取并 emit usage-update)。 */
export async function syncUsage(): Promise<SyncResult> {
  return cmd<SyncResult>("sync_usage");
}

// ── 本地切片聚合(纯前端,切换范围不发请求)──

/** 切片聚合结果(与 UsageSummary 的展示字段同构,但不含 buckets/sessions 明细)。 */
export interface UsageSlice {
  totalCost: number;
  totalTokens: number;
  bySource: UsageGroup[];
  byModel: UsageGroup[];
  byDay: UsageGroup[];
  byHour: HourBucket[];
  sessionCount: number;
  totalActiveMinutes: number;
  totalMessages: number;
  peakHour: number | null;
}

/**
 * 把全量明细按"最近 N 天"切片并重新聚合。days=0 表示全部。
 * - buckets: 按 bucketStart 过滤
 * - sessions: 按 lastMessageAt(缺失则 firstMessageAt)归属日过滤
 * 与后端 summarize 算法一致(降序成本、升序日期、24h 峰值)。
 */
export function sliceUsage(
  buckets: UsageBucket[],
  sessions: UsageSession[],
  days: number,
): UsageSlice {
  let keep: (key: string) => boolean = () => true;
  if (days > 0) {
    const cutoffStr = cutoffKey(days);
    keep = (key) => key >= cutoffStr;
  }

  let totalCost = 0;
  let totalTokens = 0;
  const bySource = new Map<string, { tok: number; cost: number }>();
  const byModel = new Map<string, { tok: number; cost: number }>();
  const byDay = new Map<string, { tok: number; cost: number }>();

  for (const b of buckets) {
    const key = dayKey(b.bucketStart) ?? "";
    if (days > 0 && !keep(key)) continue;
    totalCost += b.estimatedCost;
    totalTokens += b.totalTokens;
    const es = bySource.get(b.source) ?? { tok: 0, cost: 0 };
    es.tok += b.totalTokens; es.cost += b.estimatedCost; bySource.set(b.source, es);
    const em = byModel.get(b.model) ?? { tok: 0, cost: 0 };
    em.tok += b.totalTokens; em.cost += b.estimatedCost; byModel.set(b.model, em);
    const ed = byDay.get(key) ?? { tok: 0, cost: 0 };
    ed.tok += b.totalTokens; ed.cost += b.estimatedCost; byDay.set(key, ed);
  }

  // 会话切片 → 24h 分布重算
  const hourSum = new Array(24).fill(0);
  let sessionCount = 0;
  let totalActiveMinutes = 0;
  let totalMessages = 0;
  for (const s of sessions) {
    const stamp = s.lastMessageAt ?? s.firstMessageAt;
    const key = stamp ? dayKey(stamp) : null;
    if (days > 0 && key !== null && !keep(key)) continue;
    // 无时间戳的会话:days>0 时无法确定归属,保守跳过(避免污染切片);days=0 全留
    if (days > 0 && key === null) continue;
    sessionCount += 1;
    totalActiveMinutes += Math.floor(s.activeSeconds / 60);
    totalMessages += s.messageCount;
    s.userPromptHours.forEach((val, h) => {
      if (h < 24) hourSum[h] += val;
    });
  }

  const toGroups = (m: Map<string, { tok: number; cost: number }>): UsageGroup[] => {
    const v = Array.from(m.entries()).map(([key, { tok, cost }]) => ({
      key, totalTokens: tok, estimatedCost: cost,
    }));
    v.sort((a, b) => b.estimatedCost - a.estimatedCost);
    return v;
  };
  const daysList = toGroups(byDay).sort((a, b) => a.key.localeCompare(b.key));

  const byHour: HourBucket[] = hourSum.map((minutes, hour) => ({ hour, minutes }));
  let peakHour: number | null = null;
  let peakVal = 0;
  for (let h = 0; h < 24; h++) {
    if (hourSum[h] > peakVal) { peakVal = hourSum[h]; peakHour = h; }
  }
  if (peakVal === 0) peakHour = null;

  return {
    totalCost,
    totalTokens,
    bySource: toGroups(bySource),
    byModel: toGroups(byModel),
    byDay: daysList,
    byHour,
    sessionCount,
    totalActiveMinutes,
    totalMessages,
    peakHour,
  };
}
