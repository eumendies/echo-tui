import * as ansi from '../terminal/ansi';
import {splitGraphemes} from '../input/graphemes';
import {
  EMOJI_BASE_RANGES,
  EMOJI_PRESENTATION_RANGES,
  WIDE_RANGES,
  ZERO_WIDTH_RANGES,
  isInRanges
} from './width-data';

import type { ComposerState } from '../types/composer';
import type { ComposerLayout } from '../types/render';

const TAB_STOP_WIDTH = 8;

// 变体选择符与组合记号：参与 grapheme 级宽度决策的特殊码点。
const VS15 = 0xfe0e;
const VS16 = 0xfe0f;
const ZWJ = 0x200d;
const KEYCAP = 0x20e3;

/**
 * 计算单个 grapheme cluster 的终端显示宽度。
 *
 * 决策顺序（依据 design.md D2）：
 * 1. 含 VS15：强制文本呈现，按码点求和；
 * 2. 含 VS16 且含 Emoji base：按 2 列（emoji 呈现）；
 * 3. 含 ZWJ 且含 Emoji base：按 2 列（单字形序列）；
 * 4. 含 keycap 组合圈：按 2 列（keycap 序列）；
 * 5. 含 Emoji_Presentation 码点：按 2 列（旗帜的双 regional indicator 也在该区间内）；
 * 6. 其余按码点求和：零宽 0 / 宽字符 2 / 其余 1（East Asian Ambiguous 一律按 1 列，
 *    避免框线等布局字符在宽度计算与终端实际渲染之间错位）。
 */
export function charWidth(char: string): number {
  if (char === '\n' || char === '\r') {
    return 0;
  }

  // ASCII 单码点没有零宽或宽字符变体，直接按 1 列返回，跳过区间查找。
  if (char.length === 1 && char.charCodeAt(0) < 0x80) {
    return 1;
  }

  // 单次遍历收集哨兵标志与 emoji 属性，避免对多码点 cluster 反复扫描数组。
  const codePoints = Array.from(char, (value) => value.codePointAt(0) ?? 0);
  let hasVS15 = false;
  let hasVS16 = false;
  let hasZWJ = false;
  let hasKeycap = false;
  let hasEmojiBase = false;
  let hasEmojiPresentation = false;

  for (const codePoint of codePoints) {
    hasVS15 ||= codePoint === VS15;
    hasVS16 ||= codePoint === VS16;
    hasZWJ ||= codePoint === ZWJ;
    hasKeycap ||= codePoint === KEYCAP;
    hasEmojiBase ||= isInRanges(codePoint, EMOJI_BASE_RANGES);
    hasEmojiPresentation ||= isInRanges(codePoint, EMOJI_PRESENTATION_RANGES);
  }

  if (hasVS15) {
    // VS15 强制文本呈现：忽略 emoji 规则，仅按码点求和。
    return sumCodePointWidths(codePoints);
  }

  if (hasVS16 && hasEmojiBase) {
    return 2;
  }

  if (hasZWJ && hasEmojiBase) {
    // ZWJ 序列整体渲染为单个字形，常见终端按 2 列显示。
    return 2;
  }

  if (hasKeycap) {
    // keycap 序列（如 1️⃣）整体渲染为单个 2 列字形。
    return 2;
  }

  if (hasEmojiPresentation) {
    return 2;
  }

  return sumCodePointWidths(codePoints);
}

/**
 * 计算制表符从当前列移动到下一个固定制表位所需的宽度。
 *
 */
export function tabWidthAt(column: number): number {
  const normalizedColumn = Number.isFinite(column) ? Math.max(0, Math.floor(column)) : 0;
  return TAB_STOP_WIDTH - (normalizedColumn % TAB_STOP_WIDTH);
}

/**
 * 一个字素的可输出文本与显示宽度。
 *
 * `TAB` 没有固定宽度：它按当前列展开到下一个制表位。渲染行必须自己展开成空格，
 * 否则终端只在输出时展开，实际屏幕列数会大于 `displayWidth()` 的口径，
 * 按列拼接的浮层与截断都会错位。
 */
export type TabCell = {
  text: string; // 可直接写进渲染行的文本；TAB 已展开成空格。
  width: number; // 该字素占用的显示列。
};

/** 按当前列把字素转成可直接输出的文本与宽度；非 TAB 原样返回。 */
export function tabCell(char: string, column: number): TabCell {
  if (char !== '\t') {
    return {text: char, width: charWidth(char)};
  }

  const width = tabWidthAt(column);
  return {text: ' '.repeat(width), width};
}

/**
 * 判断文本是否只含可打印 ASCII。
 *
 * 这类文本没有宽字符、零宽字符、制表位与 ANSI 序列语义，每个字符恰占一列，
 * 宽度等于长度，换行也等于按预算切片。控制字符一律排除：CR/LF 有列归零语义，
 * ESC 会开启 ANSI 序列，制表符要按当前列展开。
 */
export function isPlainAsciiLine(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);

    if (code < 0x20 || code > 0x7e) {
      return false;
    }
  }

  return true;
}

/**
 * 计算字符串在终端中的实际显示宽度，会先移除 ANSI 控制序列。
 *
 */
export function displayWidth(text: string): number {
  // 可打印 ASCII 行每字符一列，等于逐 cluster 求和的结果，跳过切分与逐字符判定。
  if (isPlainAsciiLine(text)) {
    return text.length;
  }

  let width = 0;
  let column = 0;

  for (const char of splitGraphemes(stripAnsi(text))) {
    if (char === '\n' || char === '\r') {
      column = 0;
      continue;
    }

    const widthOfChar = char === '\t' ? tabWidthAt(column) : charWidth(char);
    width += widthOfChar;
    column += widthOfChar;
  }

  return width;
}

/**
 * 返回安全渲染宽度，保守少用最后一列，避免触发终端自动换行。
 *
 */
export function safeRenderWidth(width: number): number {
  // 终端最后一列容易触发自动换行，所有整行渲染都保守少用一列。
  const value = Number.isFinite(width) && width > 0 ? width : 80;
  return Math.max(1, value - 1);
}

/**
 * 去掉字符串中的 ANSI 控制序列，避免颜色或光标控制干扰宽度计算。
 *
 */
export function stripAnsi(text: string): string {
  return ansi.stripAnsiSequences(text);
}

/**
 * 把多行文本折叠为物理单行摘要。
 * compact footer 行与状态行 detail 的行数契约是"一条逻辑行 = 一个物理行";
 * displayWidth 对 LF 记零宽,宽度钳制不会在换行处断行,内嵌换行会让 footer 帧的
 * 光标几何(擦除行数、cursorUp/Down、逐行 diff)整体错位,旧帧残留进滚动区。
 */
export function collapseToSingleLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

// grapheme 切分是 input 编辑层与 render 宽度层共用口径，从 input/graphemes 再导出保持既有调用点不变。
export {splitGraphemes};

/**
 * 按码点求和 cluster 宽度：零宽 0 / 宽字符 2 / 其余 1（Ambiguous 一律按 1）。
 *
 */
function sumCodePointWidths(codePoints: number[]): number {
  let width = 0;

  for (const codePoint of codePoints) {
    if (isInRanges(codePoint, ZERO_WIDTH_RANGES)) {
      continue;
    }

    if (isInRanges(codePoint, WIDE_RANGES)) {
      width += 2;
      continue;
    }

    width += 1;
  }

  return width;
}

/**
 * 使用给定前缀对文本做自动换行，主要服务于 pending preview 一类前缀消息。
 *
 */
export function wrapText(text: string, width: number, prefix = ''): string[] {
  return wrapTextToWidth(text, safeRenderWidth(width), prefix);
}

/**
 * 按词折行：在空白处分词，尽量不把英文单词或路径拦腰截断。
 *
 * 前缀语义与 `wrapTextToWidth` 一致（每行都带 `prefix`，且计入可用宽度）；
 * 单个词比整行还宽时退回逐 grapheme 折行，保证长路径、长标识也不会越界。
 */
export function wrapWordsToWidth(text: string, usableWidth: number, prefix = ''): string[] {
  const safeWidth = Math.max(1, Math.floor(usableWidth));
  const prefixWidth = displayWidth(prefix);
  const lines: string[] = [];

  for (const sourceLine of text.split('\n')) {
    let line = prefix;
    let column = prefixWidth;

    for (const token of sourceLine.split(/(\s+)/u)) {
      if (token === '') continue;
      const isSpace = /^\s+$/u.test(token);
      const segment = isSpace ? ' ' : token;
      const segmentWidth = displayWidth(segment);

      if (column + segmentWidth > safeWidth && column > prefixWidth) {
        lines.push(line);
        line = prefix;
        column = prefixWidth;
        // 折行处的空白直接丢弃，避免续行以空格开头。
        if (isSpace) continue;
      }

      if (column + segmentWidth <= safeWidth) {
        line += segment;
        column += segmentWidth;
        continue;
      }

      for (const char of splitGraphemes(segment)) {
        let widthOfChar = char === '\t' ? tabWidthAt(column) : charWidth(char);
        if (column + widthOfChar > safeWidth && column > prefixWidth) {
          lines.push(line);
          line = prefix;
          column = prefixWidth;
          widthOfChar = char === '\t' ? tabWidthAt(column) : charWidth(char);
        }

        line += char === '\t' ? ' '.repeat(widthOfChar) : char;
        column += widthOfChar;
      }
    }

    lines.push(line);
  }

  return lines.length > 0 ? lines : [prefix];
}

/**
 * 按精确可用宽度折行，不做终端安全列扣减；供已经自行预留边界的框内文本使用。
 */
export function wrapTextToWidth(text: string, usableWidth: number, prefix = ''): string[] {
  const safeWidth = Math.max(1, Math.floor(usableWidth));
  const lines: string[] = [];
  const prefixWidth = displayWidth(prefix);

  for (const sourceLine of text.split('\n')) {
    let line = prefix;
    let column = prefixWidth;

    for (const char of splitGraphemes(sourceLine)) {
      let widthOfChar = char === '\t' ? tabWidthAt(column) : charWidth(char);
      if (column + widthOfChar > safeWidth && column > prefixWidth) {
        lines.push(line);
        line = prefix;
        column = prefixWidth;
        widthOfChar = char === '\t' ? tabWidthAt(column) : charWidth(char);
      }

      line += char === '\t' ? ' '.repeat(widthOfChar) : char;
      column += widthOfChar;
    }

    lines.push(line);
  }

  return lines.length > 0 ? lines : [prefix];
}

/**
 * 把 composer 的字符数组投影成可见行，并同时计算光标应回到的行列。
 * 高亮只投影已确认引用的 grapheme 范围，不解析路径或读取文件；ANSI 不参与终端列宽计算。
 */
export function renderComposer(composer: ComposerState, width: number, prompt = '> ', options: {highlightFileMentions?: boolean; startColumn?: number} = {}): ComposerLayout {
  // 同时生成 composer 可见行和光标坐标，footer 重绘后需要用它恢复光标。
  const startColumn = Number.isFinite(options.startColumn) ? Math.max(0, Math.floor(options.startColumn as number)) : 0;
  const continuation = ' '.repeat(Math.max(1, displayWidth(prompt)));
  const safeWidth = safeRenderWidth(width);
  const lines: string[] = [prompt];
  const mentionRanges = options.highlightFileMentions ? composer.fileMentions : [];
  let row = 0;
  let column = startColumn + displayWidth(prompt);
  let cursorRow = 0;
  let cursorColumn = column - startColumn;

  /**
   * 在遍历到目标 cursor index 的瞬间记录当前的可见行列位置。
   *
   */
  function rememberCursor(index: number): void {
    // 在渲染到 cursor index 的瞬间记录当前位置。
    if (index === composer.cursor) {
      cursorRow = row;
      cursorColumn = column - startColumn;
    }
  }

  for (let index = 0; index <= composer.chars.length; index += 1) {
    rememberCursor(index);

    if (index === composer.chars.length) {
      break;
    }

    const char = composer.chars[index];

    if (char === '\n') {
      // 逻辑换行会开启新的 composer 行，并使用缩进保持视觉对齐。
      row += 1;
      lines[row] = continuation;
      column = startColumn + displayWidth(continuation);
      continue;
    }

    let widthOfChar = char === '\t' ? tabWidthAt(column) : charWidth(char);
    const currentPrefixWidth = startColumn + (row === 0 ? displayWidth(prompt) : displayWidth(continuation));

    if (column + widthOfChar > startColumn + safeWidth && column > currentPrefixWidth) {
      // 自动换行只影响显示，不改变 composer 的字符数组。
      row += 1;
      lines[row] = continuation;
      column = startColumn + displayWidth(continuation);
      widthOfChar = char === '\t' ? tabWidthAt(column) : charWidth(char);
    }

    const renderedChar = char === '\t' ? ' '.repeat(widthOfChar) : char;
    lines[row] += isMentionChar(index, mentionRanges) ? ansi.cyan(renderedChar) : renderedChar;
    column += widthOfChar;
  }

  return {
    lines,
    cursorRow,
    cursorColumn
  };
}

function isMentionChar(index: number, ranges: Array<{start: number; end: number}>): boolean {
  return ranges.some((range) => index >= range.start && index < range.end);
}
