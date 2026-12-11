/**
 * 全屏会话的行缓冲：替代终端 scrollback 保存已提交投影。
 *
 * 与 inline 的差异只有「提交到哪」：内容仍然是同一批渲染原语产出的字符串，
 * 只是从直接写终端改成追加到内存数组，再由整帧绘制器按窗口切片取用。
 *
 * 缓冲保存的是**渲染后的行**：已按当前终端宽度折行、已应用主题 ANSI，
 * 而不是 Markdown 或 transcript 源文本。两个直接后果：
 * 1. 行与宽度绑定，宽度变化后不可复用，必须整段重建（destructive 重绘的来源）；
 * 2. 不能拿源文本前缀与缓冲做增量比对。增量由 `render/live` 维护**源文本**游标，
 *    只把新增部分的渲染结果交到这里追加；两者口径不同，不要混用。
 */

export type LineBuffer = {
  lines: string[]; // 渲染后的物理行（含显式空格与 ANSI），按屏幕顺序；不含未提交尾部。
  limit: number; // 缓冲上限，超出后从头部丢弃最早的行。
};

export type BufferAppendResult = {
  added: number; // 本次实际追加的行数；回看态必须按它补偿窗口位置（不是净变化）。
  trimmed: number; // 因超限从头部丢弃的行数。
};

/**
 * 带索引的窗口切片。
 *
 * 选区用「缓冲绝对行」表达，屏幕行只是它在本帧的位置，
 * 因此窗口必须同时给出每行的缓冲下标，不能只给行内容。
 */
export type IndexedWindow = {
  lines: string[]; // 窗口行，按屏幕从上到下排列。
  firstIndex: number; // 首行在已提交缓冲中的绝对下标；窗口为空时等于缓冲行数。
  committedCount: number; // 窗口前多少行属于已提交缓冲；其后是流式尾部，不可选。
};

// 缓冲硬上限只约束可回看范围，不参与 destructive 投影预算。
const MAX_LINE_BUFFER_LINES = 20_000;
const MIN_LINE_BUFFER_LINES = 2_000;

/**
 * 由历史重绘预算推导缓冲上限：留一倍余量覆盖完整块超限，再收敛到硬边界。
 * 预算为「不限」(0) 时仍受硬上限约束，避免长会话无界占用内存。
 */
export function resolveLineBufferLimit(historyRenderLineLimit: number): number {
  if (!Number.isFinite(historyRenderLineLimit) || historyRenderLineLimit <= 0) {
    return MAX_LINE_BUFFER_LINES;
  }

  return Math.min(MAX_LINE_BUFFER_LINES, Math.max(MIN_LINE_BUFFER_LINES, Math.floor(historyRenderLineLimit) * 2));
}

/** 创建空缓冲；上限缺失时按硬上限处理。 */
export function createLineBuffer(limit = MAX_LINE_BUFFER_LINES): LineBuffer {
  return {lines: [], limit: Math.max(1, Math.floor(limit))};
}

/**
 * 把待提交内容按物理行追加到缓冲。
 *
 * content 是渲染产物（`render/live` 或 transcript 投影的输出），不是源文本。
 * 末尾换行只表示「后续内容从新行开始」，因此不计入缓冲。
 */
export function appendContent(buffer: LineBuffer, content: string): BufferAppendResult {
  if (content === '') {
    return {added: 0, trimmed: 0};
  }

  const lines = content.split('\n');
  if (lines[lines.length - 1] === '') {
    lines.pop();
  }

  return appendLines(buffer, lines);
}

/**
 * 按给定行数组整体重建缓冲。
 * 换宽度后这是唯一合法的写入方式（行与宽度绑定），用于 destructive 重绘与 owner 切换。
 */
export function replaceBuffer(buffer: LineBuffer, lines: string[]): void {
  buffer.lines = lines.slice();
  trimBuffer(buffer);
}

/** 直接追加已拆分的**渲染行**；投影侧已持有行数组时避免再拼回字符串。 */
export function appendLines(buffer: LineBuffer, lines: string[]): BufferAppendResult {
  if (lines.length === 0) {
    return {added: 0, trimmed: 0};
  }

  // 单批可能远大于容量：只拼接按上限能保留的尾部，避免一次性展开超大数组
  // （`push(...lines)` 在数十万行输入上会直接抛 RangeError）。
  const retained = lines.length > buffer.limit ? lines.slice(lines.length - buffer.limit) : lines;
  buffer.lines.push(...retained);

  // added 是历史增量（决定回看补偿），trimmed 含单批内丢弃与游标裁剪。
  return {added: lines.length, trimmed: lines.length - retained.length + trimBuffer(buffer)};
}

/** 应用新的缓冲上限并立即裁剪；预算变化不需要重建整段投影。 */
export function setBufferLimit(buffer: LineBuffer, limit: number): void {
  const normalized = Math.max(1, Math.floor(limit));
  if (normalized === buffer.limit) {
    return;
  }

  buffer.limit = normalized;
  trimBuffer(buffer);
}

/** 返回缓冲行数；视口与滚轮边界都用同一口径。 */
export function getBufferLineCount(buffer: LineBuffer): number {
  return buffer.lines.length;
}

/**
 * 取窗口切片：`offset` 为距底部行数，0 表示跟随尾部。
 * 内容不足一屏时从首行开始，由调用方在窗口尾部补空行。
 *
 * 行内容与缓冲下标必须来自同一次计算：屏幕行到缓冲行的映射只能用这份索引，
 * 分别取一次会让滚动中的窗口与选区错位。
 */
export function getBufferWindowWithIndex(buffer: LineBuffer, height: number, offset = 0): IndexedWindow {
  const normalizedHeight = Math.max(0, Math.floor(height));
  if (normalizedHeight === 0) {
    return {lines: [], firstIndex: buffer.lines.length, committedCount: 0};
  }

  // 偏移可能来自更早的窗口高度；这里再钳制一次，避免超出内容时返回空窗口。
  const maxOffset = Math.max(0, buffer.lines.length - normalizedHeight);
  const end = Math.max(0, buffer.lines.length - Math.min(Math.max(0, Math.floor(offset)), maxOffset));
  const start = Math.max(0, end - normalizedHeight);
  const lines = buffer.lines.slice(start, end);

  return {lines, firstIndex: start, committedCount: lines.length};
}

/**
 * 取「已提交 + 未提交尾部」的最后若干行；跟随态用它把 pending 当作会话流的一部分。
 * 只切片需要的部分，不复制整个缓冲，并标出哪些行属于已提交缓冲（只有它们可选）。
 */
export function takeConversationTailWithIndex(committed: string[], pending: string[], height: number): IndexedWindow {
  const normalizedHeight = Math.max(0, Math.floor(height));
  if (normalizedHeight === 0) {
    return {lines: [], firstIndex: committed.length, committedCount: 0};
  }

  const pendingTail = pending.length >= normalizedHeight ? pending.slice(pending.length - normalizedHeight) : pending;
  const remaining = normalizedHeight - pendingTail.length;
  const committedTail = remaining === 0 ? [] : committed.slice(Math.max(0, committed.length - remaining));

  return {
    lines: [...committedTail, ...pendingTail],
    firstIndex: committed.length - committedTail.length,
    committedCount: committedTail.length
  };
}

function trimBuffer(buffer: LineBuffer): number {
  const overflow = buffer.lines.length - buffer.limit;
  if (overflow > 0) {
    buffer.lines.splice(0, overflow);
  }

  return Math.max(0, overflow);
}
