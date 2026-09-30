/** Aurora 的 props 类型(独立文件避免 shader 字符串拖累可读性)。 */
export interface AuroraProps {
  /** 极光三色(主题 stops) */
  colorStops?: string[];
  amplitude?: number;
  blend?: number;
  /** 浅色主题置 true(渲染为白底彩晕,而非黑底极光) */
  lightMode?: boolean;
  speed?: number;
  time?: number;
}
