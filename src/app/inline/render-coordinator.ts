/**
 * inline 绘制协调：把会话投影就地追加进宿主 scrollback。
 *
 * inline 没有整帧、没有会话视口，也没有标签栏，因此这里只有三个动作：取投影、调 renderer 的
 * 追加入口、把 footer 自己的命中区域交给指针路由。fullscreen 的整帧发布、视口滚动与标签栏
 * 都不在这个文件里，改动 fullscreen 的帧几何不需要看这里。
 */
import {createSessionRenderState, hasTimedActivity, resolveRenderOwner} from '../render-projection';

import type {InlineAppRenderer} from '../../render/app-renderer';
import type {PointerFrame} from '../../types/pointer';
import type {PointerRouter} from '../pointer/pointer-router';
import type {RenderCoordinator} from '../../types/app';
import type {SessionProjection} from '../render-projection';
import type {Observation} from '../../observation/observation';
import type {TranscriptRecord} from '../../types/transcript';

/** inline 协调器的输入：会话投影加上本后端绘制入口、退出、观测与指针路由。 */
type InlineRenderCoordinatorOptions = Omit<SessionProjection, 'renderer'> & {
  renderer: InlineAppRenderer; // inline 就地追加的绘制入口；每次调用都会写出一个 footer 帧。
  isStopped: () => boolean; // 退出后禁止任何迟到回调重新写入终端。
  observation: Observation; // 记录主会话批量投影与 resize 恢复事实。
  pointerRouter: PointerRouter; // 每帧写入成功后同步 footer 原点与 hover。
};

/** inline 的绘制入口：共享的推进入口本身，inline 不额外增加任何能力。 */
type InlineRenderCoordinator = RenderCoordinator;

/**
 * 创建 inline 绘制协调器。
 *
 * 组装期只接线不绘制：所有方法都由外壳在 start() 之后推动。
 */
function createInlineRenderCoordinator(options: InlineRenderCoordinatorOptions): InlineRenderCoordinator {
  const {appContext, observation, pointerRouter, renderer, subagentView, terminal} = options;

  /** 将已绘制的 footer 帧交给鼠标控制器，再记录此次绘制的终端尺寸。 */
  function finishFrame(frame: PointerFrame): void {
    pointerRouter.update(frame);
    const terminalSize = terminal.getSize();
    appContext.renderContext.previousColumns = terminalSize.columns;
    appContext.renderContext.previousRows = terminalSize.rows;
  }

  /** 首帧写入 banner 与 footer，并建立 resize 与鼠标校准的初始尺寸。 */
  function renderInitial(): void {
    if (options.isStopped()) return;
    const {state} = createSessionRenderState(options);
    finishFrame(renderer.renderInitial({
      bannerContext: appContext.renderContext.createBannerContext(),
      ...state
    }));
  }

  /** 提交流式稳定前缀；非当前 owner 的流式结果只重绘当前可见 footer。 */
  function render(
    finalizeRecord?: Extract<TranscriptRecord, {role: 'assistant' | 'reasoning_summary'}>,
    owner?: 'main' | 'btw'
  ): void {
    if (options.isStopped()) return;
    const {owner: visibleOwner, state} = createSessionRenderState(options);
    finishFrame(renderer.render(state, owner === undefined || owner === visibleOwner ? finalizeRecord : undefined));
  }

  /** 只在当前 owner 的计时状态可见且没有静态 modal 接管 footer 时周期重绘。 */
  function renderTimedActivity(): void {
    if (options.isStopped()) return;
    if (!hasTimedActivity(options, resolveRenderOwner(options))) return;
    if (options.getActiveInputResolver().getActiveModalSurface()) return;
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

    if (owner !== resolveRenderOwner(options)) {
      render();
      return;
    }

    const {state} = createSessionRenderState(options);
    finishFrame(renderer.renderRecords({records, ...state}));
  }

  /**
   * 整屏重建：banner + 当前 owner 的历史 + footer，本帧强制重写每一行。
   *
   * 只负责重建，不附带观测事实：inline 的 resize 恢复走这里，但那条事实由恢复入口自己记。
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
      skipParallelSubagentFilter: owner === 'view',
      ...state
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

  return {
    usesConfiguredHistoryBudget: true,
    clearFooter: () => renderer.clearFooter(),
    currentOwner: () => resolveRenderOwner(options),
    handleResize,
    render,
    renderFullSnapshot,
    renderInitial,
    renderRecords,
    renderResizeRecovery,
    renderTimedActivity
  };
}

export {createInlineRenderCoordinator};

export type {InlineRenderCoordinator, InlineRenderCoordinatorOptions};
