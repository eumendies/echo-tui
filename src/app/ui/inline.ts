import {createAppRenderer} from '../../render/app-renderer';
import {FOOTER_TOP_PADDING_LINES, calculateCommandSurfaceMaxLines} from '../../render/footer';
import {isPermissionReaderSurface, permissionReaderBodyHeight} from '../../render/footer/choice-surface/reader';

import type {UiMode} from './mode';

type InlineUiOptions = {
  output: NodeJS.WriteStream; // inline 就地追加 scrollback，唯一的输出目标。
};

/**
 * inline 装配：就地追加 scrollback 的 renderer + 既有面板预算与默认命令表。
 *
 * inline 帧只会发布 footer 内部的命令/建议区域，没有浮层、会话视口或文本选区，
 * 因此这里不创建任何 fullscreen 专属控制器，也不注册专属指针处理。
 */
function createInlineUi(options: InlineUiOptions): UiMode {
  return {
    id: 'inline',
    renderer: createAppRenderer(options.output),
    surfacePolicy: {
      // inline 的每个 command surface 都是 footer 面板，不会整屏接管。
      presentation: () => 'surface',
      bodyHeight: (rows, surface) => isPermissionReaderSurface(surface)
        // 阅读卡片占满 footer 预算，正文窗口再让出固定外壳行。
        ? permissionReaderBodyHeight(calculateCommandSurfaceMaxLines(rows, FOOTER_TOP_PADDING_LINES))
        : calculateCommandSurfaceMaxLines(rows, FOOTER_TOP_PADDING_LINES)
    },
    // 两种后端语义相同的命令直接沿用默认实现。
    selectCommandHandlers: (defaults) => defaults,
    exit: {writeFinalNewline: true},
    // 没有浮层出口：瞬时通知由分发器退化为可追溯的 transcript 记录。
    noticeSink: null,
    inputConsumers: [],
    registerPointerHandlers: () => {},
    tickNotices: () => {},
    clearSelection: () => false,
    stopInteractions: () => {}
  };
}

export {createInlineUi};

export type {InlineUiOptions};
