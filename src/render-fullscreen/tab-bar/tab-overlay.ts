/**
 * 标签浮层：溢出列表与关闭确认。
 *
 * 两个浮层都不压暗会话，也都不碰标签栏首行，因此打开时首行仍然可见可点：
 * 溢出列表是贴着 `⋯` 入口右对齐的下拉菜单（只覆盖右侧列区间，左侧会话原样保留），
 * 关闭确认是贴着目标标签 `×` 右沿、从首行向下展开的卡片（逐条风险原因 + 两个按钮）。
 * 两者都发布鼠标区域；关闭确认另有键盘焦点，焦点与悬停是两份彼此独立的强调来源。
 */
import * as ansi from '../../terminal/ansi';
import { sanitizeTerminalText } from '../../terminal/control-chars';
import { clampPlainText, padVisibleText } from '../../render/footer/text';
import { collapseToSingleLine, displayWidth, safeRenderWidth } from '../../render/layout';
import { colorBackground, resolveFooterTheme, tokenText } from '../../render/colors';

import type { FooterTheme, TuiTheme } from '../../render/colors';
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
/** 关闭确认卡片的宽度上限：与溢出列表一样收敛到固定一档，标签槽位变化不会让卡片忽宽忽窄。 */
const MAX_CONFIRM_WIDTH = 36;
/** 关闭确认最多列出的风险条目数；更多条目只在末条补省略标记，不增加行数。 */
const MAX_CONFIRM_REASONS = 3;
/** 风险原因的左侧缩进（显示列）：与卡片内其它内容形成一条统一的文字基线。 */
const CONFIRM_REASON_INSET = 3;
/** 两个按钮之间的最大间距；卡片更窄时先压缩这里，再压缩两侧留白。 */
const MAX_BUTTON_GAP = 4;
/** 卡片内容块的左右留白：按钮行与风险文本共用，比 demo 的居中留白更收。 */
const CARD_PAD = 2;
/** 按钮文案；标记与尾部空格由渲染时补齐，因此焦点切换不会让按钮宽度跳动。 */
const CANCEL_LABEL = '取消';
const CONFIRM_LABEL = '关闭';

/** 焦点条口径：与状态栏菜单、通知卡片共用同一份主题 token，未配置时退回项目既有的 `▌`。 */
function resolveFocusBar(theme: FooterTheme): string {
  return displayWidth(theme.focusBar) > 0 ? theme.focusBar : '▌';
}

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
  closeAnchorColumn: number; // 目标标签关闭按钮右沿列（1-based）；关闭确认右对齐到这里，0 表示该帧没有关闭位。
  hoveredId?: string; // 指针悬停的下拉行对应的标签 id；只有 tab-list 使用。
};

/** 关闭确认的单个按钮；宽度含前置空列、焦点标记与尾部空格，与是否聚焦无关。 */
type CloseConfirmButton = {
  action: 'cancel-close' | 'confirm-close'; // 按钮对应的浮层动作。
  label: string; // 按钮文案。
  tone: 'text' | 'danger'; // 基础前景语义；危险项被强调时转白。
  width: number; // 显示列数，焦点切换不会让按钮行横向位移。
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
  // 非焦点行留出与焦点条同样宽的空位，焦点移动不会推动行内文本。
  const bar = resolveFocusBar(theme);
  const markerWidth = displayWidth(bar) + 1;
  const blankMarker = ' '.repeat(markerWidth);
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
    const marker = focused ? `${bar} ` : blankMarker;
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

  // 下拉菜单是接管焦点的浮层：卡片只占自身列区间，两侧会话文字照常保留，
  // 但整段会话前景压暗，让菜单从背景里浮出来。
  return {
    overlay: { topRow: 0, columnStart, lines, takesFocus: true, dimsTranscript: true },
    regions
  };
}

/**
 * 关闭确认：贴住目标标签关闭按钮右沿的卡片。
 *
 * 卡片从标签栏下方首行向下展开、只覆盖自身列区间，因此左右两侧的会话片段照常可见，
 * 会话前景则整体压暗，把注意力收到确认卡片上。风险原因逐条一行，按钮行始终保留：
 * 窗口变矮时先丢留白与分隔行，再丢靠后的原因，因为确认语义比说明更重要。
 */
function renderCloseConfirm(
  state: Extract<TabOverlayRenderState, { kind: 'close-confirm' }>,
  options: TabOverlayOptions
): TabOverlayRender {
  const theme = resolveFooterTheme(options.theme);
  const safe = safeRenderWidth(options.columns);
  const background = theme.colors.codeBackground;
  const mask = maskRegion(options.rows, options.columns);
  // 按钮宽度只由文案决定（前置空列 + 标记位 + 标签 + 尾随空格），
  // 两种状态切换不会让按钮行位移。
  const bar = resolveFocusBar(theme);
  const markerWidth = displayWidth(bar) + 1;
  const blankMarker = ' '.repeat(markerWidth);
  const buttons: CloseConfirmButton[] = [
    { action: 'cancel-close', label: CANCEL_LABEL, tone: 'text', width: displayWidth(CANCEL_LABEL) + markerWidth + 2 },
    { action: 'confirm-close', label: CONFIRM_LABEL, tone: 'danger', width: displayWidth(CONFIRM_LABEL) + markerWidth + 2 }
  ];
  const buttonWidth = buttons.reduce((sum, button) => sum + button.width, 0);
  const reasons = state.reasons.map((reason) => collapseToSingleLine(sanitizeTerminalText(reason)));
  // 降级顺序是「留白先让位、原因后让位」：按钮行永远保留，至少留一条原因。
  const reasonCount = Math.min(MAX_CONFIRM_REASONS, reasons.length, Math.max(0, options.windowRows - 1));
  const shownReasons = reasons.slice(0, reasonCount);
  const truncated = shownReasons.length < reasons.length;
  const reasonTexts = shownReasons.map((reason, index) => index === shownReasons.length - 1 && truncated ? `${reason}…` : reason);
  // 卡片宽度贴合内容：按钮行是下限，最长的一条风险文本是上限，两侧只留 CARD_PAD。
  const contentWidth = Math.max(
    buttonWidth + MAX_BUTTON_GAP + 2 * CARD_PAD,
    ...reasonTexts.map((text) => CONFIRM_REASON_INSET + displayWidth(text) + CARD_PAD)
  );
  const cardWidth = Math.min(safe - 2, MAX_CONFIRM_WIDTH, contentWidth);
  const gap = Math.min(MAX_BUTTON_GAP, cardWidth - buttonWidth);

  // 卡片装不下按钮行时只保留遮罩：画面与命中区仍然一致，Esc 与点击卡片外都能取消。
  if (gap < 1) {
    return {
      overlay: { topRow: 0, columnStart: 1, lines: [], takesFocus: true, dimsTranscript: true },
      regions: [mask]
    };
  }

  // 右边缘对齐目标标签的关闭按钮，向左展开；该帧没有关闭位时退回右侧安全边界。
  const anchorEnd = options.closeAnchorColumn > 0 ? options.closeAnchorColumn : safe;
  const columnStart = Math.max(1, Math.min(anchorEnd - cardWidth + 1, safe - cardWidth + 1));
  const blank = (count: number) => colorBackground(background, ' '.repeat(Math.max(0, count)));
  // 留白与分隔行按 demo 的阈值出现：底部留白最晚加入，窗口变矮时最先失去它。
  const hasSeparator = reasonCount > 0 && options.windowRows >= reasonCount + 2;
  const hasTop = options.windowRows >= reasonCount + 2 + Number(hasSeparator);
  const hasBottom = options.windowRows >= reasonCount + 3 + Number(hasSeparator);
  const lines = hasTop ? [blank(cardWidth)] : [];

  // 被额度或行数裁掉时只在末条补省略标记，绝不增加第 4 行原因。
  for (const reason of reasonTexts) {
    // 卡片本身不贴终端右边界，因此把 clampPlainText 为末列保留的那一列还回来，
    // 否则最长的一条原因会白白丢掉最后一个字。
    const text = clampPlainText(reason, cardWidth - CONFIRM_REASON_INSET - CARD_PAD + 1);
    lines.push(colorBackground(background, padVisibleText(
      `${' '.repeat(CONFIRM_REASON_INSET)}${tokenText(theme, 'warning', text)}`,
      cardWidth
    )));
  }

  if (hasSeparator) {
    lines.push(blank(cardWidth));
  }

  // 按钮行整行居中：两侧留白先摊平分不到 1 列的余量。
  const inset = Math.max(0, Math.floor((cardWidth - buttonWidth - gap) / 2));
  const buttonRow = lines.length + 1;
  const regions: PointerRegion[] = [mask];
  let cursor = columnStart + inset;

  lines.push(`${blank(inset)}${buttons.map((button) => paintButton(button)).join(blank(gap))}${blank(cardWidth - inset - buttonWidth - gap)}`);

  for (const button of buttons) {
    regions.push({
      kind: 'click',
      space: 'screen',
      owner: TAB_BAR_OWNER,
      target: { kind: 'tab', action: button.action },
      rowStart: buttonRow,
      rowEnd: buttonRow,
      columnStart: cursor,
      columnEnd: cursor + button.width - 1,
      hover: 'highlight'
    });
    cursor += button.width + gap;
  }

  if (hasBottom) {
    lines.push(blank(cardWidth));
  }

  // 卡片贴住标签栏下方首行，接管焦点并压暗会话前景。
  return {
    overlay: { topRow: 0, columnStart, lines, takesFocus: true, dimsTranscript: true },
    regions
  };

  /** 按钮三态：键盘焦点 > 指针悬停 > 基础前景色；危险项被强调时文字转白。 */
  function paintButton(button: CloseConfirmButton): string {
    const focused = state.focusedAction === button.action;
    const hovered = state.hoveredAction === button.action;
    const labelTone = button.tone === 'danger'
      ? (focused || hovered ? 'white' : 'danger')
      : focused ? 'accentStrong' : 'text';
    // 危险项的标记始终用危险色，焦点只强化标签文字本身。
    const markerTone = button.tone === 'danger' ? 'danger' : labelTone;
    const fill = focused ? theme.colors.selectionBackground : hovered ? theme.colors.rail : background;
    const marker = focused ? `${tokenText(theme, markerTone, bar)} ` : blankMarker;
    const content = `${marker}${tokenText(theme, labelTone, `${button.label} `)}`;

    // 前置空列留在卡片底色上：色块从焦点条本身开始，不会越过前缀向左多出一格。
    return `${blank(1)}${colorBackground(fill, focused ? ansi.bold(content) : content)}`;
  }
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
