/**
 * fullscreen 装配：alternate screen 后端、它的绘制协调器、整屏页面预算与全部专属交互。
 *
 * 专属对象（状态栏浮层、context 用量卡、会话切换浮层、瞬时通知浮层、选区自动滚动）只在这里创建；
 * 它们仍接入共享的输入仲裁与终端清理，因此共享装配看不到这些具体控制器。
 * 整帧发布、视口滚动与标签快照也在这里交给 fullscreen 自己的协调器，不经过会话运行时。
 */
import {createFullscreenCommandHandlers} from '../../commands/fullscreen';
import {calculateCommandSurfaceMaxLines} from '../../render/footer';
import {surfaceScrollMetrics as sharedSurfaceScrollMetrics} from '../../render/footer/surface-metrics';
import {MIN_TRANSCRIPT_ROWS, resolveContentRows} from '../../render-fullscreen/frame-layout';
import {isPagePresentation, pageSurfaceBodyHeight} from '../../render-fullscreen/pages';
import {TranscriptHistorySource} from './transcript-history-source';
import {createFullscreenAppRenderer} from '../../render-fullscreen/app-renderer';
import {createFullscreenFramePainter} from '../../render-fullscreen/frame-painter';
import {calculateStatusSurfaceScrollMetrics, statusSurfaceBodyHeight} from '../../render-fullscreen/footer/status-surface';
import {writeClipboardText} from '../clipboard';
import {DirPickerController} from './ui-controller/dir-picker-controller';
import {NoticePopoverController} from './ui-controller/notice-popover-controller';
import {ContextPopoverController} from './ui-controller/context-popover-controller';
import {SessionPickerController} from './ui-controller/session-picker-controller';
import {StatusLinePopoverController} from './ui-controller/status-line-popover-controller';
import {createSelectionAutoscroll} from './selection-autoscroll';
import {createFullscreenRenderCoordinator} from './render-coordinator';

import type {CommandSurface} from '../../types/command';
import type {FullscreenFramePainter} from '../../render-fullscreen/frame-painter';
import type {ActiveFullscreenPopover} from '../../types/fullscreen-popover';
import type {PointerHandlerSink} from '../../types/pointer';
import type {UiComponents, UiPorts} from '../session-runtime';
import type {TabFrameRender} from '../../types/tabs';

/** 外壳注入的进程级依赖：绘制后端与视图可见性，与会话内部件分开传入。 */
type FullscreenUiDeps = {
  output: NodeJS.WriteStream; // alternate screen 后端的唯一输出目标。
  painter?: FullscreenFramePainter; // 进程级整帧绘制器；多标签外壳注入同一个，缺省自建。
  shouldPaint?: () => boolean; // 本标签此刻是否要把帧写出去；非活动标签的重绘只推进状态。
  tabFrame: () => TabFrameRender; // 标签栏与标签浮层快照；由外壳每帧现取。
};

/**
 * 创建 fullscreen 装配。
 *
 * 组装期只建立对象与引用，不绘制、不消费输入：所有回调都要等到共享装配完成接线后才会被调用。
 */
function createFullscreenUiComponents(deps: FullscreenUiDeps, ports: UiPorts): UiComponents & {notices: NonNullable<UiComponents['notices']>} {
  const {output} = deps;
  const {appContext} = ports;
  // 协调器要在 renderer 之后才能建（视口就是 renderer 的滚动端口），
  // 而各控制器只需要"请求一次重绘"这个闭包，因此延后到调用时再读取。
  const render = (): void => coordinator.render();
  // 只覆盖显示，不参与输入仲裁、不落盘；计时由共享 activity tick 推进。
  const noticePopover = new NoticePopoverController({
    getSessionGeneration: () => appContext.transcriptContext.getSessionGeneration(),
    onChange: render
  });
  const statusLinePopover = new StatusLinePopoverController({
    modelContext: appContext.modelContext,
    onChange: render,
    onError: (message: string) => ports.notify({level: 'error', text: message})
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
    onSwitch: ports.switchSession,
    onNewSession: ports.startNewSession,
    onChange: render
  });
  // 只持有浏览路径与焦点：目录读取与切换事务都走命令端口，与 `/cd` 同一份语义。
  const dirPicker = new DirPickerController({
    workspace: ports.workspace,
    switchTo: ports.switchWorkspace,
    onChange: render,
    onNotice: (message: string, level: 'info' | 'error') => ports.notify({level, text: message})
  });
  const painter = deps.painter ?? createFullscreenFramePainter(output);
  let paintedPopover: {
    owner: string; // 最后成功合成的会话浮层身份。
    instance: number | undefined; // 通知携带代次；其他浮层不使用代次。
    frameVersion: number; // 共享 painter 中该帧的版本，其他标签绘制后失效。
    columns: number; // 成功绘制时的终端列数。
    rows: number; // 成功绘制时的终端行数。
  } | null = null;

  /** 上一张成功绘制的帧必须属于当前浮层和当前终端尺寸；后台标签不能复用它。 */
  function wasPopoverPainted(owner: string, instance?: number): boolean {
    const size = ports.terminal.getSize();
    return deps.shouldPaint?.() !== false && paintedPopover?.owner === owner && paintedPopover.instance === instance &&
      paintedPopover.frameVersion === painter.frameVersion() &&
      paintedPopover.columns === size.columns && paintedPopover.rows === size.rows;
  }

  /** 当前输入消费者有权显示其浮层时优先，否则仅在输入空闲时读取通知。 */
  function getActivePopover(): ActiveFullscreenPopover | null {
    const resolver = ports.getActiveInput();
    const active = resolver.getActivePopover();
    if (active || resolver.resolve() !== null) return active;
    const notice = noticePopover.getView();
    return notice ? {owner: noticePopover.id, ...notice} : null;
  }

  const renderer = createFullscreenAppRenderer(output, {
    history: {
      source: new TranscriptHistorySource(appContext.transcriptContext),
      refresh: () => render(),
      internalError: error => ports.observation.transcriptScrollFailed({error}),
      unavailable: () => {
        if (!ports.isStopped()) {
          ports.notify({
            level: 'warning',
            text: '暂时无法读取会话历史，请再次滚动重试'
          });
        }
      }
    },
    getActivePopover,
    onPopoverPainted(popover, frame) {
      const size = ports.terminal.getSize();
      paintedPopover = popover
        ? {owner: popover.owner, instance: popover.instance, frameVersion: frame.version, columns: size.columns, rows: size.rows}
        : null;
    },
    painter,
    shouldPaint: deps.shouldPaint
  });
  const coordinator = createFullscreenRenderCoordinator({
    appContext,
    btwConversation: ports.btwConversation,
    getActiveInputResolver: ports.getActiveInput,
    getHoveredRegionId: () => ports.pointerRouter.hoveredRegionKey(),
    getToolApproval: ports.getToolApproval,
    isStopped: ports.isStopped,
    observation: ports.observation,
    pointerRouter: ports.pointerRouter,
    renderer,
    subagentView: ports.subagentView,
    // 滚动重绘与整帧写入走同一个 renderer：视口自己不发帧。
    viewport: {
      scroll: (direction, step) => renderer.scrollViewport(direction, step),
      toBottom: () => renderer.scrollViewportToBottom()
    },
    tabFrame: deps.tabFrame,
    terminal: ports.terminal,
    viewStore: ports.viewStore
  });
  // 自动滚动一行一步：滚轮的 3 行/次在持续拖动时跳得太快。
  const selectionAutoscroll = createSelectionAutoscroll({
    scroll: (direction) => coordinator.scrollTranscript(direction, 1)
  });

  /** 注册 fullscreen 专属指针处理：视口、拖选、composer 控件与浮层。 */
  function registerPointerHandlers(registry: PointerHandlerSink): void {
    registry.register({
      id: 'viewport',
      handleWheel(target, direction) {
        if (target.pane !== 'transcript') return;
        // 滚动也必须走协调器的帧发布路径，路由层才知道命中区域已经随滚动更新。
        coordinator.scrollTranscript(direction);
      }
    });
    registry.register({
      id: 'transcript-selection',
      /**
       * 按屏幕坐标和拖拽阶段更新选区；异常恢复沿用已记录范围，正常释放采用终点。
       * 非空完成结果走复制与通知；取消只停止自动滚动并清理高亮。
       */
      handleSelection(...[phase, point]) {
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
        if (phase === 'cancel') {
          selection.clearSelection();
          render();
          return;
        }

        // 异常恢复时坐标不代表释放位置，只能收尾上次已记录的范围。
        const text = phase === 'end'
          ? selection.endSelection(point.row, point.column)
          : selection.finishSelection();
        // 正常释放的终点可能停在上次 move 之后；恢复也须重绘最终高亮。
        render();
        if (!text) return;

        // 复制结果是"刚才那一下"的反馈，不进入 transcript；成功与否都走瞬时通知。
        const sessionGeneration = appContext.transcriptContext.getSessionGeneration();
        void writeClipboardText(text, {
          writeSequence: ports.terminal.writeSequence
        }).then((result) => {
          if (ports.isStopped() || appContext.transcriptContext.getSessionGeneration() !== sessionGeneration) return;
          ports.notify(result.ok
            ? {level: 'success', text: '已复制选区', detail: `${text.split('\n').length} 行已写入剪贴板。`}
            : {level: 'warning', text: '剪贴板不可用', detail: `复制选区失败：${result.error}`});
        });
      }
    });
    registry.register({
      id: 'transcript-fold',
      /** 只消费当前活动主会话的文字入口。悬停由 highlight 触发重绘。 */
      handlePointer(target, phase) {
        if (phase !== 'activate' || target.kind !== 'transcript' || target.action !== 'toggle_collapse' || !target.key) return;
        const popover = getActivePopover();
        if (!appContext.isMouseInteractionEnabled() || deps.shouldPaint?.() === false || deps.tabFrame().tabOverlay ||
            coordinator.currentOwner() !== 'main' || (popover && popover.owner !== noticePopover.id)) return;
        coordinator.toggleTurn(target.key);
      }
    });
    registry.register({
      id: 'composer',
      handlePointer(target, phase) {
        // 只在激活时生效；hover 由 highlight 语义交给一次重绘。
        if (phase !== 'activate' || target.kind !== 'composer' || !appContext.isMouseInteractionEnabled() ||
            deps.shouldPaint?.() === false || deps.tabFrame().tabOverlay) return;

        if (target.control === 'scroll_bottom') {
          coordinator.scrollTranscriptToBottom();
          return;
        }

        // modal 或只读子 Agent 视图可能已接管，但上一帧仍有主会话的状态栏区域。
        const blocked = ports.subagentView.isActive() || ports.getActiveInput().resolve()?.isModal === true;

        // 会话切换只在空闲态发生：运行中点击只给一条提示，不排队、不中断。
        if (target.control === 'session') {
          if (blocked) return;
          if (appContext.turnContext.responding) {
            ports.notify({level: 'warning', text: '正在生成回答，稍后再切换会话'});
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

        // 目录浮层会迁移当前会话的 journal：运行中只提示，不排队、不打断回合。
        if (target.control === 'dir') {
          if (blocked) return;
          // 渲染层已不给 `/btw` 帧产出该区域；这里只兜「owner 已切走、新帧尚未绘制」的残留区域。
          if (coordinator.currentOwner() !== 'main') return;
          if (appContext.turnContext.responding) {
            ports.notify({level: 'warning', text: '正在生成回答，稍后再切换目录'});
            return;
          }
          dirPicker.open();
          return;
        }

        if (!blocked) statusLinePopover.open(target.control);
      }
    });

    // 浮层命中同时校验当前赢家、实时开关与成功绘制的帧；旧区域仍可拦截但不能执行。
    for (const handler of ports.getActiveInput().createPopoverPointerHandlers((owner) =>
      appContext.isMouseInteractionEnabled() && !deps.tabFrame().tabOverlay && wasPopoverPainted(owner)
    )) {
      registry.register(handler);
    }
    registry.register({
      id: noticePopover.id,
      handlePointer(target, phase) {
        if (phase !== 'activate' || target.kind !== 'notice') return;
        // 旧帧仍可拦截点击，但配置、标签或输入优先级改变后不能关闭新通知。
        if (!appContext.isMouseInteractionEnabled() || deps.shouldPaint?.() === false ||
            ports.getActiveInput().resolve() !== null || deps.tabFrame().tabOverlay ||
            !wasPopoverPainted(noticePopover.id, target.instance)) return;
        noticePopover.handlePointer(target, phase);
      }
    });
  }

  return {
    renderer: coordinator,
    surfaces: {
      policy: {
        // 整屏页面与 footer surface 共用同一判定：页面用整屏主体预算，footer surface 让出会话窗口预留行。
        presentation: (surface: CommandSurface) => isPagePresentation(surface) ? 'page' : 'surface',
        bodyHeight: (rows, surface) => {
          // 标签栏占用整帧首行：页面渲染器与视图端口只看到标签栏以下的可用行数。
          const contentRows = resolveContentRows(rows);
          return isPagePresentation(surface)
            ? pageSurfaceBodyHeight(surface, contentRows)
            : surface.kind === 'status'
              ? statusSurfaceBodyHeight(contentRows, MIN_TRANSCRIPT_ROWS)
              : calculateCommandSurfaceMaxLines(contentRows, MIN_TRANSCRIPT_ROWS);
        },
        scrollMetrics: (surface, viewport, metricsOptions) => surface.kind === 'status'
          ? calculateStatusSurfaceScrollMetrics(surface, viewport, metricsOptions)
          : sharedSurfaceScrollMetrics(surface, viewport, metricsOptions)
      },
      selectCommandHandlers: (defaults) => createFullscreenCommandHandlers(defaults)
    },
    notices: {
      sink: noticePopover,
      tick(elapsedMs: number): void {
        const notice = noticePopover.getView();
        // 只信任完成绘制的当前实例；输入刚被接管时旧帧也不能继续推进计时。
        const visible = notice !== null && ports.getActiveInput().resolve() === null &&
          !deps.tabFrame().tabOverlay && wasPopoverPainted(noticePopover.id, notice.instance);
        if (noticePopover.tick(elapsedMs, visible)) render();
      }
    },
    interaction: {
      // 固定顺序：状态栏列表浮层、context 用量卡、会话切换浮层、目录浮层；四者互斥，顺序只用于稳定优先级链。
      inputConsumers: [statusLinePopover, contextPopover, sessionPicker, dirPicker],
      registerPointerHandlers,
      /** 先取消路由中捕获的拖选（包括零长度），否则清除已完成的非空选区；返回是否消费 Esc。 */
      clearSelection(): boolean {
        if (ports.pointerRouter.cancelDrag()) return true;
        const selection = renderer.selection;
        if (!selection.hasSelection()) return false;
        selectionAutoscroll.stop();
        selection.clearSelection();
        return true;
      },
      stopInteractions(): void {
        renderer.disposeHistory();
        selectionAutoscroll.stop();
      }
    }
  };
}

export {createFullscreenUiComponents};

export type {FullscreenUiDeps};
