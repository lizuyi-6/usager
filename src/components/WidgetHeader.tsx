/**
 * 统一页头:标题 + 右侧图标按钮组。
 * 悬浮窗(紧凑/普通)/ 设置 / 表盘 / 用量统计共用。
 * 品牌字用 CSS 渐变流动(变量取色,主题切换即时跟随,不跑 rAF)。
 * 整条 header 是拖拽区;按钮拦截 mousedown 防止点按钮变成拖窗口。
 */
import type { ReactNode } from "react";
import { startDrag } from "../lib/window";

export interface HeaderButton {
  /** 按钮文字/符号,如 "↻" "⚙" */
  icon: string;
  title: string;
  onClick: () => void;
  disabled?: boolean;
}

export function WidgetHeader({
  title,
  buttons,
  middle,
}: {
  title: string;
  buttons: HeaderButton[];
  /** 标题与按钮之间的内容(如"已同步 xx:xx"时间戳)。 */
  middle?: ReactNode;
}) {
  return (
    <header
      className="widget-header"
      data-tauri-drag-region
      onMouseDown={() => startDrag()}
    >
      <span className="brand">
        <span className="brand-gradient">{title}</span>
      </span>
      {middle}
      {buttons.map((b) => (
        <button
          key={b.title}
          className="refresh"
          aria-label={b.title}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={b.onClick}
          disabled={b.disabled}
          title={b.title}
        >
          {b.icon}
        </button>
      ))}
    </header>
  );
}
