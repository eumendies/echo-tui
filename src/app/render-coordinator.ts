import type {TerminalController} from '../types/app';
import type {AppRenderer, RenderState} from '../types/render';
import type {PointerFrame} from '../types/pointer';
import type {TranscriptRecord} from '../types/transcript';
import type {Observation} from '../observation/observation';
import type {ActiveInputResolver} from './active-input-resolver';
import type {BtwConversationController} from './btw-conversation-controller';
import type {PointerRouter} from './pointer/pointer-router';
import type {AppContext} from './state/app-context';
import type {SubagentViewController} from './subagent-view-controller';
import type {SurfaceViewStore} from './command/surface-view-store';

type RenderCoordinatorOptions = {
  appContext: AppContext; // 主会话状态与上次成功绘制的终端尺寸。
  btwConversation: BtwConversationController; // BTW 全视图的记录与后台活动摘要。
  getActiveInputResolver: () => ActiveInputResolver; // 输入仲裁稍后组装，绘制时才读取有效 surface。
  getFooterPointer: () => PointerRouter | null; // 指针路由稍后组装；每帧写入成功后同步区域与 hover。
  isStopped: () => boolean; // 退出后禁止任何迟到回调重新写入终端。
  observation: Observation; // 记录主会话批量投影与 resize 恢复事实。
  renderer: AppRenderer; // 持有终端增量绘制和破坏性恢复的实际 renderer。
  subagentView: SubagentViewController; // 子 Agent 窗口的当前 run 与只读记录。
  terminal: TerminalController; // 读取绘制后的终端尺寸，判断 resize 恢复边界。
  toolApproval: {isAllowAllForSession(): boolean}; // 主会话渲染状态所需的审批投影；只需会话级全量授权判定。
  viewport?: ViewportScrollPort; // 仅 fullscreen 装配注入的会话视口；inline 没有可滚动的会话窗口。
  viewStore: SurfaceViewStore; // 当前 command session 的视图态来源。
};

/** 会话视口滚动端口：返回重绘后的新帧，null 表示已到边界或已在跟随态而无需绘制。 */
type ViewportScrollPort = {
  scroll: (direction: 'up' | 'down', step?: number) => PointerFrame | null; // 移动视口；`step` 只给拖拽边界自动滚动用（单行）。
  toBottom: () => PointerFrame | null; // 回到跟随态。
};

/**
 * 收拢三种 owner 的投影、增量记录和终端尺寸恢复；输入和生命周期由组合根负责。
 */
function createRenderCoordinator(options: RenderCoordinatorOptions) {
  const {appContext, btwConversation, observation, renderer, subagentView, terminal, toolApproval} = options;

  /** 当前接管可见投影的 owner；view 优先于 btw，都不活跃时为 main。 */
  function currentOwner(): 'view' | 'btw' | 'main' {
    if (subagentView.isActive()) return 'view';
    return btwConversation.isActive() ? 'btw' : 'main';
  }

  /** 从同一输入仲裁结果派生 footer surface 和鼠标身份，再按 owner 选择可见投影。 */
  function createRenderState(): RenderState {
    const owner = currentOwner();
    const inputResolver = options.getActiveInputResolver();
    const commandSurface = inputResolver.getSurface(owner);
    const pointerConsumer = appContext.isMouseInteractionEnabled()
      ? inputResolver.getPointerConsumer()
      : null;
    const base = appContext.createRenderState({
      commandSurface,
      footerInteractionId: pointerConsumer?.id || null,
      toolApproval
    });
    // hover 高亮属于渲染态：由指针路由回填，供自绘控件在下一帧读取。
    const hoveredRegionId = options.getFooterPointer()?.hoveredRegionKey();
    if (hoveredRegionId) {
      base.hoveredRegionId = hoveredRegionId;
    }
    base.commandView = options.viewStore.snapshot();
    const mainTranscript = {
      records: appContext.transcriptContext.getResidentRecords(),
      baseRecordIndex: appContext.transcriptContext.baseRecordIndex,
      compaction: appContext.transcriptContext.compaction
    };
    // 后台主会话压缩也必须释放 renderer 引用，但不能用主记录改变 BTW/窗口的投影。
    renderer.syncMainTranscript(mainTranscript, base.pending);
    if (owner === 'view') {
      return subagentView.createRenderState({...base, streamingOwner: 'view'});
    }
    return owner === 'btw'
      ? btwConversation.createRenderState({...base, streamingOwner: 'btw'})
      : {
        ...base,
        streamingOwner: 'main',
        mainTranscript: {
          baseRecordIndex: mainTranscript.baseRecordIndex,
          compaction: mainTranscript.compaction
        }
      };
  }

  /** 将已绘制的 footer frame 同步给鼠标控制器，再记录此次绘制的终端尺寸。 */
  function finishFrame(frame: PointerFrame | undefined): void {
    if (frame) options.getFooterPointer()?.update(frame);
    const terminalSize = terminal.getSize();
    appContext.renderContext.previousColumns = terminalSize.columns;
    appContext.renderContext.previousRows = terminalSize.rows;
  }

  /** 首帧写入 banner 与 footer，并建立 resize 和鼠标校准的初始尺寸。 */
  function renderInitial(): void {
    if (options.isStopped()) return;
    const snapshot = renderer.renderInitial({
      bannerContext: appContext.renderContext.createBannerContext(),
      ...createRenderState()
    });
    finishFrame(snapshot);
  }

  /** 提交流式稳定前缀；非当前 owner 的流式结果只重绘当前可见 footer。 */
  function render(
    finalizeRecord?: Extract<TranscriptRecord, {role: 'assistant' | 'reasoning_summary'}>,
    owner?: 'main' | 'btw'
  ): void {
    if (options.isStopped()) return;
    const visibleOwner = currentOwner();
    const snapshot = renderer.render(createRenderState(), owner === undefined || owner === visibleOwner ? finalizeRecord : undefined);
    finishFrame(snapshot);
  }

  /** 只在当前 owner 的计时状态可见且没有静态 modal 接管 footer 时周期重绘。 */
  function renderTimedActivity(): void {
    if (options.isStopped()) return;
    const owner = currentOwner();
    const hasTimedActivity = owner === 'view'
      ? subagentView.hasTimedActivity()
      : owner === 'btw'
        ? btwConversation.hasTimedActivity()
        : appContext.turnContext.hasTimedActivity() || appContext.subagentRunContext.hasTimedActivity();
    if (!hasTimedActivity || options.getActiveInputResolver().getActiveModalSurface()) return;
    render();
  }

  /** 按当前 owner 增量投影已落入会话状态的记录，保留主会话 tool pair 的批处理。 */
  function renderRecords(records: TranscriptRecord[], owner: 'main' | 'btw'): void {
    if (options.isStopped() || records.length === 0) return;
    if (owner === 'main') observation.transcriptBatchRendered({records});

    // 窗口命中当前 run 的记录时必须重绘 body；其余 owner 的记录仅刷新 footer。
    if (subagentView.isActive()) {
      if (owner === 'main' && subagentView.appendRecords(records)) renderResizeRecovery();
      else render();
      return;
    }

    if (owner !== currentOwner()) {
      render();
      return;
    }

    const snapshot = renderer.renderRecords({records, ...createRenderState()});
    finishFrame(snapshot);
  }

  /**
   * 会话窗口滚动：滚动重绘同样产生新帧，必须经 finishFrame 发布，否则命中区域会落后于屏幕。
   * 返回是否真的滚动，调用方（拖拽边界自动滚动）据此判定是否已经到缓冲边界。
   */
  function scrollTranscript(direction: 'up' | 'down', step?: number): boolean {
    if (options.isStopped()) return false;
    const snapshot = options.viewport?.scroll(direction, step);
    if (!snapshot) return false;
    finishFrame(snapshot);
    return true;
  }

  /** 会话窗口回到尾部：同样产生新帧，必须经 finishFrame 发布，使「回到底部」控件立即失效。 */
  function scrollTranscriptToBottom(): void {
    if (options.isStopped()) return;
    const snapshot = options.viewport?.toBottom();
    if (snapshot) finishFrame(snapshot);
  }

  /** 清屏后按当前 owner 重建投影；主会话仅使用驻留后缀，不读取 journal，并重新校准 footer。 */
  function renderResizeRecovery(): void {
    if (options.isStopped()) return;
    observation.resizeRecovered({recordCount: appContext.transcriptContext.getRecordCount(), terminalSize: terminal.getSize()});
    const owner = currentOwner();
    // 窗口投影当前 run 的稳定记录，流式 draft 由 footer pending 呈现；只有 BTW 覆盖 banner 形态。
    const snapshot = renderer.renderDestructive({
      bannerContext: owner === 'btw'
        ? {...appContext.renderContext.createBannerContext(), variant: 'btw', parentActivity: btwConversation.getParentActivity()}
        : appContext.renderContext.createBannerContext(),
      records: owner === 'view' ? subagentView.getViewRecords() : owner === 'btw' ? btwConversation.getRecords() : appContext.transcriptContext.getResidentRecords(),
      skipParallelSubagentFilter: owner === 'view',
      ...createRenderState()
    });
    finishFrame(snapshot);
  }

  /** 列宽或行数变化都会使当前 footer 坐标失效，需清屏恢复；未变化时不重复绘制。 */
  function handleResize(): void {
    if (options.isStopped()) return;
    const terminalSize = terminal.getSize();
    if (terminalSize.columns !== appContext.renderContext.previousColumns || terminalSize.rows !== appContext.renderContext.previousRows) {
      renderResizeRecovery();
    }
  }

  return {currentOwner, handleResize, render, renderInitial, renderRecords, renderResizeRecovery, renderTimedActivity, scrollTranscript, scrollTranscriptToBottom};
}

export {createRenderCoordinator};

export type {ViewportScrollPort};
