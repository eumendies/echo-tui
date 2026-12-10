/**
 * 标签悬停预览：无边框卡片，展示被悬停标签最后投影出来的会话尾部。
 *
 * 排版宽度就是卡片内宽（`resolveTabPreviewGeometry()` 是唯一来源），因此正文在卡片里
 * 自然折行，而不是按终端宽度排好再逐行拦腰截断。这里只做摆放：宽字符整字保留，
 * 快照自带的前景与背景原样保留，只在每次复位后补回卡片底色。
 * 行数与列宽都由帧层给出的预算收敛：先丢上下留白，再从最旧的行丢。
 *
 * 正文投影（`renderTabPreviewText()`）也在这里：卡片宽度、正文预算与摆放读的是同一份几何，
 * 外壳只负责「什么时候重排」，不参与排版。
 */
import * as ansi from '../../terminal/ansi';
import { colorBackground, resolveFooterTheme, tokenText } from '../../render/colors';
import { safeRenderWidth, stripAnsi } from '../../render/layout';
import { renderBudgetedTranscriptLines } from '../../render/transcript-renderer';
import { truncateStyledLine } from './line-slice';

import type { AppRenderPreferences } from '../../config/app-settings-config';
import type { TuiTheme } from '../../config/theme-config';
import type { ThemeColor } from '../../render/colors';
import type { FullscreenRenderState } from '../../types/render';
import type { TranscriptRecord } from '../../types/transcript';
import type { FullscreenOverlay } from '../frame-layout';

/** 卡片相对终端的固定留白：宽减 6 列（左侧对齐锚点，余量落在另一侧）。 */
const SIDE_MARGIN_COLUMNS = 6;
/** 卡片相对终端的固定留白：高减 8 行（标签栏 1 行 + 典型 footer 5 行 + 2 行余量）。 */
const VERTICAL_MARGIN_ROWS = 8;
/** 低于这个宽度连一句短消息都放不下，宁可不画也不画半张卡片。 */
const MIN_PREVIEW_COLUMNS = 24;
/** 左右内边距（显示列）；快照自带底色，留白让文字不贴卡片边缘。 */
const PREVIEW_GUTTER = '  ';
const ELLIPSIS = '…';

/** 卡片几何：宽度只由终端列数推导，排版与摆放共用这一份，避免两处各算一遍。 */
export type TabPreviewGeometry = {
  safe: number; // 安全渲染宽度；卡片的最大水平预算。
  width: number; // 卡片总宽（含左右内边距）。
  inner: number; // 卡片内宽，也就是目标标签的排版宽度。
};

/**
 * 由终端列数推导卡片几何；窄到放不下最小卡片时返回 null（不画预览）。
 *
 * 宽度随终端线性增长，只保留固定留白——预览是「把那个标签放大看一眼」，
 * 没有理由在宽终端上仍然停在一个固定列数。
 */
export function resolveTabPreviewGeometry(columns: number): TabPreviewGeometry | null {
  const safe = safeRenderWidth(columns);
  const width = Math.min(safe, Math.max(0, Math.floor(columns) - SIDE_MARGIN_COLUMNS));

  if (width < MIN_PREVIEW_COLUMNS) {
    return null;
  }

  return {safe, width, inner: width - 2 * PREVIEW_GUTTER.length};
}

/** 卡片可用的正文行数：终端行数减去固定留白；实际显示还会被会话窗口行数夹住。 */
export function resolveTabPreviewRows(rows: number): number {
  return Math.max(1, Math.floor(rows) - VERTICAL_MARGIN_ROWS);
}

/**
 * 预览正文：按卡片内宽从尾部排版，只保留最新若干行。
 *
 * 与主会话共用同一套 block 投影；预览没有 footer、也没有增量族状态，因此不做并行子运行
 * 与 pending 内部调用的即时过滤——那些记录在这里按普通工具块显示。
 */
export function renderTabPreviewText(
  records: TranscriptRecord[],
  columns: number,
  rows: number,
  theme: TuiTheme,
  preferences: AppRenderPreferences
): string[] {
  const geometry = resolveTabPreviewGeometry(columns);

  if (geometry === null) {
    return [];
  }

  const budget = resolveTabPreviewRows(rows);
  const {lines} = renderBudgetedTranscriptLines(records, geometry.inner, theme, {
    ...preferences,
    historyRenderLineLimit: budget
  });

  return lines.slice(-budget);
}

/**
 * 渲染悬停预览卡片；宽度、行数或锚点不成立时返回 undefined，由帧层保持「无浮层」。
 *
 * `anchorColumn` 是被悬停槽位的起始列：卡片左边缘对齐它，越过安全宽度时整体左移，
 * 因此卡片永远落在终端安全渲染宽度之内。
 */
export function renderTabPreview(options: {
  state: Pick<FullscreenRenderState, 'theme' | 'width'>; // 只读主题与终端列数。
  lines: string[]; // 目标标签的会话尾部行，已带样式。
  windowRows: number; // 会话窗口行数；卡片不越出它。
  anchorColumn: number; // 目标槽位起始列（1-based）；0 表示本帧没有可锚定的槽位。
}): FullscreenOverlay | undefined {
  const geometry = resolveTabPreviewGeometry(options.state.width || 80);
  // 正文行数由会话窗口决定：卡片只覆盖窗口，不越过 footer。
  const budget = Math.max(0, Math.floor(options.windowRows));

  if (geometry === null || options.anchorColumn <= 0 || budget < 1) {
    return undefined;
  }

  const {safe, width, inner} = geometry;
  const theme = resolveFooterTheme(options.state.theme);
  const background = theme.colors.codeBackground;
  // 极矮窗口先保正文；有空间时上下各留一行，读起来像一张卡片而不是贴边文本。
  const padded = budget >= 3;
  const bodyBudget = budget - (padded ? 2 : 0);
  const body = trimBlankEdges(options.lines);
  // 没有可预览的内容就整块不画：空标签、只有不可见记录、或正文全是被裁掉的填充。
  if (body.length === 0) {
    return undefined;
  }

  // 正文预算只剩一行时让内容优先：最新的那一行比省略标记更有信息量。
  const clipped = body.length > bodyBudget && bodyBudget > 1;
  // 保留最新内容：被裁掉的是更早的行，因此按预算从尾部取；预算超过正文时整段保留。
  const visible = body.slice(-(bodyBudget - Number(clipped)));
  const lines = visible.map((line) => paintRow(line, inner, background));

  if (clipped) {
    lines.unshift(paintRow(tokenText(theme, 'muted', ELLIPSIS), inner, background));
  }

  if (padded) {
    const blank = colorBackground(background, ' '.repeat(width));
    lines.unshift(blank);
    lines.push(blank);
  }

  return {
    // 贴着标签栏下方首行展开：预览属于「标签」，位置比任何标题都直接。
    topRow: 0,
    columnStart: Math.max(1, Math.min(options.anchorColumn, safe - width + 1)),
    lines,
    // 不接管焦点：光标、会话拖选与视口滚轮在预览打开时照常工作。
    takesFocus: false,
    // 压暗会话前景，表达「屏幕主体不是当前标签」；标签栏与 footer 不受影响。
    dimsTranscript: true
  };
}

/**
 * 单行摆放：补齐到卡片内宽，左右补内边距。
 *
 * 正文按内宽排版，正常情况下不会越界；这里的截断只保证「帧永不越过安全宽度」，
 * 越界的宽字符整字丢弃。每次样式复位后重新铺卡片底色，尾部留白才不会露出终端默认底色。
 */
function paintRow(line: string, inner: number, background: ThemeColor): string {
  const content = truncateStyledLine(line, inner);

  return `${PREVIEW_GUTTER}${content}${ansi.reset()}${PREVIEW_GUTTER}`
    .split(/(?<=\x1b\[(?:0|49)m)/u)
    .map((part) => colorBackground(background, part))
    .join('');
}

/** 去掉首尾只含空白的行：会话尾部通常以分隔空行结束，留着只会白白吃掉正文预算。 */
function trimBlankEdges(lines: string[]): string[] {
  let start = 0;
  let end = lines.length;

  while (start < end && stripAnsi(lines[start]).trim() === '') start += 1;
  while (end > start && stripAnsi(lines[end - 1]).trim() === '') end -= 1;

  return lines.slice(start, end);
}
