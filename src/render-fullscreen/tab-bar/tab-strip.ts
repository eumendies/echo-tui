/**
 * 标签栏首行的布局、绘制与命中区域。
 *
 * 槽位等宽且只按活动标签移动窗口：标签数量变化不会让整行左右抖动，
 * 标题也只在槽位内裁剪。只有标签与入口自身占用底色，行尾保持终端默认底色，
 * 因此这一行读起来是一组 chip，而不是一条铺满的安全宽度色带。
 * 槽位从整帧第 1 列开始，没有行首留白；与 `+` / `⋯` 之间只隔一个空格。
 *
 * 底色分三档：活动标签点亮一档并偏主题强调色，运行中标签用常规局部底色，空闲标签凹陷一档；
 * hover 对每个标签都生效。相邻两档至少相差一个色阶步长，色相负责区分活动与运行中。
 * 运行中标签的亮带只改背景色，文本与列宽保持稳定，因此同一行的增量重绘不会横向位移。
 * 运行状态只用前景色表达，不占列：等待确认、运行中、未读各有自己的色，槽位宽度与标题
 * 宽度因此不随状态变化，也不需要为一个状态列做降级。
 */
import * as ansi from '../../terminal/ansi';
import { sanitizeTerminalText } from '../../terminal/control-chars';
import { clampPlainText, padVisibleText } from '../../render/footer/text';
import { charWidth, collapseToSingleLine, safeRenderWidth, splitGraphemes } from '../../render/layout';
import { colorBackground, colorToRgb, mixRgb, resolveFooterTheme, tokenText } from '../../render/colors';

import type { FooterTheme, RgbColor, ThemeColor, TuiTheme } from '../../render/colors';
import type { PointerRegion, TabPointerAction } from '../../types/pointer';
import type { TabBarItem, TabBarRenderState } from '../../types/tabs';

/** 标签栏区域的指针 owner；浮层与条带共用，注销时一次摘干净。 */
export const TAB_BAR_OWNER = 'tab-bar';

/** 单个槽位的最小与最大显示列；两者共同决定一行最多能放几个标签。 */
const MIN_SLOT_COLUMNS = 18;
const MAX_SLOT_COLUMNS = 26;
/** 关闭按钮固定占三列（`×` 与两个空格），活动标签的关闭区域落在槽位末尾。 */
const CLOSE_COLUMNS = 3;
/** 低于这个槽宽就不再画关闭位：标题永远优先。 */
const MIN_SLOT_WITH_CLOSE = 6;
/** 连「前导空格 + 一个字符」都放不下时整条槽位让位给溢出入口。 */
const MIN_DRAWABLE_SLOT = 3;
/** 新建与溢出入口的固定占用：` + ` 与 ` ⋯ `。 */
const NEW_ENTRY = ' + ';
const LIST_ENTRY = ' ⋯ ';
/** 溢出入口的显示列数；浮层以下拉形式右对齐到它。 */
export const LIST_ENTRY_COLUMNS = 3;
/** 亮带节奏：亮带从中心向外扩散，随后静默一段；步进由共享 activity tick 推进。 */
const SHIMMER_ACTIVE_STEPS = 12;
const SHIMMER_PAUSE_STEPS = 4;
const SHIMMER_RAMP_STEPS = 3;
const SHIMMER_FEATHER = 2.8;
/** 亮带端点向正文色混合的比例、以及强度上限；两者一起决定亮带的中性灰观感。 */
const SHIMMER_TINT_MIX = 0.34;
const SHIMMER_TINT_STRENGTH = 0.72;
/** 底色每档的位移量：256 色主题走索引，RGB 色板（浅色主题）走每通道增量。 */
const TIER_INDEX_STEP = 2;
const TIER_RGB_STEP = 20;
/** 活动标签点亮后向主题强调色混合的比例；色相是它与「运行中」之间的主要区分信号。 */
const ACTIVE_ACCENT_MIX = 0.14;
/** hover 底色向主题分隔线色混合的比例；混不出差异时退回向正文色提亮。 */
const HOVER_MIX = 0.65;
const HOVER_MIN_DISTANCE = 8;
const HOVER_FALLBACK_MIX = 0.14;

export type TabStripRender = {
  line: string; // 整行渲染结果；显示宽度不超过安全列数，行尾不补齐底色。
  regions: PointerRegion[]; // 屏幕绝对区域；行恒为整帧首行。
  visibleStart: number; // 当前窗口在标签集合中的起始下标。
  visibleCount: number; // 当前窗口内的标签数。
  listColumn: number; // 溢出入口的起始列（1-based）；浮层用它右对齐，0 表示没有入口。
};

/** 解析后的 hover 目标：动作与标签身份分开，供渲染层逐槽位比对。 */
export type TabHoverTarget = {
  action: TabPointerAction; // 被悬停的标签栏动作（激活、关闭、入口或下拉行）。
  id: string; // 目标标签身份；入口类动作没有 id，解析结果为空串。
};

/** 槽位窗口：等宽槽位数量、宽度与窗口起点。 */
type StripLayout = {
  slotCount: number; // 本帧可见槽位数。
  slotWidth: number; // 单个槽位显示列。
  start: number; // 窗口首项在标签集合中的下标。
  withNew: boolean; // 是否放得下新建入口；放不下时整行只留溢出入口。
};

/** 三档标签底色；键名对应标签状态，与槽位绘制一一对应。 */
type TabTierColors = {
  active: ThemeColor; // 当前标签：最亮的一档。
  running: ThemeColor; // 后台运行中：层次居中。
  idle: ThemeColor; // 空闲：最暗的一档。
};

/** 槽位内的着色片段；亮带按片段内每个字符的显示列推进。 */
type SlotSegment = {
  text: string; // 已裁剪与补齐的可见文本。
  tone: keyof FooterTheme['colors']; // 前景语义色。
  bold: boolean; // 是否加粗（仅活动标签标题）。
};

/**
 * 渲染标签栏。
 *
 * 先按可用宽度决定槽位窗口，再逐槽位写「标题 + 关闭位」，
 * 最后补上新建与溢出入口。降级顺序固定为：压缩标题 → 收起关闭位；
 * 新建与溢出入口只要放得下就始终保留，因为它们是鼠标下唯一的新建与切换路径。
 */
export function renderTabStrip(state: TabBarRenderState, columns: number, themeInput: TuiTheme | undefined): TabStripRender {
  const theme = resolveFooterTheme(themeInput);
  const safe = safeRenderWidth(columns);
  const regions: PointerRegion[] = [];
  // hover 身份整帧只解析一次：下面每个槽位、每个入口都要问「我是否被悬停」。
  const hover = parseTabHoverTarget(state.hoveredRegionId);

  if (safe < LIST_ENTRY.length || state.items.length === 0) {
    return { line: '', regions, visibleStart: 0, visibleCount: 0, listColumn: 0 };
  }

  const items = state.items.map((item) => ({
    ...item,
    title: collapseToSingleLine(sanitizeTerminalText(item.title))
  }));
  const layout = resolveStripLayout(items, safe);
  const base = theme.colors.codeBackground;
  const baseRgb = colorToRgb(base);
  const tiers = tierBackgrounds(base, colorToRgb(theme.colors.accent));
  const hoverRgb = hoverBackground(baseRgb, colorToRgb(theme.colors.rail), colorToRgb(theme.colors.text));
  const sweepRgb = mixRgb(baseRgb, colorToRgb(theme.colors.text), SHIMMER_TINT_MIX);
  // 槽位从第 1 列开始：标签栏不设行首留白，与 footer 边框、会话行同样贴左。
  const parts: string[] = [];
  let column = 1;
  const visible = layout.slotWidth > 0
    ? items.slice(layout.start, layout.start + Math.min(layout.slotCount, items.length - layout.start))
    : [];

  for (const item of visible) {
    const slotStart = column;
    const closeColumns = layout.slotWidth >= MIN_SLOT_WITH_CLOSE ? CLOSE_COLUMNS : 0;
    const nameWidth = Math.max(1, layout.slotWidth - 1 - closeColumns);
    const name = padVisibleText(clampPlainText(item.title, nameWidth), nameWidth);
    const hovered = matchesHover(hover, 'activate', item.id);
    // 三档底色按优先级取：hover 覆盖一切，其次活动（点亮+强调色）、运行中（常规）、空闲（凹陷）。
    const background: ThemeColor = hovered
      ? { kind: 'rgb', value: hoverRgb }
      : item.active ? tiers.active
      : item.running ? tiers.running
      : tiers.idle;
    // 状态只由前景色承载，因此是一条单选链：活动 > 等待确认 > 运行中 > 未读 > 悬停 > 空闲。
    // 等待确认排在运行中之前：同一个标签既在跑又在等你回答时，需要你动手的那个更紧急。
    const tone: keyof FooterTheme['colors'] = item.active
      ? 'accent'
      : item.waiting ? 'warning' : item.running ? 'text' : item.unread ? 'success' : hovered ? 'white' : 'muted';
    const segments: SlotSegment[] = [{ text: ` ${name}`, tone, bold: item.active }];

    if (closeColumns > 0) {
      // 关闭位始终保留：非活动标签的这三列仍属于标签本体的点击区域。
      const closeTone: keyof FooterTheme['colors'] = matchesHover(hover, 'close', item.id) ? 'text' : 'muted';
      segments.push({ text: item.active ? `×${' '.repeat(CLOSE_COLUMNS - 1)}` : ' '.repeat(CLOSE_COLUMNS), tone: closeTone, bold: false });
    }

    parts.push(paintSlot(segments, background, item.running, state.shimmerStep, layout.slotWidth));
    column += layout.slotWidth;

    regions.push(clickRegion('activate', slotStart, slotStart + layout.slotWidth - 1, item.id));
    if (closeColumns > 0 && item.active) {
      // 后写者在上：关闭按钮压在标签本体之上，点击边界不重叠。
      regions.push(clickRegion('close', slotStart + layout.slotWidth - closeColumns, slotStart + layout.slotWidth - 1, item.id));
    }
  }

  if (layout.withNew) {
    parts.push(' ');
    column += 1;
    const newHovered = matchesHover(hover, 'new');
    parts.push(paintEntry(NEW_ENTRY, 'accent', newHovered));
    regions.push(clickRegion('new', column, column + NEW_ENTRY.length - 1));
    column += NEW_ENTRY.length;
  }

  const hasHidden = items.length > layout.start + visible.length;
  const listHovered = matchesHover(hover, 'list');
  const listColumn = column;
  // 有隐藏标签或列表正打开时入口保持强调色：它是「还有东西可看」的唯一提示。
  parts.push(paintEntry(LIST_ENTRY, hasHidden || state.listOpen === true ? 'accent' : 'muted', listHovered));
  regions.push(clickRegion('list', column, column + LIST_ENTRY.length - 1));

  return {
    line: parts.join(''),
    regions,
    visibleStart: layout.start,
    visibleCount: visible.length,
    listColumn
  };

  /**
   * 槽位着色：运行中按显示列取亮带强度，其余整段一次上色。
   *
   * 亮带覆盖整个槽位（含状态标记与关闭位），否则运行中标签右侧会留下一条不动的边。
   */
  function paintSlot(segments: SlotSegment[], background: ThemeColor, sweeping: boolean, step: number, slotWidth: number): string {
    const backgroundRgb = colorToRgb(background);
    let column = 0;

    return segments.map((segment) => splitGraphemes(segment.text).map((cell) => {
      const width = charWidth(cell);
      const strength = sweeping ? sweepStrength(step, column, width, slotWidth) : 0;
      column += width;
      const tint = strength > 0 ? mixRgb(backgroundRgb, sweepRgb, SHIMMER_TINT_STRENGTH * strength) : null;
      const painted = tokenText(theme, segment.tone, cell);
      return colorBackground(tint ? { kind: 'rgb', value: tint } : background, segment.bold ? ansi.bold(painted) : painted);
    }).join('')).join('');
  }

  function clickRegion(action: TabPointerAction, start: number, end: number, id?: string): PointerRegion {
    return {
      kind: 'click',
      space: 'screen',
      owner: TAB_BAR_OWNER,
      target: id === undefined ? { kind: 'tab', action } : { kind: 'tab', action, id },
      rowStart: 1,
      rowEnd: 1,
      columnStart: start,
      columnEnd: end,
      hover: 'highlight'
    };
  }

  /**
   * 入口文本：始终贴在终端默认底色上（与 demo 一致，入口不参与 chip 层次），
   * 悬停只把前景色提到 `white`，与状态栏里 model / effort 的悬停效果一致，
   * 不再铺底色——否则入口会看起来像一个标签 chip。
   */
  function paintEntry(text: string, tone: keyof FooterTheme['colors'], hovered: boolean): string {
    return tokenText(theme, hovered ? 'white' : tone, text);
  }
}

/**
 * 把指针 hover 身份拆回「动作 + 标签 id」。
 *
 * 身份格式由 `createPointerRegionKey` 统一派生；标签栏与标签浮层共用同一个 owner，
 * 因此下拉行必须用独立动作（`menu-row`）才能和槽位区分开，否则划过菜单行会把上面
 * 的标签 chip 点亮。非标签栏身份返回 null。
 */
export function parseTabHoverTarget(hoveredRegionId: string | undefined): TabHoverTarget | null {
  if (!hoveredRegionId) {
    return null;
  }

  const parts = hoveredRegionId.split(':');

  return parts.length === 4 && parts[0] === TAB_BAR_OWNER && parts[1] === 'tab'
    ? { action: parts[2] as TabPointerAction, id: parts[3] }
    : null;
}

/** 当前 hover 是否命中某个标签栏语义目标；解析结果由调用方整帧复用。 */
function matchesHover(hover: TabHoverTarget | null, action: TabPointerAction, id?: string): boolean {
  return hover !== null && hover.action === action && hover.id === (id || '');
}

/**
 * 按可用宽度推导槽位窗口。
 *
 * 入口列先被预留，剩余宽度均分给槽位：放得下最小槽位时最多显示若干个，
 * 放不下时只留活动标签并把标题压到剩余列数。槽位宽度低于可绘制下限时整条收起，
 * 此时整行只剩溢出入口，帧仍然合法。
 */
function resolveStripLayout(items: TabBarItem[], safe: number): StripLayout {
  const activeIndex = Math.max(0, items.findIndex((item) => item.active));
  const withNew = safe >= NEW_ENTRY.length + LIST_ENTRY.length + 1;
  const entryColumns = withNew ? NEW_ENTRY.length + LIST_ENTRY.length + 1 : LIST_ENTRY.length;
  const budget = safe - entryColumns;
  const slotCount = Math.min(items.length, Math.max(1, Math.floor(budget / MIN_SLOT_COLUMNS)));
  const slotWidth = Math.min(MAX_SLOT_COLUMNS, Math.floor(budget / slotCount));

  return {
    slotCount,
    slotWidth: slotWidth >= MIN_DRAWABLE_SLOT ? slotWidth : 0,
    start: windowStart(activeIndex, slotCount, items.length),
    withNew
  };
}

/** 活动标签离开可见窗口时才移动窗口：停在最右端时新标签自然可见。 */
function windowStart(activeIndex: number, slotCount: number, total: number): number {
  return Math.max(0, Math.min(activeIndex - slotCount + 1, total - slotCount));
}

/**
 * 亮带强度：以槽位中心为原点向两侧扩散的余弦带，暂停段恒为 0。
 *
 * 宽字符按自身覆盖的显示列取平均，避免宽字被拆成两半亮度；
 * 前若干帧整体渐入，避免每轮从满强度突然出现。
 */
function sweepStrength(step: number, column: number, width: number, slotWidth: number): number {
  const phase = step % (SHIMMER_ACTIVE_STEPS + SHIMMER_PAUSE_STEPS);

  if (phase >= SHIMMER_ACTIVE_STEPS) {
    return 0;
  }

  const center = slotWidth / 2;
  const radius = phase * (center - 0.5 + SHIMMER_FEATHER) / (SHIMMER_ACTIVE_STEPS - 1);
  let sum = 0;

  for (let index = 0; index < width; index += 1) {
    const distance = Math.abs(Math.abs(column + index + 0.5 - center) - radius);
    if (distance < SHIMMER_FEATHER) {
      sum += (1 + Math.cos(Math.PI * distance / SHIMMER_FEATHER)) / 2;
    }
  }

  return (sum / width) * (0.45 + 0.55 * Math.min(phase / SHIMMER_RAMP_STEPS, 1));
}

/**
 * 按档位调整标签局部底色：正数点亮、负数凹陷，0 即主题局部底色本身。
 *
 * 两种色板口径不同但每档视觉重量一致：256 色主题移动索引（灰阶步长固定 10/255），
 * RGB 色板移动每通道固定增量。零星 256 色主题的局部底色落在色块区而非灰阶区，
 * 索引位移仍保持同一档的观感，因此不需要额外的色板判别。
 */
function tierBackground(color: ThemeColor, tiers: number): ThemeColor {
  if (color.kind === 'ansi256') {
    return { kind: 'ansi256', ansi256: Math.min(255, Math.max(0, color.ansi256 + tiers * TIER_INDEX_STEP)) };
  }

  const delta = tiers * TIER_RGB_STEP;
  const value = color.value.map((channel) => Math.min(255, Math.max(0, channel + delta))) as unknown as RgbColor;
  return { kind: 'rgb', value };
}

/**
 * 三档标签底色，按「活动最亮、运行中居中、空闲最暗」排布。
 *
 * 深色底色上方还有提亮余量：活动档点亮一档并向强调色混合，色相是它与运行中之间的
 * 主要区分信号，运行中保持主题局部底色。
 * 浅色底色上方余量不足一档，提亮会被着色抵消、活动档与空闲档的亮度贴在一起，
 * 因此三档整体下移：活动档就是局部底色本身，靠下面两档变暗读出层次。
 */
function tierBackgrounds(base: ThemeColor, accent: RgbColor): TabTierColors {
  const baseRgb = colorToRgb(base);

  if (255 - Math.max(...baseRgb) < TIER_RGB_STEP) {
    return {
      active: base,
      running: tierBackground(base, -1),
      idle: tierBackground(base, -2)
    };
  }

  const tinted = mixRgb(baseRgb, accent, ACTIVE_ACCENT_MIX);
  return {
    active: {
      kind: 'rgb',
      value: tinted.map((channel) => Math.min(255, channel + TIER_RGB_STEP)) as unknown as RgbColor
    },
    running: base,
    idle: tierBackground(base, -1)
  };
}

/** 悬停底色：向主题分隔线色偏冷；少数主题两色相同，退回向正文色提亮一档。 */
function hoverBackground(base: RgbColor, rail: RgbColor, text: RgbColor): RgbColor {
  const cool = mixRgb(base, rail, HOVER_MIX);
  const distance = Math.max(...cool.map((channel, index) => Math.abs(channel - base[index])));

  return distance < HOVER_MIN_DISTANCE ? mixRgb(base, text, HOVER_FALLBACK_MIX) : cool;
}
