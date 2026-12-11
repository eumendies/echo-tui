import {createAppRenderer} from '../../render/app-renderer';
import {createInlineRenderCoordinator} from './render-coordinator';
import {FOOTER_TOP_PADDING_LINES, calculateCommandSurfaceMaxLines} from '../../render/footer';
import {isPermissionReaderSurface, permissionReaderBodyHeight} from '../../render/footer/choice-surface/reader';

import type {UiComponents, UiPorts} from '../session-runtime';

type InlineUiOptions = {
  output: NodeJS.WriteStream; // inline 就地追加 scrollback，唯一的输出目标。
};

/**
 * inline 装配：就地追加 scrollback 的 renderer、自己的绘制协调器与既有面板预算。
 *
 * inline 帧只会发布 footer 内部的命令/建议区域，没有浮层、会话视口或文本选区，
 * 因此这里既不存在 fullscreen 专属控制器，也不为缺失的能力补空实现——
 * 会话运行时按「没有该能力就不调用」读取，而不是判断后端后降级。
 */
function createInlineUiComponents(deps: InlineUiOptions, ports: UiPorts): UiComponents {
  const renderer = createAppRenderer(deps.output);
  const coordinator = createInlineRenderCoordinator({
    appContext: ports.appContext,
    btwConversation: ports.btwConversation,
    getActiveInputResolver: ports.getActiveInput,
    getHoveredRegionId: () => ports.pointerRouter.hoveredRegionKey(),
    getToolApproval: ports.getToolApproval,
    isStopped: ports.isStopped,
    observation: ports.observation,
    pointerRouter: ports.pointerRouter,
    renderer,
    subagentView: ports.subagentView,
    terminal: ports.terminal,
    viewStore: ports.viewStore
  });

  return {
    renderer: coordinator,
    surfaces: {
      policy: {
        // inline 的每个 command surface 都是 footer 面板，不会整屏接管。
        presentation: () => 'surface',
        bodyHeight: (rows, surface) => isPermissionReaderSurface(surface)
          // 阅读卡片占满 footer 预算，正文窗口再让出固定外壳行。
          ? permissionReaderBodyHeight(calculateCommandSurfaceMaxLines(rows, FOOTER_TOP_PADDING_LINES))
          : calculateCommandSurfaceMaxLines(rows, FOOTER_TOP_PADDING_LINES)
      },
      // 两种后端语义相同的命令直接沿用默认实现。
      selectCommandHandlers: (defaults) => defaults
    },
    // 没有浮层出口：缺省 `notices` 表示瞬时通知由分发器退化为可追溯的 transcript 记录。
    interaction: {
      inputConsumers: []
    }
  };
}

export {createInlineUiComponents};

export type {InlineUiOptions};
