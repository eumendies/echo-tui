/**
 * 全屏会话窗口的视口状态：只保存「距底部偏移」，
 * 窗口位置由缓冲行数、窗口高度与偏移共同推导，不缓存绝对行号。
 */

export type TranscriptViewport = {
  offset: number; // 距底部行数；0 表示跟随尾部，新内容自动推进窗口。
};

// 一个滚轮步长移动的行数：3 行在常见终端下既不迟钝也不跳过整屏内容。
export const VIEWPORT_SCROLL_STEP = 3;

export function createTranscriptViewport(): TranscriptViewport {
  return {offset: 0};
}

/** 投影重建（resize、owner 切换、主题变化）后必须回到跟随尾部。 */
export function resetViewport(viewport: TranscriptViewport): void {
  viewport.offset = 0;
}

/** 在当前缓冲与窗口高度下钳制偏移；内容不足一屏时只允许 0。 */
export function clampViewport(viewport: TranscriptViewport, lineCount: number, windowRows: number): void {
  const maxOffset = Math.max(0, lineCount - Math.max(1, Math.floor(windowRows)));
  viewport.offset = Math.min(Math.max(0, Math.floor(viewport.offset)), maxOffset);
}

/**
 * 按方向移动视口并返回是否真的改变；到达边界时不产生重绘。
 */
export function scrollViewport(
  viewport: TranscriptViewport,
  direction: 'up' | 'down',
  lineCount: number,
  windowRows: number,
  step = VIEWPORT_SCROLL_STEP
): boolean {
  const previous = viewport.offset;
  // up（向更早内容）增大偏移；down 减小偏移直到恢复跟随。
  viewport.offset += direction === 'up' ? step : -step;
  clampViewport(viewport, lineCount, windowRows);
  return viewport.offset !== previous;
}

/** 当前窗口是否处于跟随尾部状态。 */
export function isFollowing(viewport: TranscriptViewport): boolean {
  return viewport.offset === 0;
}

/**
 * 缓冲追加后维持回看位置。
 *
 * 偏移是「距底部行数」，因此必须按**实际追加行数**补偿：缓冲满时新增与头部丢弃相抵，
 * 净变化为 0，但窗口内容已经整体前移，只补偿净变化会让用户看到的历史突然变新。
 */
export function applyAppendDelta(viewport: TranscriptViewport, added: number, lineCount: number, windowRows: number): void {
  if (viewport.offset === 0 || added === 0) {
    return;
  }

  viewport.offset += added;
  clampViewport(viewport, lineCount, windowRows);
}
