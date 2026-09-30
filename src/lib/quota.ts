/**
 * 额度域:类型 + Tauri invoke 封装。
 * 厂商额度(SubscriptionQuota)/ 火山套餐(PersonalPlan)/ 设置 / 历史趋势 / 窗口开关。
 * 用量统计见 usage.ts。
 */
import { cmd } from "./tauri";

export type CredentialStatus = "valid" | "expired" | "not_found" | "parse_error";

export interface QuotaTier {
  name: string;
  utilization: number;
  resetsAt: string | null;
}

export interface SubscriptionQuota {
  provider: string;
  credentialStatus: CredentialStatus;
  credentialMessage: string | null;
  success: boolean;
  tiers: QuotaTier[];
  extraUsage: unknown | null;
  error: string | null;
  queriedAt: number | null;
}

export interface WindowSize {
  w: number;
  h: number;
}

/** 应用设置(与 Rust Settings 的 camelCase 对齐) */
export interface Settings {
  providers: string[];
  pollIntervalSec: number;
  alarmThreshold: number;
  autostart: boolean;
  alwaysOnTop: boolean;
  clickThrough: boolean;
  opacity: number;
  theme: string;
  windowSizes: Record<string, WindowSize>;
  lastMode: string;
  /** 紧凑模式样式:"card" | "ring" | "bar" | "pill" */
  compactStyle: string;
  /** 用量统计自动同步间隔(秒,0=不同步,默认1800) */
  usageSyncIntervalSec: number;
  /** 点 × 时的行为:true=缩到系统托盘(默认),false=真退出 */
  closeToTray: boolean;
  /** 是否已提示过"已最小化到托盘"(仅首次) */
  trayHintShown: boolean;
  /** 桌宠:随应用启动显示(托盘开关是运行时的,不写这里) */
  petEnabled: boolean;
  /** 桌宠缩放(1=192×208 逻辑像素) */
  petScale: number;
  /** 桌宠允许随机漫步 */
  petWander: boolean;
  /** 桌宠上次拖拽后的位置(物理像素;null=主屏右下角) */
  petPosition: { x: number; y: number } | null;
}

// ── 火山引擎个人版套餐(CodingPlan / AgentPlan)──
// 与额度不同,套餐是"档位+起止时间+续费",前端独立组件展示。
export interface PersonalPlan {
  plan: string;
  planType: string | null;
  status: string | null;
  startTime: string | null;
  endTime: string | null;
  autoRenew: boolean;
  /** not_found=未配置 AK/SK;expired=鉴权失败;valid=凭据可用(含未购买套餐) */
  credentialStatus: CredentialStatus;
  success: boolean;
  error: string | null;
  queriedAt: number | null;
}

/** 查询某厂商额度(key 从 keyring 读,前端不接触明文)。 */
export async function getQuota(provider: string): Promise<SubscriptionQuota> {
  return cmd<SubscriptionQuota>("get_quota", { provider });
}

/** 查询火山引擎个人版套餐(默认 CodingPlan)。 */
export async function getPersonalPlan(plan = "CodingPlan"): Promise<PersonalPlan> {
  return cmd<PersonalPlan>("get_personal_plan", { plan });
}

/** 保存火山引擎 AK + SK(后端拼成 AK|SK 单条目存 keyring)。两者同传或同空。 */
export async function setHuoshanCredential(accessKey: string, secretKey: string): Promise<void> {
  await cmd("set_huoshan_credential", { accessKey, secretKey });
}

/** 保存某厂商 api key(加密存 keyring)。空串=删除。 */
export async function setProviderKey(
  provider: string,
  apiKey: string,
): Promise<void> {
  await cmd("set_provider_key", { provider, apiKey });
}

/** 清除某厂商 api key + 从 providers 列表移除(后端一步完成)。 */
export async function clearProviderKey(provider: string): Promise<void> {
  await cmd("clear_provider_key", { provider });
}

export async function getSettings(): Promise<Settings> {
  return cmd<Settings>("get_settings");
}

export async function setSettings(settings: Settings): Promise<void> {
  await cmd("set_settings", { settings });
}

export interface HistoryPoint {
  queriedAt: number;
  utilization: number;
}

/** 查某 provider 某 tier 的历史趋势(升序,老→新)。 */
export async function getHistory(
  provider: string,
  tier: string,
  limit = 288,
): Promise<HistoryPoint[]> {
  return cmd<HistoryPoint[]>("get_history", { provider, tier, limit });
}

// ── 可选功能开关 ──
export async function setAlwaysOnTop(on: boolean): Promise<void> {
  await cmd("set_always_on_top", { on });
}
export async function toggleClickThrough(on: boolean): Promise<void> {
  await cmd("toggle_click_through", { on });
}
export async function setAutostart(on: boolean): Promise<void> {
  await cmd("set_autostart", { on });
}

/** 持久化某模式下的窗口尺寸 + 当前模式(用户调整后调用)。 */
export async function saveWindowSize(
  mode: "compact" | "normal" | "expanded",
  w: number,
  h: number,
): Promise<void> {
  await cmd("save_window_size", { mode, w, h });
}

// ── 桌宠 ──
/** 最近一次轮询的额度快照(桌宠冷启动用,不重查 API)。 */
export async function getCachedQuotas(): Promise<Record<string, SubscriptionQuota>> {
  return cmd<Record<string, SubscriptionQuota>>("get_cached_quotas");
}
/** 显示/隐藏桌宠窗口(设置页开关即时生效,不经设置持久化)。 */
export async function setPetVisible(on: boolean): Promise<void> {
  await cmd("set_pet_visible", { on });
}
/** 桌宠拖拽后持久化位置(物理像素)。 */
export async function savePetPosition(x: number, y: number): Promise<void> {
  await cmd("save_pet_position", { x, y });
}
