/**
 * `/usage` 的整屏页面呈现（fullscreen 后端）。
 *
 * 页面同屏两栏：左栏日期列表、右栏选中日期的模型明细。宽终端两栏并排，活动栏用粗竖条与
 * 高亮栏头表达；窄终端只显示活动栏。活动栏由 `surface.view` 给出，与面板用的是同一份语义。
 *
 * 行号沿用 `page.ts` 的页面外壳：标题、上规则、汇总、栏头、栏头下空行，主体后再接底部
 * 规则与键位行，因此主体高度恰好是 `usagePageBodyHeight(rows)`。两栏的窗口大小来自
 * `usage-surface/page-windows`，与视图端口钳制滚动上界用的是同一份推导。
 *
 * 页面不读 usage 账本、不维护选择状态：偏移已由视图端口按页面主体高度钳制，这里只做切片。
 * 本渲染器只被 fullscreen 的 `FullscreenUsageCommandHandler` 喂数据，双栏同屏是它的交互前提。
 */
import * as ansi from '../../terminal/ansi';
import { activeBackground, renderFocusBar, resolveFooterTheme, tokenText, type FooterTheme } from '../../render/colors';
import { clampPlainText } from '../../render/footer/text';
import { calculatePageColumns, isPageTooSmall } from '../../render/footer/page-columns';
import { clampIndex } from '../../render/footer/window';
import {
  formatUsageDayLabel,
  humanizeTokens,
  projectUsageDayTable,
  projectUsageModelTable,
  sumUsageEntries
} from '../../render/footer/usage-surface/renderer';
import {
  resolveUsagePageWindows,
  usageDaySummaryLines,
  usagePageBodyHeight
} from '../../render/footer/usage-surface/page-windows';
import { displayWidth, safeRenderWidth } from '../../render/layout';
import { truncateStyledLine } from '../overlay/line-slice';
import {
  createPageLayout,
  pageAlignRow,
  pageHeading,
  pageJoinColumns,
  pageKeyHint,
  ROW_BODY,
  ROW_COLUMN_HEAD,
  ROW_RULE_TOP,
  ROW_TITLE,
  rowBodyBottom,
  rowHints,
  rowRuleBottom
} from './page';
import { isRowHovered, paintHoverRow } from '../../render/footer/hover';

import type { SurfacePane, UsageCommandSurface } from '../../types/command';
import type { FooterClickCandidate, FooterLayout, FooterWheelCandidate } from '../../types/render';
import type { UsageDailyAggregate } from '../../types/usage';
import type { PageSurfaceRenderOptions } from './page';

const ROW_SUMMARY = 2; // 汇总行：合计与缓存命中，两栏各占一半信息时仍然只占一行。
const DAY_MARKER_WIDTH = 1; // 日期行的焦点竖条宽度；非选中行用等宽空格占位，焦点背景直接贴住竖条。
const SUMMARY_SEPARATOR = '   '; // 摘要并排时的词组分隔，宽于此值的终端才合成一行。

/** 渲染用量页面。 */
export function renderUsagePage(surface: UsageCommandSurface, options: PageSurfaceRenderOptions): FooterLayout {
  const theme = resolveFooterTheme(options.theme);
  const rows = Math.max(1, options.rows);
  const lines = Array.from({length: rows}, () => '');

  if (isPageTooSmall(options.width, rows)) {
    lines[0] = clampPlainText('Resize terminal · Esc', Math.max(1, safeRenderWidth(options.width)));
    return createPageLayout(lines);
  }

  const {margin, contentWidth, split, leftWidth, rightWidth} = calculatePageColumns(options.width);
  const indent = ' '.repeat(margin);
  // 活动栏来自 surface：fullscreen handler 在换栏时更新的就是它，页面与窄屏可见栏因此只有一份真相。
  const focus: SurfacePane = surface.view === 'dayModels' ? 'content' : 'list';
  const days = surface.dailyUsage;
  const models = surface.modelUsage;
  const selectedIndex = clampIndex(surface.selectedIndex, days.length);
  const selectedDay = days[selectedIndex];
  const bodyBottom = rowBodyBottom(rows);
  const bodyRows = Math.max(1, bodyBottom - ROW_BODY + 1);
  // 主体高度只由页面预算给出；`bodyRows` 是同一份常量在行号上的体现，测试钉住两者相等。
  const windows = resolveUsagePageWindows({
    bodyHeight: usagePageBodyHeight(rows),
    dayCount: days.length,
    modelCount: models.length,
    selectedDay,
    width: options.width
  });
  const dayOffset = clamp(surface.offset, 0, windows.dayMaxOffset);
  const modelOffset = clamp(surface.modelOffset ?? 0, 0, windows.modelMaxOffset);
  const listColumnWidth = split ? leftWidth : contentWidth;
  const modelColumnWidth = split ? rightWidth : contentWidth;
  const showModels = split || focus === 'content';
  const showDays = split || focus === 'list';
  const summaryRows = showModels
    ? usageDaySummaryLines(selectedDay, Math.max(1, modelColumnWidth)).map((line) => tokenText(theme, 'muted', clampPlainText(line, Math.max(1, modelColumnWidth))))
    : [];
  const dayRows = showDays ? buildDayRows(days, dayOffset, windows.dayWindowSize, selectedIndex, focus === 'list', listColumnWidth, theme, options) : [];
  const modelRows = showModels
    ? buildModelRows(models, modelOffset, windows.modelWindowSize, Math.max(1, modelColumnWidth), summaryRows, theme)
    : [];

  lines[ROW_TITLE] = indent + tokenText(theme, 'white', ansi.bold(clampPlainText(surface.title, contentWidth)));
  lines[ROW_RULE_TOP] = indent + tokenText(theme, 'frame', '─'.repeat(contentWidth));
  lines[ROW_SUMMARY] = indent + renderSummaryLine(days, contentWidth, theme);
  lines[ROW_COLUMN_HEAD] = indent + renderColumnHeads({
    contentWidth,
    dayRange: formatVisibleRange(dayOffset, windows.dayWindowSize, days.length),
    focus,
    leftWidth,
    modelHeading: selectedDay ? `${formatUsageDayLabel(selectedDay.localDay)} · 模型明细` : '模型明细',
    modelRange: formatVisibleRange(modelOffset, windows.modelWindowSize, models.length),
    rightWidth,
    split,
    theme
  });
  lines[rowRuleBottom(rows)] = indent + tokenText(theme, 'frame', '─'.repeat(contentWidth));
  lines[rowHints(rows)] = indent + renderHints({
    focus,
    split,
    pannable: focus === 'content'
      ? windows.modelWindowSize < models.length
      : windows.dayWindowSize < days.length,
    theme,
    width: contentWidth
  });

  for (let offset = 0; offset < bodyRows; offset += 1) {
    const row = ROW_BODY + offset;
    if (row > bodyBottom) break;

    if (split) {
      // 两栏逐行拼接：左栏「表头 + 日期行」，右栏「摘要 + 表头 + 模型行」，行数都恰好铺满主体。
      lines[row] = indent + pageJoinColumns(dayRows[offset] ?? '', modelRows[offset] ?? '', leftWidth, rightWidth, theme);
      continue;
    }

    const only = focus === 'content' ? (modelRows[offset] ?? '') : (dayRows[offset] ?? '');
    lines[row] = only === '' ? '' : indent + only;
  }

  const wheelCandidates: FooterWheelCandidate[] = [];

  // 日期栏可滚：滚轮逐天移动选中并刷新模型栏，与浮层会话列表同一手感。
  if (showDays && days.length > 0) {
    wheelCandidates.push({
      pane: 'list',
      rowStart: ROW_BODY,
      rowEnd: bodyBottom,
      columnStart: margin + 1,
      columnEnd: margin + listColumnWidth
    });
  }

  // 模型栏是可滚区域；窄屏只看日期列表时没有可见的模型内容，因此不发布。
  if (showModels) {
    wheelCandidates.push({
      pane: 'secondary',
      rowStart: ROW_BODY,
      rowEnd: bodyBottom,
      columnStart: split ? margin + leftWidth + 4 : margin + 1,
      columnEnd: margin + (split ? leftWidth + 3 + rightWidth : contentWidth)
    });
  }

  return createPageLayout(lines, {
    // 只发布可见日期行；表头、空行与摘要行都不对应任何语义项。
    clickCandidates: showDays ? dayRows.flatMap((_row, offset): FooterClickCandidate[] => {
      const day = days[dayOffset + offset - 1];

      return offset === 0 || day === undefined
        ? []
        : [{
          // 未选中的日期行点击只切换选中与模型栏；下钻仍要求点在同一行上第二次。
          target: {kind: 'command_usage_day', id: day.localDay},
          rowStart: ROW_BODY + offset,
          rowEnd: ROW_BODY + offset,
          columnStart: margin + 1,
          columnEnd: margin + listColumnWidth
        }];
    }) : [],
    wheelCandidates
  });
}

/**
 * 左栏行序列：表头占主体首行，其后是可见日期行。
 *
 * 表头与日期行共用同一段前置留白：选中行用 `▌` 表达焦点，焦点栏再叠一层
 * `selectionBackground`。表头若少写这两列，会比所有日期行左移，整张表就对不上了。
 */
function buildDayRows(
  days: UsageDailyAggregate[],
  dayOffset: number,
  windowSize: number,
  selectedIndex: number,
  focused: boolean,
  columnWidth: number,
  theme: FooterTheme,
  page: PageSurfaceRenderOptions
): string[] {
  const bodyWidth = Math.max(1, columnWidth - DAY_MARKER_WIDTH);
  // 日期行的选中标记由本层用竖条表达，因此投影侧不写 `›`。
  const table = projectUsageDayTable(days.slice(dayOffset, dayOffset + windowSize), bodyWidth, theme);
  const gutter = ' '.repeat(DAY_MARKER_WIDTH);

  return [`${gutter}${fitRow(table.header, bodyWidth)}`, ...table.rows.map((row, index) => {
    const body = fitRow(row, bodyWidth);
    const day = days[dayOffset + index];

    if (dayOffset + index !== selectedIndex) {
      const line = `${gutter}${body}`;
      // 悬停只铺一档底色；选中行的焦点条与焦点底色优先。
      return day && isRowHovered(page, {kind: 'command_usage_day', id: day.localDay}) ? paintHoverRow(theme, line, columnWidth) : line;
    }

    return `${renderFocusBar(theme)}${focused ? activeBackground(theme, body) : body}`;
  })];
}

/** 右栏行序列：当日摘要在前，随后是模型表表头与可见模型行。 */
function buildModelRows(
  models: UsageCommandSurface['modelUsage'],
  modelOffset: number,
  windowSize: number,
  columnWidth: number,
  summaryRows: string[],
  theme: FooterTheme
): string[] {
  const table = projectUsageModelTable(models.slice(modelOffset, modelOffset + windowSize), columnWidth, theme);
  return [...summaryRows, fitRow(table.header, columnWidth), ...table.rows.map((row) => fitRow(row, columnWidth))];
}

/**
 * 把表格行收敛到栏宽：超宽时截断，不足时补空格。
 *
 * 表格列宽随 token 数量级与 provider/模型标识增长，极长标识可能超出栏宽；
 * 这里兜底保证任一页面行都不越过安全渲染宽度。
 */
function fitRow(row: string, width: number): string {
  return truncateStyledLine(row, width);
}

/** 汇总行：日期范围、合计与缓存命中；放不下时先丢日期范围。 */
function renderSummaryLine(days: UsageDailyAggregate[], width: number, theme: FooterTheme): string {
  if (days.length === 0) {
    return tokenText(theme, 'muted', clampPlainText('暂无用量记录', width));
  }

  const totals = sumUsageEntries(days);
  const usage = `合计 ${humanizeTokens(totals.totalTokens)}${SUMMARY_SEPARATOR}缓存命中 ${Math.round(totals.hitRate * 100)}%`;
  const range = `${formatUsageDayLabel(days[0].localDay)}–${formatUsageDayLabel(days[days.length - 1].localDay)}${SUMMARY_SEPARATOR}`;
  const full = `${range}${usage}`;

  return tokenText(theme, 'muted', clampPlainText(displayWidth(full) <= width ? full : usage, width));
}

/** 栏头：焦点栏用粗竖条标记，右侧给出该栏可见区间。 */
function renderColumnHeads(options: {
  contentWidth: number;
  dayRange: string;
  focus: SurfacePane;
  leftWidth: number;
  modelHeading: string;
  modelRange: string;
  rightWidth: number;
  split: boolean;
  theme: FooterTheme;
}): string {
  const {contentWidth, dayRange, focus, leftWidth, modelHeading, modelRange, rightWidth, split, theme} = options;
  const dayHead = pageAlignRow(pageHeading(theme, '按日总览', focus === 'list', split ? leftWidth : contentWidth), dayRange, split ? leftWidth : contentWidth);
  const modelHead = pageAlignRow(pageHeading(theme, modelHeading, focus === 'content', split ? rightWidth : contentWidth), modelRange, split ? rightWidth : contentWidth);

  if (split) {
    return pageJoinColumns(dayHead, modelHead, leftWidth, rightWidth, theme);
  }

  return focus === 'content' ? modelHead : dayHead;
}

/** 可见区间：整段都在窗口内时只报总数。 */
function formatVisibleRange(offset: number, windowSize: number, total: number): string {
  if (total === 0) {
    return '暂无数据';
  }

  return windowSize < total ? `${offset + 1}–${Math.min(offset + windowSize, total)}/${total}` : `${total} 项`;
}

/** 键位提示：按可用宽度依次收起次要动作，主操作与退出始终保留。 */
function renderHints(options: {
  focus: SurfacePane;
  pannable: boolean;
  split: boolean;
  theme: FooterTheme;
  width: number;
}): string {
  const {focus, pannable, split, theme, width} = options;
  const key = (name: string, label: string, token?: keyof FooterTheme['colors']): string => pageKeyHint(theme, name, label, token);
  const primary = focus === 'list' ? key('Enter', '查看模型', 'accentStrong') : '';
  const move = key('↑↓', focus === 'list' ? '选择' : '滚动');
  const paging = pannable ? key('PgUp/PgDn', '翻页') : '';
  const tab = split ? key('Tab', '切栏') : '';
  const exit = focus === 'list' ? key('Esc', '关闭') : key('Esc', '返回日期');
  const candidates = [
    [primary, move, paging, tab, exit],
    [primary, move, tab, exit],
    [primary, tab, exit]
  ];

  for (const parts of candidates) {
    const hint = parts.filter((part) => part !== '').join('  ');

    if (displayWidth(hint) <= width) {
      return hint;
    }
  }

  return primary === '' ? exit : `${primary}  ${exit}`;
}

/** 限制索引到当前栏窗口内；负值与小数一律收敛到 0。 */
function clamp(value: number, lower: number, upper: number): number {
  const normalized = Number.isFinite(value) ? Math.floor(value) : lower;
  return Math.max(lower, Math.min(upper, normalized));
}
