/**
 * 跟随系统"减弱动态效果"(Apple HIG: Respect Reduce Motion)。
 * useReducedMotion() 供 JS 门控(Aurora 不挂载 / Counter 静态 / Reveal 直出 /
 * 闪光文字冻结),同时把状态写进 <html data-reduce-motion>,
 * CSS 侧用属性选择器统一关装饰动画——两路同一来源,不会 JS 停了 CSS 还在动。
 * 属性挂 html 而非走 @media:测试可手动强制,且不依赖某个组件恰好挂载。
 */
import { useEffect, useState } from "react";

const QUERY = "(prefers-reduced-motion: reduce)";

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(
    () => window.matchMedia?.(QUERY).matches ?? false,
  );

  useEffect(() => {
    const mq = window.matchMedia(QUERY);
    const onChange = (e: MediaQueryListEvent) => {
      setReduced(e.matches);
      document.documentElement.toggleAttribute("data-reduce-motion", e.matches);
    };
    // 挂载即同步一次:首个实例负责把属性落到 html(此后 change 事件接管)
    setReduced(mq.matches);
    document.documentElement.toggleAttribute("data-reduce-motion", mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  return reduced;
}
