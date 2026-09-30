/**
 * 主题系统(PULSAR 移植):四套配色驱动全站。
 * 配色方案来自用户认可的 PULSAR 主题;暖阳(暖橙)与青柠汽水(薄荷绿)是用户最喜欢的两套。
 * 主题名持久化在 settings.theme(Rust 端已有该字段,serde default,无需改后端)。
 * 工作机制:themeVars() 把主题展开成 CSS 变量挂 :root,所有样式消费变量;
 * 语义状态色(ok/warn/danger)随主题定义,告警在四套主题下都可读。
 */

export interface ThemeDef {
  name: string;
  /** 浅色主题(决定 color-scheme、Aurora lightMode、开关配色) */
  light: boolean;
  /** Aurora 极光三色 */
  stops: [string, string, string];
  /** 页面底色 / 主文字 */
  bg: string;
  ink: string;
  /** 三级递淡文字 */
  muted: string;
  faint: string;
  ghost: string;
  /** 主强调 / 次强调 */
  accent: string;
  accent2: string;
  /** 卡片底 / 边框 / 区块浅染色 */
  card: string;
  border: string;
  wash: string;
  /** 语义状态色:额度健康 / 接近告警 / 已触顶 */
  ok: string;
  warn: string;
  danger: string;
  /** CTA 按钮(StarBorder 保存按钮)四色 */
  cta: { bg: string; border: string; star: string; text: string };
}

export const THEMES: ThemeDef[] = [
  {
    name: "暖阳",
    light: true,
    stops: ["#FF6B4A", "#FFB347", "#FFD166"],
    bg: "#FFF8F0",
    ink: "#3D2C1E",
    muted: "#8A7460",
    faint: "#B3A18F",
    ghost: "#CDBBA8",
    accent: "#FF6B4A",
    accent2: "#F59E0B",
    card: "rgba(255,255,255,0.66)",
    border: "rgba(61,44,30,0.14)",
    wash: "rgba(255,255,255,0.55)",
    ok: "#0DBF77",
    warn: "#F59E0B",
    danger: "#E5484D",
    cta: { bg: "#FF6B4A", border: "#FFB347", star: "#FFE9C7", text: "#FFFFFF" },
  },
  {
    name: "青柠汽水",
    light: true,
    stops: ["#00E5A8", "#38F8D4", "#7CE0FF"],
    bg: "#F1FBF5",
    ink: "#12372A",
    muted: "#5D8A77",
    faint: "#93B5A4",
    ghost: "#BDD4C6",
    accent: "#0DBF77",
    accent2: "#0EA5B7",
    card: "rgba(255,255,255,0.62)",
    border: "rgba(18,55,42,0.14)",
    wash: "rgba(255,255,255,0.5)",
    ok: "#0DBF77",
    // 冷调告警色:danger 用玫瑰红(色相 ~347°,不带橙底),warn 用金黄而非琥珀橙——
    // 暖红/琥珀是从暖阳复用的,在薄荷底上满屏告警时会整体泛橙(用户反馈 2026-09-29)
    warn: "#CA8A04",
    danger: "#E11D48",
    cta: { bg: "#0DBF77", border: "#38F8D4", star: "#DFFFF2", text: "#FFFFFF" },
  },
  {
    name: "蜜桃日落",
    light: false,
    stops: ["#FF5E3A", "#FF8A5C", "#FFC46B"],
    bg: "#1E1216",
    ink: "#FFE9D8",
    muted: "#C9A896",
    faint: "#9E7E6C",
    ghost: "#6E4F44",
    accent: "#FF7A4D",
    accent2: "#FFB86B",
    card: "rgba(255,255,255,0.045)",
    border: "rgba(255,233,216,0.12)",
    wash: "rgba(255,255,255,0.025)",
    ok: "#4ADE80",
    warn: "#FFB86B",
    danger: "#FF6B6B",
    cta: { bg: "#FF7A4D", border: "#FFB86B", star: "#FFE9D8", text: "#33160B" },
  },
  {
    name: "经典深夜",
    light: false,
    stops: ["#5227FF", "#B537F2", "#00E5FF"],
    bg: "#030014",
    ink: "#E2E8F0",
    muted: "#94A3B8",
    faint: "#64748B",
    ghost: "#334155",
    accent: "#A78BFA",
    accent2: "#22D3EE",
    card: "rgba(255,255,255,0.03)",
    border: "rgba(255,255,255,0.08)",
    wash: "rgba(255,255,255,0.02)",
    ok: "#34D399",
    warn: "#FBBF24",
    danger: "#F87171",
    cta: { bg: "#7C3AED", border: "#A78BFA", star: "#C4B5FD", text: "#FFFFFF" },
  },
];

export const DEFAULT_THEME = THEMES[0];

export function themeByName(name: string | null | undefined): ThemeDef {
  return THEMES.find((t) => t.name === name) ?? DEFAULT_THEME;
}

/** hex → rgba 字符串(派生软色用)。非 hex 输入原样返回。 */
export function rgba(hex: string, a: number): string {
  if (!hex.startsWith("#") || hex.length < 7) return hex;
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

/** 主题 → CSS 变量表(挂 :root;全站样式只消费变量,不写死色值)。 */
export function themeVars(t: ThemeDef): Record<string, string> {
  return {
    "--bg": t.bg,
    "--ink": t.ink,
    "--muted": t.muted,
    "--faint": t.faint,
    "--ghost": t.ghost,
    "--accent": t.accent,
    "--accent2": t.accent2,
    "--card": t.card,
    "--border": t.border,
    "--wash": t.wash,
    "--ok": t.ok,
    "--warn": t.warn,
    "--danger": t.danger,
    // 派生软色
    "--accent-soft": rgba(t.accent, 0.14),
    "--accent-softer": rgba(t.accent, 0.07),
    "--accent-border": rgba(t.accent, 0.4),
    "--ok-soft": rgba(t.ok, 0.12),
    "--ok-border": rgba(t.ok, 0.3),
    "--warn-soft": rgba(t.warn, 0.14),
    "--warn-border": rgba(t.warn, 0.32),
    "--danger-soft": rgba(t.danger, 0.1),
    "--danger-border": rgba(t.danger, 0.35),
    // 中性交互面(轨道/hover),跟随墨色而不是白/黑硬编码
    "--track": rgba(t.ink, 0.09),
    "--hover": rgba(t.ink, 0.07),
    "--sel": rgba(t.accent, 0.28),
    // CTA(StarBorder 保存按钮)四色,组件经 var() 消费
    "--cta-bg": t.cta.bg,
    "--cta-border": t.cta.border,
    "--cta-star": t.cta.star,
    "--cta-text": t.cta.text,
  };
}

/** 把主题变量应用到 :root(color-scheme 一并切换,让输入框/滚动条跟随明暗)。 */
export function applyTheme(t: ThemeDef): void {
  const root = document.documentElement;
  for (const [k, v] of Object.entries(themeVars(t))) {
    root.style.setProperty(k, v);
  }
  root.style.colorScheme = t.light ? "light" : "dark";
}
