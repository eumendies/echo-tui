/**
 * 全屏整帧绘制器：组装整帧、写终端，并记住下一帧要用的几何。
 *
 * 本模块是 fullscreen 唯一的 stdout 写入路径。分工：整帧内容由 `frame-layout.ts` 决定，
 * 需要写哪些字节由 `frame-diff.ts` 算出，这里只负责两者接起来发出去，同时留下
 * 光标位置、帧版本与窗口行数供鼠标区域和视口滚动使用。
 *
 * 视图状态由每个会话各自持有，本模块只接受「本帧要画什么」——布局、窗口内容与呈现状态。
 * 因此同一进程里多个会话的渲染器可以共用一个绘制器。
 */
import { composeFullscreenFrame } from './frame-layout';
import { createPointerFrame } from '../render/pointer-frame';
import { createFrameDiffState, diffFrame, resetFrameDiffState } from './frame-diff';

import type { FullscreenFrameLayout } from './frame-layout';
import type { FrameDiffState } from './frame-diff';
import type { FullscreenRenderState } from '../types/render';
import type { PointerFrame, PointerRegion } from '../types/pointer';

type FullscreenFramePaintInput = {
  layout: FullscreenFrameLayout; // 本帧布局：标签栏、会话窗口行数与 footer 都已定稿。
  state: FullscreenRenderState; // 呈现状态；只读宽度用于会话窗口的鼠标区域。
  foldHitRegions: PointerRegion[]; // 本帧折叠控件的热区，位于正文选区之上、浮层之下。
  windowLines: string[]; // 已合成选区高亮的会话窗口内容。
  full: boolean; // 破坏性重建时强制重写每一行，避免残留旧帧内容。
};

/** 整帧绘制器端口；`clear` 只擦除内存中的帧状态，不写终端。 */
type FullscreenFramePainter = {
  paint: (input: FullscreenFramePaintInput) => PointerFrame; // 绘制一帧并返回与 footer 协议兼容的指针帧快照。
  clear: () => void; // 退出前丢弃帧状态，避免下次启动复用旧帧内容。
  frameVersion: () => number; // 当前物理屏幕所对应的最后一次成功绘制版本。
  windowRows: () => number; // 最近一帧的会话窗口高度；视口滚动与钳制都用它。
};

/** 创建整帧绘制器；进程内应只有一个实例。 */
function createFullscreenFramePainter(output: NodeJS.WriteStream): FullscreenFramePainter {
  let paintState: FrameDiffState = createFrameDiffState(24);
  let lastFooterHeight = -1;
  let lastWindowRows = 0;
  let renderVersion = 0;

  /** 记录本帧几何并产出快照：footer 坐标保持相对，另附屏幕绝对原点供鼠标换算。 */
  function rememberFrame(layout: FullscreenFrameLayout, state: FullscreenRenderState, foldHitRegions: PointerRegion[]): PointerFrame {
    const footerHeight = layout.footer.lines.length;
    const footerTopStable = footerHeight === lastFooterHeight;
    // 接管焦点的浮层独占会话窗口；瞬态通知只覆盖卡片内点击，窗口其余交互照常发布。
    const exclusiveOverlay = layout.overlay?.takesFocus === true;
    lastFooterHeight = footerHeight;
    lastWindowRows = layout.windowRows;
    renderVersion += 1;

    return createPointerFrame({
      version: renderVersion,
      footerCursorRow: layout.footer.cursorRow,
      footerCursorColumn: layout.footer.cursorColumn,
      footerTopStable,
      footerTopRow: layout.rows - footerHeight + 1,
      // 区域顺序：标签栏 → footer → 窗口选区 → 过程控件 → 浮层 → 窗口滚轮；独占浮层不暴露窗口区域。
      regions: [
        ...layout.tabBarRegions,
        ...(layout.footer.regions || []),
        ...(exclusiveOverlay ? [] : createTranscriptSelectionRegions(layout, state)),
        ...(exclusiveOverlay ? [] : foldHitRegions),
        ...layout.overlayRegions,
        ...(exclusiveOverlay ? [] : createViewportWheelRegions(layout, state))
      ]
    });
  }

  return {
    paint({ layout, state, windowLines, foldHitRegions, full }) {
      if (paintState.lines.length !== layout.rows) {
        // 终端行数变化后必须丢弃旧帧形状，否则 diff 会错位。
        paintState = createFrameDiffState(layout.rows);
        full = true;
      }

      const tabBarRows = layout.tabBarLines.length;
      const frame = composeFullscreenFrame(windowLines, layout);
      // 光标行号 = 标签栏 + 会话窗口 + footer 内的相对行，三者来自同一份布局。
      const cursor = {
        row: tabBarRows + layout.windowRows + layout.footer.cursorRow,
        column: layout.footer.cursorColumn,
        visible: layout.footer.showCursor
      };
      const sequence = diffFrame(paintState, frame, cursor, { full });

      if (sequence !== '') {
        output.write(sequence);
      }

      return rememberFrame(layout, state, foldHitRegions);
    },
    clear() {
      resetFrameDiffState(paintState);
      lastFooterHeight = -1;
      renderVersion += 1;
    },
    frameVersion: () => renderVersion,
    windowRows() {
      return lastWindowRows;
    }
  };
}

/**
 * 会话窗口可发布鼠标区域时的呈现状态。
 *
 * 滚轮与拖选是 fullscreen 的基础能力，**不受 `ui.mouseControls` 限制**：
 * 关闭该开关只收走状态栏这类可选交互。想用宿主终端的原生选择，走 Shift+拖拽
 * （多数终端的 XTSHIFTESCAPE 默认把 Shift 留给终端）。
 * 窗口没有高度或还没有渲染状态时返回 null。
 */
function resolveTranscriptHitArea(layout: FullscreenFrameLayout, state: FullscreenRenderState | null): FullscreenRenderState | null {
  return layout.windowRows > 0 ? state : null;
}

/** 会话窗口选区区域：覆盖整个窗口，按下后进入拖选而不是点击。 */
function createTranscriptSelectionRegions(
  layout: FullscreenFrameLayout,
  state: FullscreenRenderState | null
): PointerRegion[] {
  const hitArea = resolveTranscriptHitArea(layout, state);

  if (!hitArea) {
    return [];
  }

  // 屏幕 1-based 行号：标签栏占用整帧首行，窗口从其后一行开始。
  const topRow = layout.tabBarLines.length + 1;

  return [{
    kind: 'click',
    space: 'screen',
    owner: 'transcript-selection',
    target: {kind: 'transcript', action: 'select'},
    rowStart: topRow,
    rowEnd: topRow + layout.windowRows - 1,
    columnStart: 1,
    columnEnd: Math.max(1, hitArea.width)
  }];
}

/** 会话窗口滚轮区域：屏幕绝对行号，覆盖整个窗口宽度。 */
function createViewportWheelRegions(
  layout: FullscreenFrameLayout,
  state: FullscreenRenderState | null
): PointerRegion[] {
  const hitArea = resolveTranscriptHitArea(layout, state);

  if (!hitArea) {
    return [];
  }

  const topRow = layout.tabBarLines.length + 1;

  return [{
    kind: 'wheel',
    space: 'screen',
    owner: 'viewport',
    target: {pane: 'transcript'},
    rowStart: topRow,
    rowEnd: topRow + layout.windowRows - 1,
    columnStart: 1,
    columnEnd: Math.max(1, hitArea.width)
  }];
}

export { createFullscreenFramePainter };

export type { FullscreenFramePaintInput, FullscreenFramePainter };
