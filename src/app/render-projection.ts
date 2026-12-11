/**
 * 会话投影：把会话事实折成一次绘制的输入。
 *
 * 两种后端读同一份投影，但各自决定怎么发帧：inline 只交接 footer 自身的命中区域，
 * fullscreen 还要合并标签快照与 hover 身份。因此这里只产出与后端无关的部分——
 * 「谁在接管可见投影」「主会话驻留快照何时同步给 renderer」这类领域规则只有这一份。
 */
import type {ActiveInputResolver} from './active-input-resolver';
import type {AppContext} from './state/app-context';
import type {MainTranscriptRenderState, PendingState, RenderOwner, RenderState, SubagentPendingState} from '../types/render';
import type {BtwConversationController} from './btw-conversation-controller';
import type {SubagentViewController} from './ui-controller/subagent-view-controller';
import type {SurfaceViewStore} from './command/surface-view-store';
import type {TerminalController} from '../types/app';

/**
 * 投影用到的绘制能力：只有驻留边界同步。
 *
 * 每帧都要把主会话后缀交给 renderer，让它在记录被逐出时释放原始引用——这件事对两种后端
 * 完全相同。具体绘制入口属于各后端自己的契约，因此不出现在共享投影的类型里。
 */
type ProjectionRenderer = {
  syncMainTranscript: (snapshot: MainTranscriptRenderState, pending: PendingState | null) => void;
};

/**
 * 投影来源：会话自己的状态、三份 owner 控制器与本会话的绘制入口。
 *
 * 全部字段在绘制时才读取：`getActiveInputResolver` 与 `getToolApproval` 对应的对象要在
 * `UiComponents` 装配之后才建立，因此这里保存的是读取方式而不是对象本身。
 */
type SessionProjection = {
  appContext: AppContext; // 会话状态与上次成功绘制的终端尺寸。
  btwConversation: BtwConversationController; // BTW 全视图的记录与后台活动摘要。
  getActiveInputResolver: () => ActiveInputResolver; // 输入仲裁稍后组装，绘制时才读取有效 surface。
  getHoveredRegionId: () => string | null; // 指针路由当前命中的区域身份；两种后端的列表行据此加高亮。
  getToolApproval: () => {isAllowAllForSession(): boolean} | null; // 会话级全量授权投影；审批面板稍后装配。
  renderer: ProjectionRenderer; // 本会话的绘制出口；投影只用到驻留边界同步。
  subagentView: SubagentViewController; // 子 Agent 窗口的当前 run 与只读记录。
  terminal: TerminalController; // 读取绘制后的终端尺寸，判断 resize 恢复边界。
  viewStore: SurfaceViewStore; // 当前 command session 的视图态来源。
};

/** 当前接管可见投影的 owner。 */
function resolveRenderOwner(sources: SessionProjection): RenderOwner {
  if (sources.subagentView.isActive()) {
    return 'view';
  }

  return sources.btwConversation.isActive() ? 'btw' : 'main';
}

/**
 * 从同一输入仲裁结果派生 footer surface，再按 owner 选择可见投影。
 *
 * 主会话驻留快照在这里统一同步给 renderer：后台压缩与逐出即使不可见也必须释放引用，
 * 但不得用主记录改变 BTW 或窗口的投影。返回的 owner 供调用方判断当前可见形态。
 */
function createSessionRenderState(sources: SessionProjection): {owner: RenderOwner; state: RenderState} {
  const {appContext, btwConversation, renderer, subagentView} = sources;
  const owner = resolveRenderOwner(sources);
  const inputResolver = sources.getActiveInputResolver();
  const commandSurface = inputResolver.getSurface(owner);
  const pointerConsumer = appContext.isMouseInteractionEnabled()
    ? inputResolver.getPointerConsumer()
    : null;
  const base = appContext.createRenderState({
    commandSurface,
    footerInteractionId: pointerConsumer?.id || null,
    toolApproval: sources.getToolApproval()
  });
  base.commandView = sources.viewStore.snapshot();
  base.hoveredRegionId = sources.getHoveredRegionId() || undefined;
  const mainTranscript = {
    records: appContext.transcriptContext.getResidentRecords(),
    baseRecordIndex: appContext.transcriptContext.baseRecordIndex,
    compaction: appContext.transcriptContext.compaction
  };
  renderer.syncMainTranscript(mainTranscript, base.pending);
  const view = owner === 'view' ? subagentView.getView()! : null;
  const activity = view?.selectedRun.activity;
  const pending: SubagentPendingState | null = activity && view ? {
    kind: 'subagent',
    runId: view.selectedRun.runId,
    agentName: activity.agentName,
    elapsedMs: activity.elapsedMs,
    phase: activity.phase,
    task: activity.task,
    ...(activity.draft === undefined ? {} : {draft: activity.draft}),
    ...(activity.toolName === undefined ? {} : {toolName: activity.toolName})
  } : null;
  const state = view
    ? {...base, streamingOwner: 'view', slashSuggestions: null, pendingMessage: null, pending, statusLine: base.commandSurface ? undefined : base.statusLine, subagentView: view}
    : owner === 'btw'
      ? btwConversation.createRenderState({...base, streamingOwner: 'btw'})
      : {
        ...base,
        streamingOwner: 'main',
        mainTranscript: {
          baseRecordIndex: mainTranscript.baseRecordIndex,
          compaction: mainTranscript.compaction
        }
      };

  return {owner, state};
}

/** 当前 owner 是否仍有需要周期重绘的计时活动。 */
function hasTimedActivity(sources: SessionProjection, owner: RenderOwner): boolean {
  if (owner === 'view') {
    return sources.subagentView.hasTimedActivity();
  }

  if (owner === 'btw') {
    return sources.btwConversation.hasTimedActivity();
  }

  return sources.appContext.turnContext.hasTimedActivity() || sources.appContext.subagentRunContext.hasTimedActivity();
}

export {
  createSessionRenderState,
  hasTimedActivity,
  resolveRenderOwner
};

export type {
  ProjectionRenderer,
  SessionProjection
};
