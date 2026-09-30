/**
 * Reveal:面板/卡片进场动画。
 * 原计划 vendor react-bits 的 AnimatedContent,但它依赖 gsap + ScrollTrigger——
 * 在一个无滚动的小窗里纯属浪费,这里用 motion 写了同视觉的轻量平替。
 */
import { motion } from "motion/react";
import type { ReactNode } from "react";
import { useReducedMotion } from "../../lib/reducedMotion";

export default function Reveal({
  children,
  className,
  delay = 0,
  distance = 14,
}: {
  children: ReactNode;
  className?: string;
  delay?: number;
  distance?: number;
}) {
  const reduced = useReducedMotion();
  // 减少动效:内容直接出现,不做位移/缩放/淡入进场
  if (reduced) return <div className={className}>{children}</div>;
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y: distance, scale: 0.985 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.45, delay, ease: [0.22, 1, 0.36, 1] }}
    >
      {children}
    </motion.div>
  );
}
