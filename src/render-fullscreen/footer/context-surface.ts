/**
 * fullscreen `/context` 的全宽贴底 footer surface。
 *
 * 只消费 `ContextUsageCommandSurface` 的只读快照；分类投影与 token 格式化复用共享
 * `context-surface/shape.ts`。surface 没有滚动、点击或滚轮语义，内容超出高度时按固定
 * 顺序裁剪，操作逻辑保持与 inline context card 一致。
 */
import * as ansi from '../../terminal/ansi';
import {displayWidth, safeRenderWidth} from '../../render/layout';
import {colorBackground, resolveFooterTheme, tokenText, type FooterTheme} from '../../render/colors';
import {clampPlainText, padVisibleText} from '../../render/footer/text';
import {
  SEGMENT_LABELS,
  contextSegmentToken,
  createContextUsageProjection,
  humanizeTokens
} from '../../render/footer/context-surface/shape';
import {surfaceHint} from '../../render/footer/surface-hints';
import {truncateStyledLine} from '../overlay/line-slice';

import type {TuiTheme} from '../../config/theme-config';
import type {ContextUsageSegment} from '../../types/agent';
import type {ContextUsageCommandSurface} from '../../types/command';
import type {ContextUsageProjection} from '../../render/footer/context-surface/shape';
import type {FooterLayout} from '../../types/render';

export const CONTEXT_SURFACE_MAX_ROWS = 16;
const CONTEXT_SURFACE_MIN_COLUMNS = 28;
const CONTEXT_SURFACE_MIN_ROWS = 9;
const CONTEXT_SURFACE_WIDE_COLUMNS = 72;
const CONTEXT_SURFACE_GAP = 5;
const CONTEXT_SURFACE_WIDE_GUTTER_COLUMNS = 42;
const LABEL_COLUMN_WIDTH = 12;
const TOKEN_COLUMN_WIDTH = 6;
const SHARE_COLUMN_WIDTH = 7;
const FILL = '█';
const TRACK = '░';
const DOT = '●';

type DetailRow = {
  kind: 'header' | 'topLevel' | 'child'; // 明细行的语义种类；用于裁剪时区分表头、顶层分类和系统子项。
  line: string; // 已着色并完成列对齐的单行内容。
};

/**
 * 渲染 fullscreen context surface；面板高度由内容决定并受固定上限约束。
 *
 * `maxRows` 由 footer 预算传入，调用方已经预留 transcript 保底行；这里只做 panel
 * 自身的宽度、裁剪和底色处理，不读取 command view 或终端光标。
 */
export function renderFullscreenContextSurface(
  surface: ContextUsageCommandSurface,
  width: number,
  maxRows: number,
  tuiTheme: TuiTheme
): FooterLayout {
  const columns = Math.max(1, Math.floor(width));
  const safeWidth = Math.max(1, safeRenderWidth(columns));
  const theme = resolveFooterTheme(tuiTheme);
  const normalizedMaxRows = Math.max(1, Math.min(CONTEXT_SURFACE_MAX_ROWS, Math.floor(maxRows)));

  if (columns < CONTEXT_SURFACE_MIN_COLUMNS || normalizedMaxRows < CONTEXT_SURFACE_MIN_ROWS) {
    return tinyContextSurface(safeWidth, theme);
  }

  const gutter = safeWidth >= CONTEXT_SURFACE_WIDE_GUTTER_COLUMNS ? 2 : 1;
  const innerWidth = Math.max(1, safeWidth - gutter * 2);
  const projection = createContextUsageProjection(surface.usage);
  const wide = innerWidth >= CONTEXT_SURFACE_WIDE_COLUMNS;
  const leftWidth = wide
    ? Math.min(46, Math.floor((innerWidth - CONTEXT_SURFACE_GAP) * 0.45))
    : innerWidth;
  const rightWidth = wide
    ? Math.max(1, innerWidth - leftWidth - CONTEXT_SURFACE_GAP)
    : innerWidth;
  const overviewRows = buildOverviewRows(projection, leftWidth, theme);
  const detailRows = buildDetailRows(projection, rightWidth, theme);
  const fullBodyHeight = wide
    ? Math.max(overviewRows.length, detailRows.length)
    : overviewRows.length + detailRows.length;
  const padding = fullBodyHeight + 4 <= normalizedMaxRows ? 1 : 0;
  const bodyCapacity = Math.max(1, normalizedMaxRows - 2 - padding * 2);
  const visibleDetails = selectVisibleDetails(
    detailRows,
    wide ? bodyCapacity : Math.max(0, bodyCapacity - overviewRows.length),
    wide
  );
  const body = wide
    ? combineColumns(overviewRows, visibleDetails.map((row) => row.line), leftWidth, rightWidth)
    : [...overviewRows, ...visibleDetails.map((row) => row.line)];
  const lines = [
    ...(padding ? [''] : []),
    renderTitle(innerWidth, theme),
    ...body,
    tokenText(theme, 'muted', clampPlainText(surfaceHint(surface), innerWidth)),
    ...(padding ? [''] : [])
  ];

  return {
    lines: lines.map((line) => paintSurfaceRow(line, gutter, innerWidth, safeWidth, theme)),
    cursorRow: lines.length - 1,
    cursorColumn: 0,
    showCursor: false
  };
}

/** 极小终端只保留一行尺寸提示；surface 不输出半截布局。 */
function tinyContextSurface(width: number, theme: FooterTheme): FooterLayout {
  return {
    lines: [tokenText(theme, 'muted', clampPlainText('窗口太小 · Esc 返回', width))],
    cursorRow: 0,
    cursorColumn: 0,
    showCursor: false
  };
}

/** 标题行：左侧 `/context`，宽度足够时右侧说明数据来源。 */
function renderTitle(width: number, theme: FooterTheme): string {
  const title = tokenText(theme, 'text', ansi.bold('/context'));
  const source = width >= 42 ? '最近一次模型请求' : '';
  return source === ''
    ? fitLine(title, width)
    : alignPair(title, tokenText(theme, 'muted', source), width);
}

/**
 * 用量总览：摘要、gauge、剩余容量和 composition bar。
 * 行数固定为五行，供宽屏左栏和窄屏前缀共用。
 */
function buildOverviewRows(projection: ContextUsageProjection, width: number, theme: FooterTheme): string[] {
  const safeWidth = Math.max(1, width);
  const fraction = projection.contextWindow > 0
    ? Math.min(1, projection.usedTokens / projection.contextWindow)
    : 0;
  const percent = Math.round(fraction * 100);
  const token = fraction >= 0.9 ? 'danger' : fraction >= 0.75 ? 'warning' : 'accent';
  const left = `${tokenText(theme, 'text', ansi.bold(humanizeTokens(projection.usedTokens)))} ${tokenText(theme, 'muted', `/ ${humanizeTokens(projection.contextWindow)} tokens`)}`;
  const right = `${tokenText(theme, token, ansi.bold(`${percent}%`))} ${tokenText(theme, 'muted', '已用')}`;
  const filled = Math.round(fraction * safeWidth);
  const remaining = projection.contextWindow - projection.usedTokens;

  return [
    alignPair(left, right, safeWidth),
    `${tokenText(theme, token, FILL.repeat(filled))}${tokenText(theme, 'rail', TRACK.repeat(Math.max(0, safeWidth - filled)))}`,
    tokenText(theme, 'muted', `剩余 ${humanizeTokens(Math.max(0, remaining))} tokens`),
    tokenText(theme, 'muted', '用量构成'),
    compositionBar(projection.topLevelSegments, projection.usedTokens, safeWidth, theme)
  ].map((line) => fitLine(line, safeWidth));
}

/** composition bar 按顶层分类 token 数分配列宽，Memory/Skills 不重复占段。 */
function compositionBar(segments: ContextUsageSegment[], usedTokens: number, width: number, theme: FooterTheme): string {
  if (usedTokens <= 0 || segments.length === 0) {
    return tokenText(theme, 'rail', TRACK.repeat(width));
  }

  const raw = segments.map((segment) => ({
    segment,
    value: segment.tokens / usedTokens * width
  }));
  const counts = raw.map((item) => Math.floor(item.value));
  const leftover = width - counts.reduce((sum, count) => sum + count, 0);
  const remainderOrder = raw
    .map((item, index) => ({index, remainder: item.value - Math.floor(item.value)}))
    .sort((left, right) => right.remainder - left.remainder);

  for (const item of remainderOrder.slice(0, Math.max(0, leftover))) {
    counts[item.index] += 1;
  }

  return raw.map((item, index) => counts[index] > 0
    ? tokenText(theme, contextSegmentToken(item.segment.category), FILL.repeat(counts[index]))
    : '').join('');
}

/** 分类明细行：表头、顶层分类，以及紧跟 system 的 Memory/Skills 子项。 */
function buildDetailRows(projection: ContextUsageProjection, width: number, theme: FooterTheme): DetailRow[] {
  const rows: DetailRow[] = [{
    kind: 'header',
    line: detailColumns({
      label: tokenText(theme, 'muted', '分类明细'),
      labelPlain: '分类明细',
      share: tokenText(theme, 'muted', '占已用'),
      sharePlain: '占已用',
      token: tokenText(theme, 'muted', 'tokens'),
      tokenPlain: 'tokens',
      width
    })
  }];

  for (const segment of projection.topLevelSegments) {
    const tone = contextSegmentToken(segment.category);
    const labelPlain = `${DOT} ${SEGMENT_LABELS[segment.category]}`;
    const sharePlain = `${Math.round(segment.tokens / Math.max(1, projection.usedTokens) * 100)}%`;
    rows.push({
      kind: 'topLevel',
      line: detailColumns({
        label: `${tokenText(theme, tone, DOT)} ${tokenText(theme, 'text', SEGMENT_LABELS[segment.category])}`,
        labelPlain,
        share: tokenText(theme, 'muted', sharePlain),
        sharePlain,
        token: tokenText(theme, tone, humanizeTokens(segment.tokens)),
        tokenPlain: humanizeTokens(segment.tokens),
        width
      })
    });

    if (segment.category !== 'system') {
      continue;
    }

    projection.systemPromptChildren.forEach((child, index) => {
      const childTone = contextSegmentToken(child.category);
      const branch = `  ${index === projection.systemPromptChildren.length - 1 ? '└─' : '├─'} `;
      const childLabel = SEGMENT_LABELS[child.category];
      rows.push({
        kind: 'child',
        line: detailColumns({
          label: `${tokenText(theme, 'muted', branch)}${tokenText(theme, childTone, DOT)} ${tokenText(theme, 'text', childLabel)}`,
          labelPlain: `${branch}${DOT} ${childLabel}`,
          share: '',
          sharePlain: '',
          token: tokenText(theme, childTone, humanizeTokens(child.tokens)),
          tokenPlain: humanizeTokens(child.tokens),
          width
        })
      });
    });
  }

  return rows;
}

/** 三列明细对齐；列宽固定，超宽时最后统一按安全宽度裁剪。 */
function detailColumns(options: {
  label: string; // 已着色 label。
  labelPlain: string; // label 的纯文本宽度来源。
  share: string; // 已着色 share 文本。
  sharePlain: string; // share 的纯文本宽度来源。
  token: string; // 已着色 token 文本。
  tokenPlain: string; // token 的纯文本宽度来源。
  width: number;
}): string {
  const labelGap = Math.max(0, LABEL_COLUMN_WIDTH - displayWidth(options.labelPlain));
  const tokenGap = Math.max(0, TOKEN_COLUMN_WIDTH - displayWidth(options.tokenPlain));
  const shareGap = Math.max(0, SHARE_COLUMN_WIDTH - displayWidth(options.sharePlain));
  return fitLine(
    `${options.label}${' '.repeat(labelGap)}${' '.repeat(tokenGap)}${options.token}${' '.repeat(shareGap)}${options.share}`,
    options.width
  );
}

/**
 * 高度不足时按固定顺序保留内容：先丢 Memory/Skills 子项，再丢末尾顶层分类；
 * 窄屏在明细预算过小时连表头一起省略，给实际分类留出空间。
 */
function selectVisibleDetails(rows: DetailRow[], capacity: number, wide: boolean): DetailRow[] {
  if (capacity <= 0 || rows.length <= capacity) {
    return capacity <= 0 ? [] : rows;
  }

  const withoutChildren = rows.filter((row) => row.kind !== 'child');
  if (withoutChildren.length <= capacity) {
    return withoutChildren;
  }

  const header = rows.find((row) => row.kind === 'header');
  const topLevel = rows.filter((row) => row.kind === 'topLevel');
  const keepHeader = wide ? capacity > 1 : capacity >= 4;
  const entryCapacity = Math.max(0, capacity - (keepHeader && header ? 1 : 0));
  return [
    ...(keepHeader && header ? [header] : []),
    ...topLevel.slice(0, entryCapacity)
  ];
}

/** 宽屏左右拼接：左栏总览固定，右栏明细按自身宽度补齐。 */
function combineColumns(left: string[], right: string[], leftWidth: number, rightWidth: number): string[] {
  const count = Math.max(left.length, right.length);

  return Array.from({length: count}, (_value, index) => {
    const leftLine = fitLine(left[index] ?? '', leftWidth);
    const rightLine = fitLine(right[index] ?? '', rightWidth);
    return `${padVisibleText(leftLine, leftWidth)}${' '.repeat(CONTEXT_SURFACE_GAP)}${rightLine}`;
  });
}

/** 左右两端对齐；放不下时先保留左侧内容。 */
function alignPair(left: string, right: string, width: number): string {
  const gap = width - displayWidth(left) - displayWidth(right);
  return gap >= 2 ? `${left}${' '.repeat(gap)}${right}` : fitLine(left, width);
}

/** 带样式的单行安全裁剪。 */
function fitLine(line: string, width: number): string {
  return displayWidth(line) > width ? truncateStyledLine(line, width) : line;
}

/** 用主题 code background 铺满 surface 行，并保留左右 gutter。 */
function paintSurfaceRow(content: string, gutter: number, innerWidth: number, safeWidth: number, theme: FooterTheme): string {
  const clipped = displayWidth(content) > innerWidth ? truncateStyledLine(content, innerWidth) : content;
  const gutterCell = colorBackground(theme.colors.codeBackground, ' '.repeat(gutter));
  const inner = colorBackground(theme.colors.codeBackground, padVisibleText(clipped, innerWidth));
  const line = `${gutterCell}${inner}${gutterCell}`;

  return displayWidth(line) > safeWidth ? truncateStyledLine(line, safeWidth) : line;
}
