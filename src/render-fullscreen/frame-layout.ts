import { calculateFooterMaxLines, stampFooterRegions } from '../render/footer-layout-utils';
import { renderPendingAssistantLines } from '../render/blocks/pending-preview-renderer';
import * as ansi from '../terminal/ansi';
import { renderFullscreenFooterSurface } from './footer/surface';
import { renderFrameOverlay, sessionPopoverTakesFocus } from './overlay';
import { renderPageSurface } from './pages';
import { renderTabStrip } from './tab-bar/tab-strip';
import { createTranscriptDimPalette, dimTranscriptLine, type TranscriptDimPalette } from './transcript/dim';
import { sliceStyledLine, truncateStyledLine } from './overlay/line-slice';
import { displayWidth } from '../render/layout';

import type { FooterLayout, FullscreenRenderState } from '../types/render';
import type { PointerRegion } from '../types/pointer';
import type { ActiveFullscreenPopover } from '../types/fullscreen-popover';
import type { TabPreviewSnapshot } from '../types/tabs';

/** 会话窗口在任意终端高度下至少保留的行数；footer 与面板预算都用它推导。 */
export const MIN_TRANSCRIPT_ROWS = 3;

/**
 * 标签栏占用的整帧行数。
 *
 * 即使是单标签也保留这一行：标签栏是 fullscreen 的核心交互，帧形状不应随标签数量变化。
 * 页面渲染器、footer 预算与视图端口只看到标签栏以下的可用行数。
 */
export const TAB_BAR_ROWS = 1;

const DEFAULT_TERMINAL_ROWS = 24;

/**
 * 浮层矩形：屏幕内 0-based 起始行、1-based 起始列与逐行内容。
 *
 * 浮层是一个矩形加两个独立语义位，不再按形态分支：
 * `takesFocus` 决定是否接管焦点（隐藏光标与选区、屏蔽底层滚轮与拖选），
 * `dimsTranscript` 决定是否压暗会话前景。状态栏菜单、用量卡、标签下拉与关闭确认
 * 与标签悬停预览都压暗会话，其中只有前四者接管焦点；瞬时通知两者都不。
 *
 * 覆盖范围不由类型表达，而由卡片自身宽度决定：合成统一走列区间拼接，左侧会话片段
 * 按显示列截断后保留、右侧从卡片之后原样接回。因此「整行覆盖」等价于
 * 「`columnStart` 为 1 且卡片补齐到安全渲染宽度」——会话行按安全渲染宽度折行，
 * 满宽卡片右侧恒为空；卡片窄于其右侧内容时右侧会照常露出，这正是浮层该有的行为。
 * 行号相对标签栏以下的内容区：合成整帧时由帧层加上标签栏占用的行数。
 */
export type FullscreenOverlay = {
  topRow: number; // 0-based 起始行，相对标签栏以下的内容区。
  columnStart: number; // 1-based 起始列；1 表示从第 1 列起。
  lines: string[]; // 已带样式的卡片行，逐行按自身显示宽度嵌入原行。
  takesFocus: boolean; // 是否接管焦点：隐藏光标与选区、屏蔽底层滚轮与拖选。
  dimsTranscript: boolean; // 是否压暗会话前景；瞬时通知为假，其余浮层为真。
};

export type FullscreenFrameLayout = {
  footer: FooterLayout; // footer 区域的逐行布局，坐标仍相对 footer 自身。
  rows: number; // 归一化后的终端总行数，帧形状与光标换算都以它为准。
  tabBarLines: string[]; // 标签栏逐行内容，从整帧首行开始绘制，恒为 TAB_BAR_ROWS 行。
  tabBarRegions: PointerRegion[]; // 标签栏可点区域；屏幕绝对坐标，行恒为整帧首行。
  tabListColumn: number; // 溢出入口起始列（1-based）；标签下拉用它右对齐，0 表示没有入口。
  windowRows: number; // 会话窗口可用行数 = rows - 标签栏行数 - footer 行数。
  overlay?: FullscreenOverlay; // 浮层矩形；无浮层时不提供。
  paintedPopover: ActiveFullscreenPopover | null; // 本帧实际合成的会话浮层；标签浮层、页面或未绘制时为 null。
  transcriptDim?: TranscriptDimPalette; // 浮层声明压暗时投影会话前景色，不修改行缓冲。
  overlayRegions: PointerRegion[]; // 浮层区域（遮罩、通知、菜单项、可选滚轮区域）；无浮层时为空。
};

export type FullscreenFrameLayoutOptions = {
  scrollBack?: boolean; // 视口是否处于回看态；true 时 footer 首行显示「回到底部」控件。
  popover?: ActiveFullscreenPopover | null; // 组合根选定的唯一浮层（菜单优先，其次通知），供整帧布局与命中投影共用。
};

/**
 * 全屏整帧布局：高度分配、页面分支与整帧装配。
 *
 * 三个变体集合各自收敛在自己的组合入口里：页面在 `renderPageSurface`、footer 在
 * `renderFullscreenFooterSurface`、浮层在 `renderFrameOverlay`。本函数只回答两件事——
 * 谁占多少行，以及把三段拼成恰好等于终端行数的一帧。
 */
export function renderFullscreenFrameLayout(state: FullscreenRenderState, options: FullscreenFrameLayoutOptions = {}): FullscreenFrameLayout {
  const rows = resolveRows(state.rows);
  const tabBar = resolveTabBar(state);
  const tabBarLines = tabBar.lines;
  // 页面渲染器与视图端口只看到标签栏以下的可用行数，不再自己从终端行数里扣一次。
  const contentRows = Math.max(0, rows - tabBarLines.length);
  // 整屏接管：所有页面（含审批阅读页这个 choice 变体）都由同一个入口渲染。
  // 页面没有会话窗口、没有 footer 首行槽位，也不投影会话浮层与悬停预览。
  const takeover = state.commandSurface
    ? renderPageSurface(state.commandSurface, {
      width: state.width || 80,
      rows: contentRows,
      theme: state.theme,
      view: state.commandView,
      owner: state.footerInteractionId || null,
      ...(state.hoveredRegionId ? {hoveredRegionId: state.hoveredRegionId} : {})
    })
    : null;

  if (takeover !== null) {
    // 整屏页面上标签栏同样可点：浮层必须一起合成。否则点开溢出列表或关闭确认时画面没有变化，
    // 浮层的遮罩区域也会缺位，点击直接落到页面本体上。
    const pageOverlay = renderFrameOverlay({tab: state.tabOverlay}, {
      state,
      rows: contentRows,
      windowRows: contentRows,
      anchorColumn: tabBar.listColumn,
      // 页面没有会话窗口，也不传 tabPreview：预览只描述「另一个标签的会话」。
      closeAnchorColumn: tabBar.closeColumn
    });
    // 极矮终端先保标签栏：页面行不得把整帧首行挤掉。
    const pageLines = takeover.lines.slice(0, contentRows);

    return {
      footer: {
        ...takeover,
        lines: pageLines,
        // 页面行被裁掉时相对行号全部失效，区域一并放弃。
        regions: pageLines.length === takeover.lines.length
          ? stampFooterRegions(takeover, state.footerInteractionId || null)
          : []
      },
      rows,
      tabBarLines,
      tabBarRegions: tabBar.regions,
      tabListColumn: tabBar.listColumn,
      windowRows: 0,
      ...(pageOverlay ? {overlay: pageOverlay.overlay} : {}),
      paintedPopover: null,
      overlayRegions: offsetScreenRegions(pageOverlay?.regions ?? [], tabBarLines.length)
    };
  }

  // 与 view-command-port 共用同一份预算推导，避免面板滚动上界与实际可见高度差一行。
  const footerBudget = calculateFooterMaxLines(contentRows, MIN_TRANSCRIPT_ROWS);
  // 一帧的浮层来源只在这里定一次：渲染与 footer 退焦都读它，不各判一遍。
  const overlaySources = {tab: state.tabOverlay, popover: options.popover, tabPreview: state.tabPreview};
  const footerSurface = renderFullscreenFooterSurface(state, {
    footerBudget,
    scrollBack: options.scrollBack === true,
    // 只有贴着 composer 上沿的菜单与用量卡会让 footer 退焦；通知与标签栏浮层都不会。
    deemphasizeComposer: sessionPopoverTakesFocus(overlaySources)
  });
  const footerLayout = footerSurface.layout;
  // 标签栏永远优先：多标签下先压会话窗口，再压 footer，帧仍恰好等于终端行数。
  const footerLimit = Math.max(0, rows - tabBarLines.length);
  const footerLines = footerLayout.lines.length > footerLimit
    ? footerLayout.lines.slice(footerLayout.lines.length - footerLimit)
    : footerLayout.lines;
  const footerTrimmed = footerLines.length !== footerLayout.lines.length;
  const windowRows = Math.max(0, contentRows - footerLayout.lines.length);
  // 覆盖 spacer 及输入框上方的附属提示，而不改变窗口高度或压住输入框。
  const composerAnchorRow = footerSurface.composerTopRow === undefined
    ? windowRows
    : windowRows + Math.max(0, 1 + footerSurface.composerTopRow - footerSurface.droppedHeadRows);
  // 标签栏浮层与会话浮层由同一个入口收敛：优先标签栏浮层，一帧至多一个。
  const frameOverlay = renderFrameOverlay(overlaySources, {
    state,
    rows: contentRows,
    windowRows,
    anchorColumn: tabBar.listColumn,
    closeAnchorColumn: tabBar.closeColumn,
    previewAnchorColumn: resolvePreviewAnchor(tabBar.regions, state.tabPreview),
    popover: {
      anchorRow: composerAnchorRow,
      allowed: footerSurface.allowOverlay,
      hasCommandSurface: Boolean(state.commandSurface)
    }
  });
  const overlay = frameOverlay?.overlay;

  return {
    footer: {
      ...footerLayout,
      lines: footerLines,
      // 极端矮屏裁掉 footer 头部后，footer 相对行号全部失效，区域一并放弃。
      regions: footerTrimmed
        ? []
        : [...stampFooterRegions(footerLayout, state.footerInteractionId || null), ...(footerLayout.regions ?? [])],
      showCursor: footerLayout.showCursor && !overlay?.takesFocus && !footerTrimmed
    },
    rows,
    tabBarLines,
    tabBarRegions: tabBar.regions,
    tabListColumn: tabBar.listColumn,
    windowRows,
    ...(overlay ? {overlay} : {}),
    paintedPopover: frameOverlay?.popover ?? null,
    ...(overlay?.dimsTranscript ? {transcriptDim: createTranscriptDimPalette(state.theme)} : {}),
    overlayRegions: offsetScreenRegions(frameOverlay?.regions ?? [], tabBarLines.length)
  };
}

/**
 * 渲染尚未提交的会话尾部（streaming、reasoning、tool 预览、shell 输出等）。
 * 跟随态下它贴在会话窗口底部；回看态不参与窗口，避免历史阅读被流式内容干扰。
 */
export function renderPendingConversationLines(state: FullscreenRenderState, maxLines: number): string[] {
  return state.pending ? renderPendingAssistantLines(state.pending, state.width, maxLines, state.theme) : [];
}

/** 归一化终端行数；未知或非法尺寸回退到稳定默认值，避免生成非法帧。 */
export function resolveRows(rows: number | undefined): number {
  return Number.isFinite(rows) ? Math.max(1, Math.floor(Number(rows))) : DEFAULT_TERMINAL_ROWS;
}

/**
 * 标签栏以下可用行数。
 *
 * 页面预算、footer 上限与视图端口必须读同一份推导，否则面板末行会滚不到或反之一行空转。
 */
export function resolveContentRows(rows: number | undefined): number {
  return Math.max(0, resolveRows(rows) - TAB_BAR_ROWS);
}

/**
 * 标签栏首行内容与可点区域。
 *
 * 外壳每帧给出标签快照；没有快照时仍保留空行，使帧形状、页面预算与指针行号
 * 在只有单标签或测试直接调用布局时保持一致。
 */
function resolveTabBar(state: FullscreenRenderState): {lines: string[]; regions: PointerRegion[]; listColumn: number; closeColumn: number} {
  if (!state.tabBar) {
    return {lines: new Array<string>(TAB_BAR_ROWS).fill(''), regions: [], listColumn: 0, closeColumn: 0};
  }

  const strip = renderTabStrip(state.tabBar, state.width || 80, state.theme);
  // 关闭确认贴在目标标签的关闭按钮右沿：帧层直接读标签栏已发布的区域，渲染层不反查标签集合。
  const close = strip.regions.find((region) =>
    region.kind === 'click' && region.target.kind === 'tab' && region.target.action === 'close');

  return {lines: [strip.line], regions: strip.regions, listColumn: strip.listColumn, closeColumn: close?.columnEnd ?? 0};
}

/**
 * 悬停预览的锚点列：被悬停标签激活区域的起始列。
 *
 * 与关闭确认、标签下拉同样读 `renderTabStrip` 已发布的区域：渲染层不反查标签集合，
 * 也不缓存槽位几何。目标标签不在本帧可见窗口内时返回 0，预览随之不画。
 */
function resolvePreviewAnchor(regions: PointerRegion[], preview: TabPreviewSnapshot | undefined): number {
  if (preview === undefined) {
    return 0;
  }

  const region = regions.find((candidate) =>
    candidate.kind === 'click' && candidate.target.kind === 'tab' &&
    candidate.target.action === 'activate' && candidate.target.id === preview.id);

  return region?.columnStart ?? 0;
}

/**
 * 把会话窗口切片与 footer 行组合成整帧。
 * 窗口不足一屏时在窗口尾部补空行，让 footer 始终贴住屏幕底部；帧长恒为 `rows`。
 */
export function composeFullscreenFrame(windowLines: string[], layout: FullscreenFrameLayout): string[] {
  const window = windowLines.slice(0, layout.windowRows);

  while (window.length < layout.windowRows) {
    window.push('');
  }

  const dim = layout.transcriptDim;
  const transcript = dim ? window.map((line) => dimTranscriptLine(line, dim)) : window;
  const frame = [...layout.tabBarLines, ...transcript, ...layout.footer.lines];

  if (layout.overlay) {
    applyOverlay(frame, layout.overlay, layout.tabBarLines.length);
  }

  if (frame.length > layout.rows) {
    // 极端窄屏兜底：保留底部 footer，丢弃溢出的窗口顶部。
    return frame.slice(frame.length - layout.rows);
  }

  while (frame.length < layout.rows) {
    frame.push('');
  }

  return frame;
}

/**
 * 把浮层覆盖到屏幕对应行。
 *
 * 只有一条合成路径：卡片按显示列嵌进原行的列区间，左侧会话片段截断保留、
 * 右侧从卡片之后原样接回，实际覆盖范围由卡片自身宽度决定。
 * 两端复位以隔离底层会话的样式，避免上一行残留的着色串进浮层；
 * 矩形容量按 windowRows 推导、锚点取 composer 行，因此始终落在整帧范围内。
 */
function applyOverlay(frame: string[], overlay: FullscreenOverlay, rowOffset: number): void {
  overlay.lines.forEach((line, index) => {
    // 浮层行号相对于标签栏以下的坐标系，合成时统一加上标签栏占用的行数。
    const row = overlay.topRow + index + rowOffset;
    frame[row] = spliceColumnRange(frame[row], overlay.columnStart, line);
  });
}

/**
 * 把卡片嵌进原行的列区间：左邻按显示列截断，右邻从卡片之后原样接回。
 *
 * 只保留左侧会让卡片右边的会话文字整段消失，看起来就像「整行被黑色背景盖住」；
 * 两侧都保留后，卡片才是真正浮在文字上的一层。
 */
function spliceColumnRange(source: string, columnStart: number, card: string): string {
  const rightFrom = columnStart + displayWidth(card);
  const left = truncateStyledLine(source, columnStart - 1);
  const right = sliceStyledLine(source, rightFrom, Number.MAX_SAFE_INTEGER);

  return `${left}${ansi.reset()}${card}${ansi.reset()}${right}`;
}

/**
 * 浮层区域与浮层矩形共用同一份坐标系：合成整帧时一起加上标签栏占用的行数。
 * 平移放在帧层完成，浮层渲染器只按自己收到的可用行数排版。
 */
function offsetScreenRegions(regions: PointerRegion[], rowOffset: number): PointerRegion[] {
  if (rowOffset === 0) {
    return regions;
  }

  return regions.map((region): PointerRegion => ({
    ...region,
    rowStart: region.rowStart + rowOffset,
    rowEnd: region.rowEnd + rowOffset
  }));
}
