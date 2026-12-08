/**
 * 标签浮层：溢出列表与关闭确认。
 *
 * 两个浮层都不压暗会话，也都不碰标签栏首行，因此打开时首行仍然可见可点：
 * 溢出列表是贴着 `⋯` 入口右对齐的下拉菜单（只覆盖右侧列区间，左侧会话原样保留），
 * 关闭确认是会话窗口底部的通栏三行（标题、原因、按钮）。
 * 它们只发布鼠标区域：v1 没有标签专用键位。
 */
import * as ansi from '../../terminal/ansi';
import { sanitizeTerminalText } from '../../terminal/control-chars';
import { clampPlainText, padVisibleText } from '../../render/footer/text';
import { collapseToSingleLine, displayWidth, safeRenderWidth } from '../../render/layout';
import { colorBackground, resolveFooterTheme, tokenText } from '../../render/colors';

import type { TuiTheme } from '../../render/colors';
import type { PointerRegion } from '../../types/pointer';
import type { TabBarItem, TabOverlayRenderState } from '../../types/tabs';
import type { FullscreenOverlay } from '../frame-layout';
import { TAB_BAR_OWNER, LIST_ENTRY_COLUMNS } from './tab-strip';

/** 列表卡片左右内边距，与其它浮层共用同一份留白口径。 */
const BOX_GUTTER = 2;
const MAX_LIST_WIDTH = 48;
/** 低于这个宽度连「标题 + 页码」都放不下，此时宁可不画也不画半张菜单。 */
const MIN_LIST_WIDTH = 12;
const MAX_LIST_ROWS = 8;
/** 会话窗口高于这个行数时，列表上下各留一行空白，读起来像卡片而不是贴边表格。 */
const LIST_PADDING_MIN_ROWS = 11;
/** 关闭确认的按钮文本：前后各一列留白，两个按钮相邻排列。 */
const CANCEL_LABEL = ' 取消 ';
const CONFIRM_LABEL = ' 关闭 ';

export type TabOverlayRender = {
  overlay: FullscreenOverlay; // 浮层矩形；行号相对标签栏以下的内容区。
  regions: PointerRegion[]; // 遮罩与可点目标；行号同样是内容区坐标，由帧层统一平移。
};

type TabOverlayOptions = {
  columns: number; // 终端总列数。
  rows: number; // 标签栏以下的内容行数，用于铺满遮罩。
  windowRows: number; // 会话窗口行数；浮层不越出它。
  theme: TuiTheme | undefined; // 当前主题；缺省用默认主题。
  anchorColumn: number; // 溢出入口起始列（1-based）；下拉列表右对齐到这里，0 表示没有入口。
  hoveredId?: string; // 指针悬停的下拉行对应的标签 id；只有 tab-list 使用。
};

/**
 * 按快照渲染标签浮层；会话窗口没有高度时返回 null（浮层无处安放）。
 */
export function renderTabOverlay(state: TabOverlayRenderState, options: TabOverlayOptions): TabOverlayRender | null {
  if (options.windowRows <= 0) {
    return null;
  }

  return state.kind === 'tab-list'
    ? renderTabList(state.items, state.selectedIndex, state.hoveredId, options)
    : renderCloseConfirm(state, options);
}

/**
 * 溢出列表：贴着 `⋯` 入口右对齐的下拉菜单。
 *
 * 宽度取「安全渲染宽度减去两侧各一列」与上限的较小值；放不下时整体不画，
 * 让调用方退回「没有浮层」而不是画一个被裁掉一半的菜单。
 */
function renderTabList(items: TabBarItem[], selectedIndex: number, hoveredId: string | undefined, options: TabOverlayOptions): TabOverlayRender | null {
  const theme = resolveFooterTheme(options.theme);
  const safe = safeRenderWidth(options.columns);
  const hasHeader = options.windowRows >= 3;
  const paddingRows = options.windowRows >= LIST_PADDING_MIN_ROWS ? 1 : 0;
  const chrome = (hasHeader ? 1 : 0) + 2 * paddingRows;
  const visibleRows = Math.max(1, Math.min(options.windowRows - chrome, MAX_LIST_ROWS, items.length));
  const selected = Math.max(0, Math.min(selectedIndex, items.length - 1));
  // 悬停行优先于滚轮焦点：鼠标划过哪一行，那行就是「当前项」，两处高亮不会同时存在。
  const hoveredIndex = hoveredId === undefined ? -1 : items.findIndex((item) => item.id === hoveredId);
  const current = hoveredIndex >= 0 ? hoveredIndex : selected;
  const start = Math.max(0, Math.min(current - visibleRows + 1, items.length - visibleRows));
  const visibleItems = items.slice(start, start + visibleRows);
  // 卡片宽度与 demo 一致：安全渲染宽度留出两侧各一列后收敛到 48。
  // 真正决定「只遮住自己这一块」的是菜单形态（列区间覆盖），不是把卡片缩小。
  const boxWidth = Math.min(safe - 2, MAX_LIST_WIDTH);

  if (boxWidth < MIN_LIST_WIDTH) {
    return null;
  }

  const background = theme.colors.codeBackground;
  const inset = ' '.repeat(BOX_GUTTER);
  const innerWidth = Math.max(1, boxWidth - 2 * BOX_GUTTER);
  const lines: string[] = [];
  const rows: Array<{ item: TabBarItem; row: number }> = [];
  const paintRow = (content: string, fill = background) => `${colorBackground(background, inset)}${colorBackground(fill, padVisibleText(content, innerWidth))}${colorBackground(background, inset)}`;

  if (paddingRows > 0) {
    lines.push(paintRow(''));
  }

  if (hasHeader) {
    const page = `${current + 1}/${items.length}`;
    const title = '会话标签';
    const gap = Math.max(0, innerWidth - displayWidth(title) - displayWidth(page));
    lines.push(paintRow(ansi.bold(tokenText(theme, 'muted', `${title}${' '.repeat(gap)}${page}`))));
  }

  for (const item of visibleItems) {
    const itemIndex = start + rows.length;
    const focused = itemIndex === current;
    const marker = focused ? '› ' : '  ';
    const badge = item.active ? ' ✓' : item.waiting ? ' ●' : '';
    const labelWidth = Math.max(1, innerWidth - displayWidth(marker) - displayWidth(badge));
    const label = padVisibleText(clampPlainText(item.title, labelWidth), labelWidth);
    const tone: Parameters<typeof tokenText>[1] = item.active ? 'accent' : item.running || item.unread ? 'text' : 'muted';
    const content = `${tokenText(theme, 'accent', marker)}${tokenText(theme, tone, label)}${tokenText(theme, item.waiting ? 'warning' : 'success', badge)}`;
    lines.push(paintRow(content, focused ? theme.colors.selectionBackground : background));
    rows.push({ item, row: lines.length - 1 });
  }

  if (paddingRows > 0) {
    lines.push(paintRow(''));
  }

  // 右边缘对齐溢出入口：菜单从入口所在位置向左展开，视觉上像它自己掉出来的。
  const anchorEnd = options.anchorColumn > 0
    ? options.anchorColumn + LIST_ENTRY_COLUMNS - 1
    : safe;
  const columnStart = Math.max(1, Math.min(anchorEnd - boxWidth + 1, safe - boxWidth + 1));
  const regions: PointerRegion[] = [maskRegion(options.rows, options.columns)];

  for (const { item, row } of rows) {
    regions.push({
      kind: 'click',
      space: 'screen',
      owner: TAB_BAR_OWNER,
      // 下拉行用独立动作：它的 hover 身份不能与标签槽位相同，否则划过菜单行会点亮上方标签。
      target: { kind: 'tab', action: 'menu-row', id: item.id },
      rowStart: row + 1,
      rowEnd: row + 1,
      columnStart,
      columnEnd: columnStart + boxWidth - 1,
      hover: 'highlight'
    });
  }

  // 列表溢出时发布滚轮区域：控制器只按滚轮移动焦点，菜单行本身不滚动。
  // 覆盖整个菜单矩形，避免鼠标必须正好压在某一项上才生效。
  if (items.length > visibleItems.length) {
    regions.push({
      kind: 'wheel',
      space: 'screen',
      owner: TAB_BAR_OWNER,
      target: {pane: 'popover'},
      rowStart: 1,
      rowEnd: lines.length,
      columnStart,
      columnEnd: columnStart + boxWidth - 1
    });
  }

  // 下拉菜单是接管焦点的浮层：卡片只占自身列区间，左侧会话文字照常保留。
  return {
    overlay: { topRow: 0, columnStart, lines, takesFocus: true, dimsTranscript: false },
    regions
  };
}

/** 关闭确认：会话窗口底部的通栏三行，按钮行贴在窗口末尾。 */
function renderCloseConfirm(
  state: Extract<TabOverlayRenderState, { kind: 'close-confirm' }>,
  options: TabOverlayOptions
): TabOverlayRender {
  const theme = resolveFooterTheme(options.theme);
  const width = safeRenderWidth(options.columns);
  const background = theme.colors.codeBackground;
  const fill = (content: string, tone?: Parameters<typeof tokenText>[1]) => colorBackground(
    background,
    padVisibleText(tone ? tokenText(theme, tone, content) : content, width)
  );
  const title = clampPlainText(`关闭「${collapseToSingleLine(sanitizeTerminalText(state.title))}」？`, width - 1);
  const reason = clampPlainText(collapseToSingleLine(sanitizeTerminalText(state.reason)), width - 1);
  // 两个按钮都只做前景强调（与状态栏控件一致），不铺底色，避免看起来像标签 chip。
  const cancelTone = state.hoveredAction === 'cancel-close' ? 'white' : 'text';
  const confirmTone = state.hoveredAction === 'confirm-close' ? 'danger' : 'muted';
  const cancel = colorBackground(background, tokenText(theme, cancelTone, CANCEL_LABEL));
  const confirm = colorBackground(background, tokenText(theme, confirmTone, CONFIRM_LABEL));
  // 按钮行放不下时退回单行紧凑提示：宁可在极窄终端丢掉两个可点区域，
  // 也不能画出一行越过安全宽度的文本（padVisibleText 只补不截）。
  const buttonsFit = 1 + displayWidth(CANCEL_LABEL) + displayWidth(CONFIRM_LABEL) <= width;
  const buttonText = buttonsFit
    ? ` ${cancel}${confirm}`
    : tokenText(theme, 'muted', clampPlainText('取消 / 关闭', width));
  const lines = [
    fill(' ' + ansi.bold(tokenText(theme, 'text', title))),
    fill(' ' + tokenText(theme, 'warning', reason)),
    fill(buttonText)
  ];
  // 窗口太矮时保留按钮行：确认语义比原因说明更重要。
  const visible = lines.length > options.windowRows ? lines.slice(lines.length - options.windowRows) : lines;
  const topRow = Math.max(0, options.windowRows - visible.length);
  const buttonRow = topRow + visible.length;
  const cancelStart = 2;
  const confirmStart = cancelStart + displayWidth(CANCEL_LABEL);
  const regions: PointerRegion[] = [maskRegion(options.rows, options.columns)];

  if (buttonsFit) {
    regions.push(
      {
        kind: 'click',
        space: 'screen',
        owner: TAB_BAR_OWNER,
        target: { kind: 'tab', action: 'cancel-close' },
        rowStart: buttonRow,
        rowEnd: buttonRow,
        columnStart: cancelStart,
        columnEnd: cancelStart + displayWidth(CANCEL_LABEL) - 1,
        hover: 'highlight'
      },
      {
        kind: 'click',
        space: 'screen',
        owner: TAB_BAR_OWNER,
        target: { kind: 'tab', action: 'confirm-close' },
        rowStart: buttonRow,
        rowEnd: buttonRow,
        columnStart: confirmStart,
        columnEnd: confirmStart + displayWidth(CONFIRM_LABEL) - 1,
        hover: 'highlight'
      }
    );
  }

  // 确认条补齐到安全渲染宽度并贴住窗口底部，接管焦点但不压暗会话。
  return {
    overlay: { topRow, columnStart: 1, lines: visible, takesFocus: true, dimsTranscript: false },
    regions
  };
}

/** 遮罩：覆盖标签栏以下的整个内容区，点击即取消；标签栏自身的区域不受影响。 */
function maskRegion(rows: number, columns: number): PointerRegion {
  return {
    kind: 'click',
    space: 'screen',
    owner: TAB_BAR_OWNER,
    target: { kind: 'tab', action: 'dismiss' },
    rowStart: 1,
    rowEnd: Math.max(1, rows),
    columnStart: 1,
    columnEnd: Math.max(1, columns)
  };
}
