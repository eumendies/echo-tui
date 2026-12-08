/**
 * context 用量浮层：点击 status line 的 `ctx` 段弹出、贴 composer 上沿的通栏只读卡片。
 *
 * 内容与 `/context` 面板同源（分类投影来自 `render/footer/context-surface/shape`），布局服务
 * 「扫一眼」：宽屏左右两栏、窄屏堆叠，行预算不足时按固定顺序降级。整卡与遮罩共用同一个
 * 关闭语义，因此只发布一条屏幕绝对坐标的遮挡区域。
 */
import * as ansi from '../../terminal/ansi';
import {colorBackground, colorText, resolveFooterTheme, tokenText, type FooterTheme} from '../../render/colors';
import {displayWidth, safeRenderWidth} from '../../render/layout';
import {clampPlainText, padVisibleText} from '../../render/footer/text';
import {SEGMENT_LABELS, contextSegmentToken, createContextUsageProjection, humanizeTokens} from '../../render/footer/context-surface/shape';

import type {ContextUsageSegment} from '../../types/agent';
import type {ContextUsageProjection} from '../../render/footer/context-surface/shape';
import type {ContextUsagePopoverSnapshot} from '../../types/fullscreen-popover';
import type {PointerRegion} from '../../types/pointer';
import type {FullscreenRenderState} from '../../types/render';
import type {FullscreenOverlay} from '../frame-layout';

export type ContextPopoverRender = {
  overlay: FullscreenOverlay; // 通栏矩形：整行覆盖、贴 composer 上沿。
  regions: PointerRegion[]; // 恒为单条全屏遮罩：点击任意位置关闭。
};

const MAX_POPOVER_ROWS = 12;
const WIDE_LAYOUT_MIN_WIDTH = 72;
const WIDE_LAYOUT_GAP = 5;
const SHARE_COLUMN_WIDTH = 8;
const TOKEN_COLUMN_MIN_WIDTH = 4;
/** 明细行需要「标记 + 标签 + 数值列」，更窄时只保留总览。 */
const BREAKDOWN_MIN_WIDTH = 24;
const MIN_INNER_WIDTH = 12;
const FILL = '█';
const TRACK = '░';
const DOT = '●';

/** 明细区的一行：表头、系统提示词子项或一个顶层分类。 */
type BreakdownEntry =
  | {kind: 'header'}
  | {kind: 'children'}
  | {kind: 'topLevel'; segment: ContextUsageSegment};

/**
 * 渲染 context 用量卡；空间或宽度不足时返回 null，由帧布局保持「无浮层」。
 * `anchorRow` 是 composer 首行的 0-based 屏幕行，卡片底边贴住它但不覆盖。
 */
export function renderContextPopover(options: {
  state: Pick<FullscreenRenderState, 'theme' | 'width'>; // 只读主题与终端宽度。
  snapshot: ContextUsagePopoverSnapshot; // 当前 provider usage 快照。
  owner: string; // 命中区域所属的输入消费者。
  rows: number; // 屏幕总行数，用于遮罩命中。
  windowRows: number; // 会话窗口高度，用于推导卡片容量。
  anchorRow: number; // 屏幕内 0-based 锚点，卡片不覆盖此行。
}): ContextPopoverRender | null {
  const width = Math.max(1, options.state.width);
  const boxWidth = safeRenderWidth(width);
  const theme = resolveFooterTheme(options.state.theme);
  // 与 status line 列表浮层共用预留规则：窗口高度不足时不再额外留白。
  const reserve = options.windowRows >= 7 ? 2 : 0;
  const capacity = Math.min(options.windowRows - reserve, options.anchorRow, MAX_POPOVER_ROWS);
  const gutter = boxWidth >= 40 ? 2 : 1;
  const innerWidth = boxWidth - 2 * gutter;

  if (capacity < 3 || innerWidth < MIN_INNER_WIDTH) {
    return null;
  }

  const lines = renderPanel({
    capacity,
    gutter,
    innerWidth,
    projection: createContextUsageProjection(options.snapshot.usage),
    theme,
    title: options.snapshot.title
  });
  const topRow = options.anchorRow - lines.length;

  if (topRow < 0) {
    return null;
  }

  return {
    // 通栏接管：只读卡片同样补齐到安全渲染宽度，从第 1 列起整行覆盖并压暗会话。
    overlay: {topRow, columnStart: 1, lines, takesFocus: true, dimsTranscript: true},
    regions: [{
      kind: 'click',
      space: 'screen',
      owner: options.owner,
      target: {kind: 'popover', action: 'dismiss'},
      rowStart: 1,
      rowEnd: Math.max(1, options.rows),
      columnStart: 1,
      columnEnd: width
    }]
  };
}

/** 逐行补满安全宽度并铺 `codeBackground`，使整卡在遮罩型合成下保持不透明。 */
function renderPanel(options: {
  capacity: number;
  gutter: number;
  innerWidth: number;
  projection: ContextUsageProjection;
  theme: FooterTheme;
  title: string;
}): string[] {
  const {capacity, gutter, innerWidth, projection, theme} = options;
  const head = renderHead(options.title, innerWidth, theme);
  const body = renderBody(projection, innerWidth, capacity - 1, theme);
  // 内边距只在正文完整放下且仍有余量时出现：矮窗口优先保住内容。
  const rows = body.length + 3 <= capacity ? ['', head, '', ...body, ''] : [head, ...body];
  const boxWidth = innerWidth + 2 * gutter;

  return rows.map((row) => colorBackground(
    theme.colors.codeBackground,
    padVisibleText(`${' '.repeat(gutter)}${row}`, boxWidth)
  ));
}

function renderHead(title: string, innerWidth: number, theme: FooterTheme): string {
  const label = clampPlainText(title, Math.max(1, innerWidth - 3));
  const gap = Math.max(1, innerWidth - displayWidth(label) - 3);

  return `${ansi.bold(tokenText(theme, 'text', label))}${' '.repeat(gap)}${tokenText(theme, 'muted', 'Esc')}`;
}

/**
 * 正文：宽屏两栏（左总览、右明细），窄屏堆叠。
 * 行预算必须先满足「摘要 + gauge」，再逐级让出剩余容量与明细。
 */
function renderBody(projection: ContextUsageProjection, innerWidth: number, budget: number, theme: FooterTheme): string[] {
  if (budget < 2) {
    return [];
  }

  return innerWidth >= WIDE_LAYOUT_MIN_WIDTH && budget >= 4
    ? renderWideBody(projection, innerWidth, budget, theme)
    : renderStackedBody(projection, innerWidth, budget, theme);
}

function renderWideBody(projection: ContextUsageProjection, innerWidth: number, budget: number, theme: FooterTheme): string[] {
  const leftWidth = Math.floor((innerWidth - WIDE_LAYOUT_GAP) * 0.4);
  const rightWidth = innerWidth - leftWidth - WIDE_LAYOUT_GAP;
  const overview = [
    tokenText(theme, 'accentStrong', ansi.bold(usageStat(projection))),
    tokenText(theme, 'text', clampPlainText(`${tokenAmount(projection)} tokens`, leftWidth)),
    gaugeLine(projection, leftWidth, theme),
    tokenText(theme, 'muted', clampPlainText(remainingLabel(projection), leftWidth))
  ];
  const details = breakdownLines(projection, rightWidth, budget, theme);
  const rowCount = Math.max(overview.length, details.length);
  const rows: string[] = [];

  // 两栏行数取较大者：短的一侧补空，右栏数值列因此始终共用同一条右边缘。
  for (let index = 0; index < rowCount; index += 1) {
    const left = overview[index] || '';
    const gap = Math.max(0, leftWidth + WIDE_LAYOUT_GAP - displayWidth(left));
    rows.push(`${left}${' '.repeat(gap)}${details[index] || ''}`);
  }

  return rows;
}

function renderStackedBody(projection: ContextUsageProjection, innerWidth: number, budget: number, theme: FooterTheme): string[] {
  const rows = [summaryLine(projection, innerWidth, theme), gaugeLine(projection, innerWidth, theme)];

  if (budget >= 3) {
    rows.push(tokenText(theme, 'muted', clampPlainText(remainingLabel(projection), innerWidth)));
  }

  // 明细区撑不起一行时不留空行：空白比数据更浪费紧张的垂直预算。
  if (budget - rows.length > 0 && innerWidth >= BREAKDOWN_MIN_WIDTH) {
    if (budget - rows.length >= 4) {
      rows.push('');
    }

    rows.push(...breakdownLines(projection, innerWidth, budget - rows.length, theme));
  }

  return rows;
}

/** 窄屏摘要：已用/窗口与占已用并排，放不下单位与百分比时逐级省略。 */
function summaryLine(projection: ContextUsageProjection, innerWidth: number, theme: FooterTheme): string {
  const stat = usageStat(projection);
  const amount = tokenAmount(projection);
  const amountWithUnit = `${amount} tokens`;
  const statWidth = displayWidth(stat);
  const amountBudget = innerWidth - statWidth - 1;

  if (amountBudget < 8) {
    return tokenText(theme, 'text', ansi.bold(clampPlainText(amount, innerWidth)));
  }

  const label = clampPlainText(amountBudget >= displayWidth(amountWithUnit) ? amountWithUnit : amount, amountBudget);
  const gap = Math.max(1, innerWidth - displayWidth(label) - statWidth);

  return `${tokenText(theme, 'text', ansi.bold(label))}${' '.repeat(gap)}${tokenText(theme, 'accentStrong', ansi.bold(stat))}`;
}

function gaugeLine(projection: ContextUsageProjection, width: number, theme: FooterTheme): string {
  const fraction = projection.contextWindow > 0 ? Math.min(1, projection.usedTokens / projection.contextWindow) : 0;
  const filled = Math.round(fraction * width);
  const token = fraction >= 0.9 ? 'danger' : fraction >= 0.75 ? 'warning' : 'accent';

  return `${tokenText(theme, token, FILL.repeat(filled))}${tokenText(theme, 'rail', TRACK.repeat(Math.max(0, width - filled)))}`;
}

function breakdownLines(projection: ContextUsageProjection, width: number, budget: number, theme: FooterTheme): string[] {
  const entries = selectBreakdownEntries(createBreakdownEntries(projection), budget);

  return entries.map((entry) => renderBreakdownEntry(entry, projection, width, theme));
}

/** 只保留非零分类，并把系统提示词子项紧跟父项，与 `/context` 面板层级一致。 */
function createBreakdownEntries(projection: ContextUsageProjection): BreakdownEntry[] {
  if (projection.topLevelSegments.length === 0) {
    return [];
  }

  const entries: BreakdownEntry[] = [{kind: 'header'}];

  for (const segment of projection.topLevelSegments) {
    entries.push({kind: 'topLevel', segment});

    if (segment.category === 'system' && projection.systemPromptChildren.length > 0) {
      entries.push({kind: 'children'});
    }
  }

  return entries;
}

/**
 * 按固定顺序裁剪明细：表头最先让位，其次是子项，最后从尾部丢弃顶层分类。
 * 剩余容量行不在这里，因此它的优先级高于整个明细区。
 */
function selectBreakdownEntries(entries: BreakdownEntry[], budget: number): BreakdownEntry[] {
  if (budget <= 0) {
    return [];
  }

  let selected = entries;

  if (selected.length > budget) {
    selected = selected.filter((entry) => entry.kind !== 'header');
  }

  if (selected.length > budget) {
    selected = selected.filter((entry) => entry.kind !== 'children');
  }

  return selected.length > budget ? selected.slice(0, budget) : selected;
}

function renderBreakdownEntry(
  entry: BreakdownEntry,
  projection: ContextUsageProjection,
  width: number,
  theme: FooterTheme
): string {
  if (entry.kind === 'header') {
    const lead = '用量构成';

    return `${ansi.bold(tokenText(theme, 'text', lead))}${valueColumns(lead, 'tokens', '占已用', width, theme)}`;
  }

  if (entry.kind === 'children') {
    return childrenLine(projection, width, theme);
  }

  const category = entry.segment.category;
  // 数值列优先：标签过长时先截断标签，避免整行越过安全宽度。
  const label = clampPlainText(SEGMENT_LABELS[category], Math.max(1, width - SHARE_COLUMN_WIDTH - TOKEN_COLUMN_MIN_WIDTH - 3));
  const color = theme.colors[contextSegmentToken(category)];
  const share = projection.usedTokens > 0 ? `${Math.round(entry.segment.tokens / projection.usedTokens * 100)}%` : '0%';
  const lead = `${colorText(color, DOT)} ${tokenText(theme, 'text', label)}`;

  return `${lead}${valueColumns(`${DOT} ${label}`, humanizeTokens(entry.segment.tokens), share, width, theme)}`;
}

/** 子项只标自身 token；宽度不足时从尾部逐个让出，避免与父项全局占比产生可相加的错觉。 */
function childrenLine(projection: ContextUsageProjection, width: number, theme: FooterTheme): string {
  const available = Math.max(1, width - 4);
  const parts = projection.systemPromptChildren.map((segment) => ({
    plain: `${SEGMENT_LABELS[segment.category]} ${humanizeTokens(segment.tokens)}`,
    segment
  }));
  const selected: typeof parts = [];
  let used = 0;

  for (const part of parts) {
    const next = used + displayWidth(part.plain) + (selected.length > 0 ? 3 : 0);

    if (next > available) {
      break;
    }

    selected.push(part);
    used = next;
  }

  if (selected.length === 0) {
    return '';
  }

  return `${ansi.dim('  └ ')}${selected
    .map((part) => colorText(theme.colors[contextSegmentToken(part.segment.category)], part.plain))
    .join(tokenText(theme, 'muted', ' · '))}`;
}

/** 数值列：token 右对齐贴住 8 列份额列，使不同位数的数值共用右边缘。 */
function valueColumns(plainLead: string, tokensText: string, shareText: string, width: number, theme: FooterTheme): string {
  const sharePadding = Math.max(0, SHARE_COLUMN_WIDTH - displayWidth(shareText));
  const tokensWidth = Math.max(1, displayWidth(tokensText));
  const gap = Math.max(1, width - SHARE_COLUMN_WIDTH - displayWidth(plainLead) - tokensWidth);

  return `${' '.repeat(gap)}${tokenText(theme, 'text', tokensText)}${' '.repeat(sharePadding)}${tokenText(theme, 'muted', shareText)}`;
}

function usagePercent(projection: ContextUsageProjection): number {
  return projection.contextWindow > 0 ? Math.round(projection.usedTokens / projection.contextWindow * 100) : 0;
}

function usageStat(projection: ContextUsageProjection): string {
  return `${usagePercent(projection)}% 已用`;
}

function tokenAmount(projection: ContextUsageProjection): string {
  return `${humanizeTokens(projection.usedTokens)} / ${humanizeTokens(projection.contextWindow)}`;
}

function remainingLabel(projection: ContextUsageProjection): string {
  return `剩余 ${humanizeTokens(Math.max(0, projection.contextWindow - projection.usedTokens))}`;
}
