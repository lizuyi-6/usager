/**
 * StarBorder (react-bits,PULSAR vendored → TSX)。
 * MyTome 适配:小窗尺度——圆角 10px、内层 13px/紧凑内边距(原版 20px/16px 是网站 CTA 尺度)。
 * 颜色经 props 接主题 cta 四色;动画 keyframes 定义在 App.css 的 @theme 里。
 */
import type { ButtonHTMLAttributes, ReactNode } from "react";

interface StarBorderProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  children: ReactNode;
  color?: string;
  speed?: string;
  thickness?: number;
  backgroundColor?: string;
  textColor?: string;
  borderColor?: string;
}

export default function StarBorder({
  className = "",
  color = "#FFE9C7",
  speed = "6s",
  thickness = 1,
  backgroundColor = "#FF6B4A",
  textColor = "#FFFFFF",
  borderColor = "#FFB347",
  children,
  ...rest
}: StarBorderProps) {
  const { style, ...restProps } = rest as ButtonHTMLAttributes<HTMLButtonElement> & {
    style?: React.CSSProperties;
  };
  return (
    <button
      className={`relative inline-block overflow-hidden rounded-[10px] ${className}`}
      style={{
        padding: `${thickness}px 0`,
        ...style,
      }}
      {...restProps}
    >
      <div
        className="absolute w-[300%] h-[50%] opacity-70 bottom-[-11px] right-[-250%] rounded-full animate-star-movement-bottom z-0"
        style={{
          background: `radial-gradient(circle, ${color}, transparent 10%)`,
          animationDuration: speed,
        }}
      />
      <div
        className="absolute w-[300%] h-[50%] opacity-70 top-[-10px] left-[-250%] rounded-full animate-star-movement-top z-0"
        style={{
          background: `radial-gradient(circle, ${color}, transparent 10%)`,
          animationDuration: speed,
        }}
      />
      <div
        className="relative z-1 border text-center text-[13px] py-[8px] px-[18px] rounded-[10px] font-semibold tracking-[-0.01em]"
        style={{ background: backgroundColor, color: textColor, borderColor }}
      >
        {children}
      </div>
    </button>
  );
}
