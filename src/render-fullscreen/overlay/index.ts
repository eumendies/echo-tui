/**
 * 整帧浮层的组合入口：标签栏浮层、会话浮层与标签悬停预览在这里收敛成「一个矩形 + 一组命中区域」。
 *
 * 帧布局只消费结果，不再判断来源或种类——与 `renderPageSurface`、
 * `renderFullscreenFooterSurface` 同一套分工：变体收敛在组合入口，调用方只看产物。
 *
 * 选择规则只有一条：优先级固定为标签栏浮层 > 会话浮层 > 标签预览，一帧至多一个浮层。
 * 前两者都参与输入或接管焦点，预览只是视觉，因此它排最后。几何与两个语义位由各渲染器自己给出。
 */
import { renderContextPopover } from './context-popover';
import { renderNoticePopover } from './notice-popover';
import { renderStatusLinePopover } from './status-line-popover';
import { renderTabPreview } from './tab-preview';
import { renderTabOverlay } from '../tab-bar/tab-overlay';
import { displayWidth } from '../../render/layout';

import type { ActiveFullscreenPopover } from '../../types/fullscreen-popover';
import type { PointerRegion } from '../../types/pointer';
import type { FullscreenRenderState } from '../../types/render';
import type { TabOverlayRenderState, TabPreviewSnapshot } from '../../types/tabs';
import type { FullscreenOverlay } from '../frame-layout';

/** 一帧的浮层来源：标签栏自己的浮层、输入仲裁选中的会话浮层与标签悬停预览。 */
export type FrameOverlaySources = {
  tab?: TabOverlayRenderState; // 标签下拉列表或关闭确认；缺省表示标签栏没有浮层。
  popover?: ActiveFullscreenPopover | null; // 会话级浮层；缺省表示本帧不叠加。
  tabPreview?: TabPreviewSnapshot; // 标签悬停预览快照；缺省表示本帧没有悬停预览。
};

/** 会话浮层的叠加条件；整屏页面不提供，因此页面上永远不会叠加会话浮层。 */
type FramePopoverSlot = {
  anchorRow: number; // composer 锚点行（0-based）；会话浮层不覆盖此行。
  allowed: boolean; // footer 是否让出叠加空间；独占 footer 的 surface 为 false。
  hasCommandSurface: boolean; // 命令面板是否接管 footer；菜单与用量卡此时不画。
};

export type FrameOverlayGeometry = {
  state: FullscreenRenderState; // 呈现状态：主题、列数与 hover/鼠标开关。
  rows: number; // 标签栏以下的内容行数；浮层遮罩铺满这一段。
  windowRows: number; // 浮层可用的垂直预算；0 表示无处安放。
  anchorColumn: number; // 标签溢出入口起始列（1-based）；0 表示没有入口。
  closeAnchorColumn: number; // 目标标签关闭按钮右沿列（1-based）；关闭确认右对齐到这里，0 表示该帧没有关闭位。
  previewAnchorColumn?: number; // 被悬停标签激活区域的起始列（1-based）；缺省表示该帧没有可锚定的槽位。
  popover?: FramePopoverSlot; // 会话浮层槽位；缺省表示本帧不叠加会话浮层。
};

/** 浮层渲染结果：矩形供帧合成，区域供指针命中。 */
export type FrameOverlayRender = {
  overlay: FullscreenOverlay; // 本帧要合成的浮层矩形。
  regions: PointerRegion[]; // 遮罩、卡片、选项与滚轮区域；行号为内容区坐标，由帧层平移。
  popover?: ActiveFullscreenPopover; // 仅会话浮层渲染成功时保留原快照；标签浮层不提供。
};

/**
 * 渲染本帧唯一的浮层；无处安放或没有可画的浮层时返回 null。
 *
 * 门控分两层：几何门控（没有可用行）属于帧层，业务门控（空列表、命令面板接管 footer）
 * 属于各自渲染器。调用方不需要知道这些规则。
 */
export function renderFrameOverlay(sources: FrameOverlaySources, geometry: FrameOverlayGeometry): FrameOverlayRender | null {
  // 极矮终端：窗口没有可用行，任何浮层都无处安放。
  if (geometry.windowRows <= 0) {
    return null;
  }

  // 标签栏浮层优先：它属于外壳，与活动标签正在显示什么无关。它贴着标签栏展开，
  // 只要窗口还有一行就画得下，因此不受下面的会话浮层门槛限制。
  if (sources.tab !== undefined) {
    return renderTabOverlay(sources.tab, {
      columns: geometry.state.width || 80,
      rows: geometry.rows,
      windowRows: geometry.windowRows,
      theme: geometry.state.theme,
      anchorColumn: geometry.anchorColumn,
      closeAnchorColumn: geometry.closeAnchorColumn
    });
  }

  const popover = sources.popover;
  const slot = geometry.popover;

  // 会话浮层贴着 composer 展开：内容区只剩一行时没有落脚点，宁可不画。
  if (popover && geometry.rows > 1 && slot?.allowed) {
    const drawn = renderPopover(popover, geometry, slot);

    if (drawn !== null) {
      // 会话浮层仍占焦点，但开关关闭后不发布可选点击或滚轮区域；标签浮层是独立的基础交互。
      return {...drawn, regions: geometry.state.mouseInteractionEnabled ? drawn.regions : [], popover};
    }
  }

  // 没有更高优先级的浮层时才轮到预览：它是纯视觉叠加，不接管焦点也不发布命中区域。
  return renderPreview(sources.tabPreview, geometry);
}

/**
 * 悬停预览：外壳给出的尾部行快照，帧层只负责摆放。
 *
 * 排版宽度已由外壳在生成快照时固定（列宽是它缓存键的一部分），因此这里不做宽高换算；
 * 预览不发布任何区域，因此预览覆盖的会话行仍属于会话选区与视口滚轮。
 */
function renderPreview(preview: TabPreviewSnapshot | undefined, geometry: FrameOverlayGeometry): FrameOverlayRender | null {
  if (preview === undefined) {
    return null;
  }

  const overlay = renderTabPreview({
    state: geometry.state,
    lines: preview.lines,
    windowRows: geometry.windowRows,
    anchorColumn: geometry.previewAnchorColumn ?? 0
  });

  return overlay === undefined ? null : {overlay, regions: []};
}

/**
 * 本帧是否有接管焦点、且会盖住 footer 的会话浮层——composer 是否退焦的唯一判据。
 *
 * 只有菜单与用量卡贴着 composer 上沿展开；通知只覆盖会话窗口。标签栏浮层贴在标签栏
 * 展开、从不压到 footer，且优先级更高：它存在时会话浮层并不显示，也不该让 composer 变暗。
 * 悬停预览不接管焦点，也不影响 composer。
 * 这里不看几何与 footer 门控——footer 被独占时本来就没有 composer 可退焦。
 */
export function sessionPopoverTakesFocus(sources: FrameOverlaySources): boolean {
  if (sources.tab !== undefined) {
    return false;
  }

  const snapshot = sources.popover?.snapshot;
  return snapshot !== undefined && snapshot.kind !== 'notice';
}

/** 会话浮层：按快照种类选渲染器，业务门控留在各自分支里。 */
function renderPopover(
  popover: ActiveFullscreenPopover,
  geometry: FrameOverlayGeometry,
  slot: FramePopoverSlot
): FrameOverlayRender | null {
  const { state, rows, windowRows } = geometry;
  const { snapshot } = popover;

  switch (snapshot.kind) {
    case 'list-picker':
      // 空列表没有可选项，画出来只会挡住会话。
      if (snapshot.items.length === 0 || slot.hasCommandSurface) {
        return null;
      }

      return renderStatusLinePopover({
        state,
        snapshot,
        owner: popover.owner,
        rows,
        windowRows,
        anchorRow: slot.anchorRow
      });

    case 'context-usage':
      // 只读用量卡没有选项，command surface 接管 footer 时 status line 已不存在，同样不画。
      if (slot.hasCommandSurface) {
        return null;
      }

      return renderContextPopover({
        state,
        snapshot,
        owner: popover.owner,
        rows,
        windowRows,
        anchorRow: slot.anchorRow
      });

    case 'notice': {
      const card = renderNoticePopover({ state, snapshot, windowRows });
      if (card === null) {
        return null;
      }

      const {overlay} = card;
      // 点击范围严格跟随实际卡片矩形；不发布遮罩、悬停或滚轮区域。
      const regions: PointerRegion[] = typeof popover.instance === 'number' ? [{
        kind: 'click',
        space: 'screen',
        owner: popover.owner,
        target: {kind: 'notice', instance: popover.instance},
        rowStart: overlay.topRow + 1,
        rowEnd: overlay.topRow + overlay.lines.length,
        columnStart: overlay.columnStart,
        columnEnd: overlay.columnStart + displayWidth(overlay.lines[0]) - 1
      }] : [];
      return {overlay, regions};
    }
  }
}
