/**
 * fullscreen footer surface 的组合入口。
 *
 * choice-surface/（question、permission）、status-surface、context-surface 等 fullscreen 专属 surface 与共享 command renderer 在这里收敛到
 * 同一套 footer 几何：首行槽位、command surface 预算和 composer fallback。
 * `frame-layout` 只消费最终布局，不再判断具体 surface variant。
 */
import {renderCommandSurface} from '../../render/footer/command-surfaces';
import {offsetCandidates} from '../../render/footer-layout-utils';
import {constrainLayoutTail} from '../../render/footer/window';
import {renderFullscreenComposerSurface} from './composer-surface';
import {CONTEXT_SURFACE_MAX_ROWS, renderFullscreenContextSurface} from './context-surface';
import {renderFullscreenEffortSurface} from './effort-surface';
import {renderDefaultChoiceSurface} from './choice-surface/default';
import {renderPermissionSurface} from './choice-surface/permission';
import {renderQuestionSurface} from './choice-surface/question';
import {renderScrollBottomSlot, SCROLL_BOTTOM_REGION_KEY} from './scroll-bottom-slot';
import {clampStatusSurfaceLines, renderFullscreenStatusSurface} from './status-surface';
import type {HoverContext} from '../../render/footer/hover';

import type {FooterLayout, FullscreenRenderState} from '../../types/render';

type FullscreenFooterSurfaceOptions = {
  footerBudget: number; // frame 已按 transcript 保底扣除后的 footer 最大行数。
  scrollBack: boolean; // 视口是否回看；true 时首行槽位显示「回到底部」。
  deemphasizeComposer: boolean; // 浮层或菜单打开时让 composer/status line 退焦。
};

export type FullscreenFooterSurface = {
  layout: FooterLayout; // 含首行槽位（question surface 除外）的最终 footer 行。
  composerTopRow?: number; // composer 首行相对 surface 的偏移；无 composer 时省略。
  droppedHeadRows: number; // 极矮终端从 footer 头部裁掉的行数，用于浮层锚点换算。
  allowOverlay: boolean; // false 表示该 surface 独占 footer，跳过 overlay 合成。
};

/**
 * 组装 fullscreen footer：问题、status、context surface 走专属 renderer，其余 command surface 仍委托
 * `renderCommandSurface`，普通输入态则回退到 fullscreen composer。
 */
export function renderFullscreenFooterSurface(
  state: FullscreenRenderState,
  options: FullscreenFooterSurfaceOptions
): FullscreenFooterSurface {
  // choice 的 tab 与面板列表行都按同一份 hover 身份判定高亮；归属身份与指针路由盖章时用的是同一个。
  const hover: HoverContext = {
    owner: state.footerInteractionId || null,
    ...(state.hoveredRegionId ? {hoveredRegionId: state.hoveredRegionId} : {})
  };

  if (state.commandSurface?.kind === 'choice' && state.commandSurface.variant === 'question-surface') {
    // 问题 surface 自己拥有完整 footer 预算和行坐标，因此不插入「回到底部」首行。
    return {
      layout: renderQuestionSurface(
        state.commandSurface,
        state.width || 80,
        options.footerBudget,
        state.theme,
        hover
      ),
      droppedHeadRows: 0,
      allowOverlay: false
    };
  }

  if (state.commandSurface?.kind === 'choice' && state.commandSurface.variant === 'permission-surface') {
    // 审批面板同属阻塞 modal：独占 footer 预算，不插入「回到底部」首行，也不叠加浮层。
    return {
      layout: renderPermissionSurface(
        state.commandSurface,
        state.width || 80,
        options.footerBudget,
        state.theme
      ),
      droppedHeadRows: 0,
      allowOverlay: false
    };
  }

  if (state.commandSurface?.kind === 'choice') {
    // 默认 choice（启动更新提示、MCP 参数收集）同样是阻塞 modal：独占 footer 预算，
    // 不插入「回到底部」首行，也不叠加浮层。呈现形态由后端决定，surface 数据不携带后端信息。
    return {
      layout: renderDefaultChoiceSurface(
        state.commandSurface,
        state.width || 80,
        options.footerBudget,
        state.theme,
        hover
      ),
      droppedHeadRows: 0,
      allowOverlay: false
    };
  }

  if (state.commandSurface?.kind === 'status') {
    return {
      layout: renderFullscreenStatusSurface(
        state.commandSurface,
        state.width || 80,
        clampStatusSurfaceLines(options.footerBudget),
        state.theme,
        {scroll: state.commandView?.scroll[state.commandSurface.page] ?? 0},
        state.mouseInteractionEnabled === true
      ),
      droppedHeadRows: 0,
      allowOverlay: true
    };
  }

  if (state.commandSurface?.kind === 'context') {
    return {
      layout: renderFullscreenContextSurface(
        state.commandSurface,
        state.width || 80,
        Math.min(CONTEXT_SURFACE_MAX_ROWS, options.footerBudget),
        state.theme
      ),
      droppedHeadRows: 0,
      allowOverlay: true
    };
  }

  if (state.commandSurface?.kind === 'effort') {
    return {
      layout: renderFullscreenEffortSurface(
        state.commandSurface,
        state.width || 80,
        options.footerBudget,
        state.theme,
        state.mouseInteractionEnabled === true
      ),
      droppedHeadRows: 0,
      allowOverlay: false
    };
  }

  const inputRows = options.footerBudget - 1;
  const surface: FooterLayout & {composerTopRow?: number} = state.commandSurface
    ? renderCommandSurface(state.commandSurface, state.width || 80, {
        maxLines: Math.max(1, inputRows),
        theme: state.theme,
        view: state.commandView,
        owner: hover.owner,
        ...(hover.hoveredRegionId ? {hoveredRegionId: hover.hoveredRegionId} : {})
      })
    : renderFullscreenComposerSurface(state, inputRows, options.deemphasizeComposer);
  const headSlot = renderScrollBottomSlot(state.width, {
    scrollBack: options.scrollBack,
    hovered: state.hoveredRegionId === SCROLL_BOTTOM_REGION_KEY,
    mouseInteractionEnabled: state.mouseInteractionEnabled === true,
    theme: state.theme
  });
  // 首行是本层自己的槽位：回看态只换文本，不增删行，会话窗口高度与 footer 屏幕首行因此不动。
  const rawFooter = {
    lines: [headSlot?.line ?? '', ...surface.lines],
    cursorRow: 1 + surface.cursorRow,
    cursorColumn: surface.cursorColumn,
    showCursor: surface.showCursor,
    ...(surface.hover ? {hover: surface.hover} : {}),
    clickCandidates: offsetCandidates(surface.clickCandidates, 1),
    wheelCandidates: offsetCandidates(surface.wheelCandidates, 1),
    regions: [...(headSlot?.region ? [headSlot.region] : []), ...(offsetCandidates(surface.regions, 1) ?? [])]
  };
  const layout = constrainLayoutTail(rawFooter, options.footerBudget);

  return {
    layout,
    ...(surface.composerTopRow === undefined ? {} : {composerTopRow: surface.composerTopRow}),
    droppedHeadRows: rawFooter.lines.length - layout.lines.length,
    allowOverlay: true
  };
}
