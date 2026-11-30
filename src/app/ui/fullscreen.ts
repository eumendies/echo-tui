/**
 * fullscreen 装配：alternate screen 后端、整屏页面预算、命令覆盖与全部专属交互。
 *
 * 专属对象（状态栏浮层、context 用量卡、会话切换浮层、瞬时通知浮层、选区自动滚动）只在这里创建；
 * 它们仍接入共享的输入仲裁、帧发布与终端清理，因此共享装配看不到这些具体控制器。
 */
import {createFullscreenCommandHandlers} from '../../commands/fullscreen';
import {calculateCommandSurfaceMaxLines} from '../../render/footer';
import {surfaceScrollMetrics as sharedSurfaceScrollMetrics} from '../../render/footer/surface-metrics';
import {MIN_TRANSCRIPT_ROWS} from '../../render-fullscreen/frame-layout';
import {isPageSurface, pageSurfaceBodyHeight} from '../../render-fullscreen/pages';
import {createFullscreenAppRenderer} from '../../render-fullscreen/app-renderer';
import {calculateStatusSurfaceScrollMetrics, statusSurfaceBodyHeight} from '../../render-fullscreen/footer/status-surface';
import {isPermissionReaderSurface, permissionReaderBodyHeight} from '../../render/footer/choice-surface/reader';
import {createInfoPopoverConsumer, createListPopoverConsumer} from '../active-input-resolver';
import {writeClipboardText} from '../clipboard';
import {NoticePopoverController} from '../notice-popover-controller';
import {ContextPopoverController} from '../modal/context-popover-controller';
import {SessionPickerController} from '../modal/session-picker-controller';
import {StatusLinePopoverController} from '../modal/status-line-popover-controller';
import {createSelectionAutoscroll} from '../pointer/selection-autoscroll';

import type {CommandSurface} from '../../types/command';
import type {TransientNotice} from '../../types/notice';
import type {ActiveInputResolver} from '../active-input-resolver';
import type {SubagentViewController} from '../subagent-view-controller';
import type {AppContext} from '../state/app-context';
import type {UiMode} from './mode';

type FullscreenUiOptions = {
  appContext: Pick<AppContext, 'getContextUsage' | 'modelContext' | 'transcriptContext' | 'turnContext'>; // 浮层候选、会话身份、用量与响应占用状态。
  getActiveInput: () => Pick<ActiveInputResolver, 'createPopoverPointerHandlers' | 'getActivePopover' | 'resolve'>; // 输入仲裁稍后组装，绘制与命中时才读取。
  notify: (notice: TransientNotice) => void; // 瞬时反馈出口，复用共享通知分发器。
  output: NodeJS.WriteStream; // alternate screen 后端的唯一输出目标。
  render: () => void; // 模式内状态变化后请求一次重绘，不自行写终端。
  scrollTranscript: (direction: 'up' | 'down', step?: number) => boolean; // 视口滚动的共享帧发布入口。
  scrollTranscriptToBottom: () => void; // 回到跟随态的共享帧发布入口。
  subagentView: Pick<SubagentViewController, 'isActive'>; // 只读窗口的接管状态，用于拦截被上一帧覆盖的点击。
  switchSession: (sessionId: string) => void; // 会话切换事务留在组合根，浮层只表达提交意图。
  startNewSession: () => void; // 新建会话事务同样留在组合根；浮层只表达清空当前视图的意图。
};

/**
 * 创建 fullscreen 装配。
 *
 * 组装期只建立对象与引用，不绘制、不消费输入：所有回调都要等到共享装配完成接线后才会被调用。
 */
function createFullscreenUi(options: FullscreenUiOptions): UiMode {
  const {appContext, output, render} = options;
  // 瞬时通知只在普通输入态可见：任何接管输入的消费者活跃时都要隐藏并冻结驻留计时。
  const isNoticeVisible = (): boolean => options.getActiveInput().resolve() === null;
  // 只覆盖显示，不参与输入仲裁、不落盘；计时由共享 activity tick 推进。
  const noticePopover = new NoticePopoverController({onChange: render});
  const statusLinePopover = new StatusLinePopoverController({
    modelContext: appContext.modelContext,
    onChange: render,
    onError: (message: string) => options.notify({level: 'error', text: message})
  });
  // 只读卡片：内容每帧从当前 provider usage 读取，不缓存也不落盘。
  const contextPopover = new ContextPopoverController({
    getUsage: () => appContext.getContextUsage(),
    onChange: render
  });
  // 只持有候选与焦点；加载事务由 `switchSession` 复用 `/resume` 的同一份端口，
  // 新建事务由 `startNewSession` 复用 `/clear` 的清理步骤。
  const sessionPicker = new SessionPickerController({
    candidates: () => appContext.transcriptContext.listSessionSummaries(),
    currentSessionId: () => appContext.transcriptContext.getCurrentSessionId(),
    onSwitch: options.switchSession,
    onNewSession: options.startNewSession,
    onChange: render
  });
  const renderer = createFullscreenAppRenderer(output, {
    // 一帧至多一个浮层：接管输入的菜单优先，其次是只覆盖显示的瞬态通知。
    getActivePopover: () => options.getActiveInput().getActivePopover()
      ?? (isNoticeVisible() ? noticePopover.getSnapshot() : null)
  });
  // 自动滚动一行一步：滚轮的 3 行/次在持续拖动时跳得太快。
  const selectionAutoscroll = createSelectionAutoscroll({
    scroll: (direction) => options.scrollTranscript(direction, 1)
  });

  /** 注册 fullscreen 专属指针处理：视口、拖选、composer 控件与浮层。 */
  function registerPointerHandlers(registry: Parameters<UiMode['registerPointerHandlers']>[0]): void {
    registry.register({
      id: 'viewport',
      handleWheel(target, direction) {
        if (target.pane !== 'transcript') return;
        // 滚动也必须走协调器的帧发布路径，路由层才知道命中区域已经随滚动更新。
        options.scrollTranscript(direction);
      }
    });
    registry.register({
      id: 'transcript-selection',
      handleSelection(phase, point) {
        const selection = renderer.selection;

        if (phase === 'start') {
          // 落点不可选时 renderer 只清除旧选区，重绘负责擦掉旧高亮。
          selection.beginSelection(point.row, point.column);
          render();
          return;
        }

        if (phase === 'move') {
          const edge = selection.updateSelection(point.row, point.column);
          // 拖出窗口边界时起停节奏：首次滚动由定时器触发，本次重绘只负责选区本身。
          selectionAutoscroll.pump(edge);
          render();
          return;
        }

        selectionAutoscroll.stop();
        const text = selection.endSelection(point.row, point.column);
        // 释放后重绘一次：终点可能停在上次 move 之后，高亮必须与最终选区一致。
        render();
        if (!text) return;

        // 复制结果是"刚才那一下"的反馈，不进入 transcript；成功与否都走瞬时通知。
        void writeClipboardText(text).then((result) => {
          options.notify(result.ok
            ? {level: 'success', text: '已复制选区', detail: `${text.split('\n').length} 行已写入剪贴板。`}
            : {level: 'warning', text: '剪贴板不可用', detail: `复制选区失败：${result.error}`});
        });
      }
    });
    registry.register({
      id: 'composer',
      handlePointer(target, phase) {
        // 只在激活时生效；hover 由 highlight 语义交给一次重绘。
        if (phase !== 'activate' || target.kind !== 'composer') return;

        if (target.control === 'scroll_bottom') {
          options.scrollTranscriptToBottom();
          return;
        }

        // modal 或只读子 Agent 视图可能已接管，但上一帧仍有主会话的状态栏区域。
        const blocked = options.subagentView.isActive() || options.getActiveInput().resolve()?.isModal === true;

        // 会话切换只在空闲态发生：运行中点击只给一条提示，不排队、不中断。
        if (target.control === 'session') {
          if (blocked) return;
          if (appContext.turnContext.responding) {
            options.notify({level: 'warning', text: '正在生成回答，稍后再切换会话'});
            return;
          }
          sessionPicker.open();
          return;
        }

        // context 用量卡是只读信息：运行中允许查看，不中断当前回合。
        if (target.control === 'context') {
          if (blocked) return;
          contextPopover.open();
          return;
        }

        if (!blocked) statusLinePopover.open(target.control);
      }
    });
    // 浮层命中的身份校验留在 resolver：旧区域可以拦住点击，但只有当前消费者能执行。
    for (const handler of options.getActiveInput().createPopoverPointerHandlers()) registry.register(handler);
  }

  return {
    id: 'fullscreen',
    renderer,
    surfacePolicy: {
      // 整屏页面与 footer surface 共用同一判定：页面用整屏主体预算，footer surface 让出会话窗口预留行。
      presentation: (surface: CommandSurface) => isPageSurface(surface.kind) || isPermissionReaderSurface(surface) ? 'page' : 'surface',
      bodyHeight: (rows, surface) => isPermissionReaderSurface(surface)
        ? permissionReaderBodyHeight(rows)
        : isPageSurface(surface.kind)
          ? pageSurfaceBodyHeight(surface, rows)
          : surface.kind === 'status'
            ? statusSurfaceBodyHeight(rows, MIN_TRANSCRIPT_ROWS)
            : calculateCommandSurfaceMaxLines(rows, MIN_TRANSCRIPT_ROWS),
      scrollMetrics: (surface, viewport, metricsOptions) => surface.kind === 'status'
        ? calculateStatusSurfaceScrollMetrics(surface, viewport, metricsOptions)
        : sharedSurfaceScrollMetrics(surface, viewport, metricsOptions)
    },
    selectCommandHandlers: (defaults) => createFullscreenCommandHandlers(defaults),
    exit: {writeFinalNewline: false},
    noticeSink: noticePopover,
    // 固定顺序：状态栏列表浮层、context 用量卡、会话切换浮层；三者互斥，顺序只用于稳定优先级链。
    inputConsumers: [
      createListPopoverConsumer('status-line-popover', statusLinePopover),
      createInfoPopoverConsumer('context-popover', contextPopover),
      createListPopoverConsumer('session-picker', sessionPicker)
    ],
    viewport: {
      scroll: (direction, step) => renderer.scrollViewport(direction, step),
      toBottom: () => renderer.scrollViewportToBottom()
    },
    registerPointerHandlers,
    tickNotices(elapsedMs: number): void {
      // 输入被接管时冻结计时：用户回到普通输入态后继续显示剩余时长。
      if (noticePopover.tick(elapsedMs, isNoticeVisible())) render();
    },
    clearSelection(): boolean {
      const selection = renderer.selection;
      if (!selection.hasSelection()) return false;
      selectionAutoscroll.stop();
      selection.clearSelection();
      return true;
    },
    stopInteractions(): void {
      selectionAutoscroll.stop();
    }
  };
}

export {createFullscreenUi};

export type {FullscreenUiOptions};
