/**
 * 浏览器 mock:无 Tauri 环境(`pnpm dev` 纯浏览器预览)时提供确定性演示数据,
 * 让 UI 开发与视觉验证不依赖 Rust 后端。tauri dev / tauri build 下不会走到这里。
 * 设置的修改会镜像到 localStorage,主题/样式切换在 HMR 后仍可保留。
 */
import type { PersonalPlan, Settings, SubscriptionQuota } from "./quota";
import type { HistoryPoint } from "./quota";
import { sliceUsage, type UsageBucket, type UsageSession, type UsageSummary } from "./usage";

// ── 确定性伪随机(LCG):预览数据每次一致,截图对比才稳定 ──
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}
const hash = (str: string) => {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
};

const MOCK_SETTINGS: Settings = {
  providers: ["zhipu", "kimi"],
  pollIntervalSec: 300,
  alarmThreshold: 85,
  autostart: false,
  alwaysOnTop: true,
  clickThrough: false,
  opacity: 0.94,
  theme: "暖阳",
  windowSizes: {},
  lastMode: "normal",
  compactStyle: "card",
  usageSyncIntervalSec: 1800,
  closeToTray: true,
  trayHintShown: true,
  petEnabled: true,
  petScale: 1,
  petWander: true,
  petPosition: null,
};

const LS_KEY = "mytome-mock-settings";
let settingsCache: Settings | null = null;

function loadSettings(): Settings {
  const cached = settingsCache;
  if (cached) return cached;
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) {
      const merged: Settings = { ...MOCK_SETTINGS, ...(JSON.parse(raw) as Partial<Settings>) };
      settingsCache = merged;
      return merged;
    }
  } catch {
    /* ignore */
  }
  const fresh: Settings = { ...MOCK_SETTINGS };
  settingsCache = fresh;
  return fresh;
}

function saveSettings(s: Settings) {
  settingsCache = s;
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(s));
  } catch {
    /* ignore */
  }
}

const TIERS: Record<string, { name: string; util: number; resetsInH?: number }[]> = {
  zhipu: [
    { name: "five_hour", util: 42.3, resetsInH: 3.2 },
    { name: "weekly_limit", util: 76.8, resetsInH: 52 },
    { name: "mcp_monthly", util: 15.2 },
  ],
  kimi: [
    { name: "five_hour", util: 31.5, resetsInH: 1.4 },
    { name: "weekly_limit", util: 58.1, resetsInH: 96 },
  ],
};

function quota(provider: string): SubscriptionQuota {
  const tiers = TIERS[provider] ?? [];
  const now = Date.now();
  return {
    provider,
    credentialStatus: "valid",
    // 与真站一致:zhipu=套餐档位(lite/pro),kimi=会员等级名(来自 /me)
    credentialMessage: provider === "zhipu" ? "pro" : provider === "kimi" ? "allegretto" : null,
    success: true,
    tiers: tiers.map((t) => ({
      name: t.name,
      utilization: t.util,
      resetsAt: t.resetsInH
        ? new Date(now + t.resetsInH * 3_600_000).toISOString()
        : null,
    })),
    extraUsage: null,
    error: null,
    queriedAt: now,
  };
}

function history(provider: string, tier: string, limit: number): HistoryPoint[] {
  const target = TIERS[provider]?.find((t) => t.name === tier)?.util ?? 40;
  const rand = rng(hash(`${provider}:${tier}`));
  const pts: HistoryPoint[] = [];
  let v = Math.max(5, target - 14);
  const now = Date.now();
  const stepMs = 5 * 60_000;
  for (let i = limit - 1; i >= 0; i--) {
    v += (rand() - 0.45) * 2.4 + (target - v) * 0.015;
    v = Math.min(99, Math.max(2, v));
    pts.push({ queriedAt: now - i * stepMs, utilization: Math.round(v * 10) / 10 });
  }
  pts[pts.length - 1].utilization = target;
  return pts;
}

function personalPlan(): PersonalPlan {
  const now = new Date();
  const end = new Date(now);
  end.setDate(end.getDate() + 87);
  const start = new Date(now);
  start.setDate(start.getDate() - 75);
  return {
    plan: "CodingPlan",
    planType: "Pro",
    status: "Running",
    startTime: start.toISOString(),
    endTime: end.toISOString(),
    autoRenew: true,
    credentialStatus: "valid",
    success: true,
    error: null,
    queriedAt: now.getTime(),
  };
}

const MODELS = ["GLM-4.6", "Kimi-K2", "GLM-4.5-Air", "MiniMax-M1"];
const SOURCES = ["ZCode", "Claude Code"];

function usage(days: number): UsageSummary {
  const rand = rng(20260929);
  const buckets: UsageBucket[] = [];
  const sessions: UsageSession[] = [];
  const now = new Date();
  for (let d = 29; d >= 0; d--) {
    const day = new Date(now);
    day.setDate(day.getDate() - d);
    const weekend = day.getDay() === 0 || day.getDay() === 6;
    for (let h = 8; h <= 23; h++) {
      if (rand() < (weekend ? 0.68 : 0.4)) continue;
      for (const model of MODELS) {
        if (rand() < 0.45) continue;
        const source = SOURCES[rand() < 0.6 ? 0 : 1];
        const start = new Date(day);
        start.setHours(h, Math.floor(rand() * 60), 0, 0);
        if (start > now) continue;
        const scale = weekend ? 0.4 : 1;
        buckets.push({
          source,
          model,
          bucketStart: start.toISOString(),
          inputTokens: Math.round((18_000 + rand() * 60_000) * scale),
          outputTokens: Math.round((3_000 + rand() * 12_000) * scale),
          cachedInputTokens: Math.round((40_000 + rand() * 150_000) * scale),
          reasoningOutputTokens: Math.round(rand() * 4_000 * scale),
          totalTokens: 0,
          estimatedCost: Math.round((0.25 + rand() * 1.8) * scale * 100) / 100,
        });
      }
    }
    // 每天 1–4 个会话
    const nSessions = 1 + Math.floor(rand() * 4);
    for (let s = 0; s < nSessions; s++) {
      const hours = new Array(24).fill(0);
      const activeH = 9 + Math.floor(rand() * 13);
      hours[activeH] = 1 + Math.floor(rand() * 5);
      if (activeH + 1 < 24 && rand() < 0.6) hours[activeH + 1] = Math.floor(rand() * 3);
      const start = new Date(day);
      start.setHours(activeH, 0, 0, 0);
      const dur = 25 + Math.floor(rand() * 180);
      const end = new Date(start.getTime() + dur * 60_000);
      sessions.push({
        source: SOURCES[rand() < 0.6 ? 0 : 1],
        project: ["mytome", "pulsar", "side-quest"][Math.floor(rand() * 3)],
        durationSeconds: dur * 60,
        activeSeconds: Math.round(dur * 60 * (0.3 + rand() * 0.5)),
        messageCount: 8 + Math.floor(rand() * 60),
        userMessageCount: 4 + Math.floor(rand() * 20),
        userPromptHours: hours,
        firstMessageAt: start.toISOString(),
        lastMessageAt: (end > now ? now : end).toISOString(),
      });
    }
  }
  buckets.forEach((b) => {
    b.totalTokens = b.inputTokens + b.outputTokens + b.cachedInputTokens + b.reasoningOutputTokens;
  });

  const agg = sliceUsage(buckets, sessions, days);
  return {
    provider: "vibeusage",
    success: true,
    error: null,
    queriedAt: Date.now(),
    buckets,
    sessions,
    ...agg,
    dateRange: null,
  };
}

/** mock 命令分发:参数名与 Tauri invoke 一致(camelCase)。 */
export async function mockInvoke<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  switch (name) {
    case "get_settings":
      return structuredClone(loadSettings()) as T;
    case "set_settings":
      saveSettings(structuredClone(args.settings as Settings));
      return undefined as T;
    case "get_quota":
      return quota(args.provider as string) as T;
    case "get_personal_plan":
      return personalPlan() as T;
    case "get_history":
      return history(
        args.provider as string,
        args.tier as string,
        (args.limit as number) ?? 288,
      ) as T;
    case "get_usage":
      return usage((args.days as number) ?? 0) as T;
    case "sync_usage":
      return { success: true, exitCode: 0, lastLine: "synced", error: "" } as T;
    case "set_provider_key":
    case "set_huoshan_credential":
    case "set_always_on_top":
    case "set_autostart":
    case "toggle_click_through":
    case "save_window_size":
    case "set_pet_visible":
    case "save_pet_position":
      return undefined as T;
    case "get_cached_quotas":
      // 浏览器预览无轮询,返回常用两家的额度当快照
      return { zhipu: quota("zhipu"), kimi: quota("kimi") } as T;
    case "clear_provider_key": {
      const s = loadSettings();
      saveSettings({ ...s, providers: s.providers.filter((p) => p !== args.provider) });
      return undefined as T;
    }
    default:
      throw new Error(`[mock] 未知命令: ${name}`);
  }
}
