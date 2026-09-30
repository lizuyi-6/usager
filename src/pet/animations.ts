/**
 * 七海凛精灵图集元数据。
 * 来源:X:\mdel\assets\nanami-rin\hatch-pet-run\final\spritesheet-extended.webp
 * (v2 扩展版,validation-extended.json 校验通过:0 绿幕污染)。
 * 帧数为该验证文件的逐格 used 标记,是权威值。
 */

export const CELL_W = 192;
export const CELL_H = 208;
export const SHEET_COLS = 8;
export const SHEET_ROWS = 11;

export interface AnimDef {
  /** 图集行号(0 起) */
  row: number;
  frames: number;
  fps: number;
  loop: boolean;
  /**
   * 循环动画每播完一轮后的停顿(ms),停顿时保持第 0 帧(静息姿势)。
   * 不填=匀速无缝循环。idle/waiting 这类"呼吸+手势"循环若匀速播放会变成
   * 永不停歇的小动作,加停顿才有"静息 + 偶尔动一下"的节奏。
   */
  loopGapMs?: number;
}

/**
 * 行 0-8 为状态动画;行 9-10 为 16 方向视线表(见 lookCell)。
 * 各行动画的设计意图(pet_request.json):
 *   idle=呼吸眨眼循环 / running-left|right=拖拽移动循环 / waving=打招呼 /
 *   jumping=小跳 / failed=受阻委屈 / waiting=等待输入 / running=工作中 / review=完成检视
 */
export const ANIMS = {
  idle: { row: 0, frames: 7, fps: 6, loop: true, loopGapMs: 2200 },
  runRight: { row: 1, frames: 8, fps: 10, loop: true, loopGapMs: 0 },
  runLeft: { row: 2, frames: 8, fps: 10, loop: true, loopGapMs: 0 },
  wave: { row: 3, frames: 4, fps: 8, loop: false, loopGapMs: 0 },
  jump: { row: 4, frames: 5, fps: 10, loop: false, loopGapMs: 0 },
  failed: { row: 5, frames: 8, fps: 8, loop: false, loopGapMs: 0 },
  waiting: { row: 6, frames: 6, fps: 6, loop: true, loopGapMs: 1200 },
  work: { row: 7, frames: 6, fps: 10, loop: true, loopGapMs: 0 },
  review: { row: 8, frames: 6, fps: 8, loop: false, loopGapMs: 0 },
} as const satisfies Record<string, AnimDef>;

export type AnimName = keyof typeof ANIMS;

/** 气泡区高度(逻辑像素)——必须与后端 src-tauri/src/pet.rs 的 BUBBLE_ZONE_H 一致。 */
export const BUBBLE_ZONE_H = 88;

/**
 * 16 方向视线表:0°=正上,顺时针(90°=右,180°=下,270°=左)。
 * 行 9 为 0°-157.5°,行 10 为 180°-337.5°,每列步进 22.5°。
 */
export function lookCell(deg: number): { row: number; col: number } {
  const d = (((Math.round(deg / 22.5) * 22.5) % 360) + 360) % 360;
  return { row: d < 180 ? 9 : 10, col: Math.round(d / 22.5) % 8 };
}
