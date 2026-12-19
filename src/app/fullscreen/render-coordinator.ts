/**
 * fullscreen 绘制协调：把会话投影交给整帧绘制器，并维护会话视口。
 *
 * 与 inline 的差别是结构性的：每帧都是一次整屏写入并发布屏幕绝对命中区域，
 * 标签栏与 hover 身份必须进入渲染状态，视口滚动会产生新帧。这些都不存在"缺省能力"，
 * 因此标签快照与视口端口在这里是必选输入，而不是可选能力。
 */
import {createSessionRenderState, hasTimedActivity, resolveRenderOwner} from '../render-projection';

import type {FullscreenAppRenderer} from '../../render-fullscreen/app-renderer';
import type {PointerFrame} from '../../types/pointer';
import type {PointerRouter} from '../pointer/pointer-router';
import type {RenderCoordinator} from '../../types/app';
import type {SessionProjection} from '../render-projection';
import type {Observation} from '../../observation/observation';
import type {FullscreenRenderState, RenderState} from '../../types/render';
import type {TabFrameRender} from '../../types/tabs';
import type {TranscriptRecord} from '../../types/transcript';

/** 会话视口滚动端口：返回重绘后的新帧，null 表示已到边界或已在跟随态而无需绘制。 */
type ViewportScrollPort = {
  scroll: (direction: 'up' | 'down', step?: number) => PointerFrame | null; // 移动视口；`step` 只给拖拽边界自动滚动用（单行）。
  toBottom: () => PointerFrame | null; // 回到跟随态。
};

/** fullscreen 协调器的输入：会话投影加上整帧绘制入口、退出、观测、标签快照与视口。 */
type FullscreenRenderCoordinatorOptions = Omit<SessionProjection, 'renderer'> & {
  renderer: FullscreenAppRenderer; // 整帧绘制入口；非活动标签的重绘返回 null。
  isStopped: () => boolean; // 退出后禁止任何迟到回调重新写入终端。
  observation: Observation; // 记录主会话批量投影与 resize 恢复事实。
  pointerRouter: PointerRouter; // 每帧写入成功后同步屏幕绝对原点与 hover。
  tabFrame: () => TabFrameRender; // 标签栏与标签浮层快照；外壳每帧现取，会话状态里不保留副本。
  viewport: ViewportScrollPort; // 本会话的滚动窗口；fullscreen 恒有，不需要缺省实现。
};

/** fullscreen 的绘制入口：共享的推进入口，另加只有它有会话视口才需要的两个滚动方法。 */
type FullscreenRenderCoordinator = RenderCoordinator & {
  toggleTurn: (key: string) => void; // 切换运行过程并同步最新屏幕坐标。
  scrollTranscript: (direction: 'up' | 'down', step?: number) => boolean; // 滚动会话视口并发布新帧；返回是否真的滚动。
  scrollTranscriptToBottom: () => void; // 回到跟随态并发布新帧。
};

/**
 * 创建 fullscreen 绘制协调器。
 *
 * 组装期只接线不绘制：所有方法都由外壳在 start() 之后推动。
 */
function createFullscreenRenderCoordinator(options: FullscreenRenderCoordinatorOptions): FullscreenRenderCoordinator {
  const {appContext, observation, pointerRouter, renderer, subagentView, terminal} = options;

  /** 在共享投影之上补 fullscreen 专属字段。 */
  function createRenderState(): FullscreenRenderState {
    return {...createSessionRenderState(options).state, ...fullscreenExtras()};
  }

  /**
   * 将已绘制的整帧交给指针路由，再记录此次绘制的终端尺寸。
   *
   * 没有帧（后台标签：`shouldPaint` 为假）时什么都不记：尺寸记账代表「屏幕已经按这个尺寸
   * 重排过」，后台标签并没有重排，记账会让它在激活时误判「尺寸没变」而跳过恢复。
   */
  function finishFrame(frame: PointerFrame | null): void {
    if (!frame) {
      return;
    }

    pointerRouter.update(frame);
    const terminalSize = terminal.getSize();
    appContext.renderContext.previousColumns = terminalSize.columns;
    appContext.renderContext.previousRows = terminalSize.rows;
  }

  /** 启动首帧写入 banner 与 footer，并建立 resize 与鼠标校准的初始尺寸。 */
  function renderInitial(): void {
    if (options.isStopped()) return;
    finishFrame(renderer.renderInitial({
      bannerContext: appContext.renderContext.createBannerContext(),
      ...createRenderState()
    }));
  }

  /** 提交流式稳定前缀；非当前 owner 的流式结果只重绘当前可见 footer。 */
  function render(
    finalizeRecord?: Extract<TranscriptRecord, {role: 'assistant' | 'reasoning_summary'}>,
    owner?: 'main' | 'btw'
  ): void {
    if (options.isStopped()) return;
    const visibleOwner = resolveRenderOwner(options);
    finishFrame(renderer.render(
      createRenderState(),
      owner === undefined || owner === visibleOwner ? finalizeRecord : undefined
    ));
  }

  /** 当前 owner 仍有计时活动时周期重绘。标签栏亮带不属于这条路径，由外壳的 activity tick 单独推进。 */
  function renderTimedActivity(): void {
    if (options.isStopped()) return;
    if (!hasTimedActivity(options, resolveRenderOwner(options))) return;
    render();
  }

  /** 按当前 owner 增量投影已落入会话状态的记录，保留主会话 tool pair 的批处理。 */
  function renderRecords(records: TranscriptRecord[], owner: 'main' | 'btw'): void {
    if (options.isStopped() || records.length === 0) return;
    if (owner === 'main') observation.transcriptBatchRendered({records});

    // 窗口持有选中运行的事件数组；普通追加只更新其内容，不重置视口。
    if (subagentView.isActive()) {
      if (owner === 'main') subagentView.appendRecords(records);
      render();
      return;
    }

    if (owner !== resolveRenderOwner(options)) {
      render();
      return;
    }

    finishFrame(renderer.renderRecords({records, ...createRenderState()}));
  }

  /**
   * 会话窗口滚动：滚动重绘同样产生新帧，必须经 finishFrame 发布，否则命中区域会落后于屏幕。
   * 返回是否真的滚动，调用方（拖拽边界自动滚动）据此判定是否已经到缓冲边界。
   */
  function scrollTranscript(direction: 'up' | 'down', step?: number): boolean {
    if (options.isStopped()) return false;
    const snapshot = options.viewport.scroll(direction, step);
    if (!snapshot) return false;
    finishFrame(snapshot);
    return true;
  }

  /** 会话窗口回到尾部：同样产生新帧，必须经 finishFrame 发布，使「回到底部」控件立即失效。 */
  function scrollTranscriptToBottom(): void {
    if (options.isStopped()) return;
    const snapshot = options.viewport.toBottom();
    if (snapshot) finishFrame(snapshot);
  }

  /**
   * 整屏重建：banner + 当前 owner 的历史 + footer，本帧强制重写每一行。
   *
   * 只负责重建，不附带观测事实：尺寸变化与「首帧就要带恢复出的历史」都走这里，
   * 但只有前者是一次真正的 resize 恢复，因此由调用点决定要不要记那条事实。
   */
  function renderFullSnapshot(): void {
    if (options.isStopped()) return;
    const {owner, state} = createSessionRenderState(options);
    // 窗口投影当前 run 的稳定记录，流式 draft 由 footer pending 呈现；只有 BTW 覆盖 banner 形态。
    finishFrame(renderer.renderDestructive({
      bannerContext: owner === 'btw'
        ? {...appContext.renderContext.createBannerContext(), variant: 'btw', parentActivity: options.btwConversation.getParentActivity()}
        : appContext.renderContext.createBannerContext(),
      records: owner === 'view' ? state.subagentView!.records : owner === 'btw' ? options.btwConversation.getRecords() : appContext.transcriptContext.getResidentRecords(),
      ...state,
      ...fullscreenExtras()
    }));
  }

  /** 尺寸变化后的整屏恢复：重建之外再记一条 resize 事实。 */
  function renderResizeRecovery(): void {
    if (options.isStopped()) return;
    observation.resizeRecovered({recordCount: appContext.transcriptContext.getRecordCount(), terminalSize: terminal.getSize()});
    renderFullSnapshot();
  }

  /** 列宽或行数变化都会使当前 footer 坐标失效，需清屏恢复；未变化时不重复绘制。 */
  function handleResize(): void {
    if (options.isStopped()) return;
    const terminalSize = terminal.getSize();
    if (terminalSize.columns !== appContext.renderContext.previousColumns || terminalSize.rows !== appContext.renderContext.previousRows) {
      renderResizeRecovery();
    }
  }

  /**
   * fullscreen 专属渲染态：运行过程、鼠标开关与标签快照。
   *
   * 只有整帧后端读取：标签快照（含悬停预览）由外壳每帧现取，鼠标开关决定可选交互是否产出区域；
   * 因此它们既不属于共享投影，也不需要出现在 inline 的渲染状态里。
   */
  function fullscreenExtras(): Omit<FullscreenRenderState, keyof RenderState> {
    const tabFrame = options.tabFrame();

    return {
      ...(options.btwConversation.isActive() && !subagentView.isActive()
        ? {btwBaseRecordIndex: options.btwConversation.releasedRecordCount} : {}),
      mainTurnStartIndex: appContext.turnContext.activeAssistantTurn?.userRecordIndex,
      mainTurnActive: appContext.turnContext.canInterruptAssistantTurn(),
      mouseInteractionEnabled: appContext.isMouseInteractionEnabled(),
      tabBar: tabFrame.tabBar,
      ...(tabFrame.tabOverlay ? {tabOverlay: tabFrame.tabOverlay} : {}),
      ...(tabFrame.preview ? {tabPreview: tabFrame.preview} : {})
    };
  }

  return {
    usesConfiguredHistoryBudget: false,
    clearFooter: () => renderer.clearFooter(),
    currentOwner: () => resolveRenderOwner(options),
    handleResize,
    render,
    renderFullSnapshot,
    renderInitial,
    renderRecords,
    renderResizeRecovery,
    renderTimedActivity,
    /** 每次切换都要发布新帧，否则下一次点击会继续命中旧位置。 */
    toggleTurn(key) {
      if (!options.isStopped()) finishFrame(renderer.toggleTurn(key));
    },
    scrollTranscript,
    scrollTranscriptToBottom
  };
}

export {createFullscreenRenderCoordinator};

export type {FullscreenRenderCoordinator, FullscreenRenderCoordinatorOptions, ViewportScrollPort};
