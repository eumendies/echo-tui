/**
 * 会话运行时：一个标签内的全部可变会话状态与控制器。
 *
 * 外壳只持有进程级资源（终端、stdout、共享 store、后台任务、MCP、hooks、observation），
 * 每个运行时独占 `AppContext`、提交控制器、命令面板、审批/提问、文件选择、通知，以及本后端的 `UiComponents` 装配。
 * 工厂只装配对象，不绘制、不消费 stdin：首帧、重绘时机与输入分发仍由外壳推动。
 */
import {createBackgroundTaskNotice} from '../tools/background-bash';
import {runBashCommand} from '../tools/bash-command-runner';
import {createToolResultStore} from '../tools/tool-result-offloading';
import {getText} from '../input/composer';
import {createDefaultSlashCommandHandlers, createSlashCommandDescriptors, resolveSlashCommand} from '../commands/resolve-slash-command';
import {runAssistantTurn} from './assistant-turn-runner';
import {ComposerSubmissionController} from './composer-submission-controller';
import {createCommandHost} from './command/command-host';
import {createCommandRuntime} from './command/command-runtime';
import {SurfaceViewStore} from './command/surface-view-store';
import {createViewCommandPort} from './command/view-command-port';
import {AppContext} from './state/app-context';
import {FilePickerController} from './ui-controller/file-picker-controller';
import {ToolApprovalPrompt} from './ui-controller/tool-approval-prompt';
import {UserQuestionPrompt} from './ui-controller/user-question-prompt';
import {BtwConversationController} from './btw-conversation-controller';
import {SubagentViewController} from './ui-controller/subagent-view-controller';
import {createToolApprovalReviewer} from './tool-approval/resolver';
import {createSessionTitleGenerator} from './session-title-generator';
import {createActiveInputRouting} from './active-input-resolver';
import {createNoticeEmitter} from './notice-emitter';

import type {RunAgent} from '../types/agent';
import type {CommandSurface, CommandWorkspaceBrowsePort, CommandWorkspaceSwitchResult, MatchableCommandHandler, SurfaceScrollMetrics, SurfaceViewport} from '../types/command';
import type {LifecycleHookDispatcher} from '../types/hooks';
import type {AssistantTurnScope, Observation} from '../observation/observation';
import type {UsageStore} from '../types/usage';
import type {SessionApprovalsStore} from '../types/session-approvals';
import type {RenderCoordinator, TerminalController} from '../types/app';
import type {BackgroundTaskManager, BackgroundTaskView} from '../types/background-task';
import type {TuiTheme} from '../config/theme-config';
import type {UserConfigChange, UserConfigContext} from '../config/user-config-context';
import type {McpManager} from '../mcp/manager';
import type {TranscriptStore} from '../types/transcript';
import type {InputPorts} from './input-event-controller';
import type {UiInputController} from './ui-controller/ui-controller';
import type {ActiveInputResolver, InputConsumer} from './active-input-resolver';
import type {AssistantTurnSubmission} from './composer-submission-controller';
import type {PointerHandlerRegistry} from './pointer/handler-registry';
import type {PointerRouter} from './pointer/pointer-router';
import type {PointerHandlerSink} from '../types/pointer';
import type {AssistantTurnOutcome} from './assistant-turn-runner';
import type {TransientNotice} from '../types/notice';
import type {NoticeSink} from './notice-emitter';
/** 配置 revision 落到会话状态后需要的重绘方式；具体帧仍由外壳决定。 */
type SessionConfigRedraw = 'none' | 'footer' | 'recovery';

/**
 * 可滚动 surface 的呈现形态与内容区高度。
 *
 * 命令端口计算滚动上界与绘制层实际排版必须读同一份推导，否则 surface 末行滚不到、
 * resize 之后的上界也会与实际可用行数脱节。这里只描述形状，具体数值由外壳按后端提供。
 */
type SurfacePolicy = {
  presentation: (surface: CommandSurface) => 'surface' | 'page'; // footer surface 还是整屏页面。
  bodyHeight: (rows: number, surface: CommandSurface) => number; // 当前终端行数下该 surface 的可用内容行。
  scrollMetrics?: (surface: CommandSurface, viewport: SurfaceViewport, options?: {theme?: TuiTheme}) => SurfaceScrollMetrics; // 后端专属滚动上界；缺省使用共享实现。
};

/** 这个后端怎么摆 command surface：呈现形态与内容区高度，以及命令表里哪些命令是后端特化的。 */
type UiSurfaces = {
  policy: SurfacePolicy; // 与绘制同源的呈现与预算推导。
  selectCommandHandlers: (defaults: MatchableCommandHandler[]) => MatchableCommandHandler[]; // 命令覆盖；执行、识别与 slash 建议共用返回值。
};

/** 瞬时通知出口与驻留计时；没有浮层的后端不提供。 */
type UiNotices = {
  sink: NoticeSink; // 瞬时通知落点。
  tick: (elapsedMs: number) => void; // 推进驻留计时。
};

/** 后端挂到输入链与指针上的东西；没有对应能力的后端不提供那一项。 */
type UiInteraction = {
  inputConsumers: readonly InputConsumer[]; // 插入共享优先级链固定位置的后端专属消费者。
  registerPointerHandlers?: (sink: PointerHandlerSink) => void; // 后端专属指针处理；没有鼠标区域的后端不提供。
  clearSelection?: () => boolean; // 清除会话窗口选区；没有选区的后端不提供。
  stopInteractions?: () => void; // 终端交还前停止后端专属的持续动作；没有持续动作的后端不提供。
};

/**
 * 外壳装配出来的 UI：绘制入口与三组能力。
 *
 * 这是装配期产物，不是运行期的一层：运行时拿到后按用途分组取用，绘制链路只经过
 * `renderer`，其余部件在各自的使用点出现。
 */
type UiComponents = {
  renderer: RenderCoordinator; // 绘制推进入口。
  surfaces: UiSurfaces; // 呈现与命令能力。
  notices?: UiNotices; // 瞬时通知；缺省表示该后端没有浮层，通知退化为可追溯记录。
  interaction: UiInteraction; // 输入与指针扩展。
};

/**
 * 外壳注入给 UI 装配的会话内部件。
 *
 * 装配期只保存引用，不在构造过程中调用它们：绘制协调器与输入仲裁都要在 UI 之后建立。
 */
type UiPorts = {
  appContext: AppContext; // 会话状态来源。
  btwConversation: BtwConversationController; // BTW 全视图的记录与后台活动摘要。
  getActiveInput: () => ActiveInputResolver; // 输入仲裁稍后组装，命中与浮层判定时才读取。
  getToolApproval: () => {isAllowAllForSession(): boolean} | null; // 审批面板稍后组装，只读会话级全量授权。
  isStopped: () => boolean; // 退出后禁止任何迟到回调重新写入终端。
  notify: (notice: TransientNotice) => void; // 瞬时反馈出口，复用共享通知分发器。
  observation: Observation; // 进程级观测出口。
  pointerRouter: PointerRouter; // 进程级指针路由；协调器用它发布帧并读取 hover。
  startNewSession: () => void; // 新建会话事务留在运行时，视图只表达意图。
  subagentView: SubagentViewController; // 子 Agent 窗口的接管状态、记录与投影。
  switchWorkspace: (target: string) => CommandWorkspaceSwitchResult; // 目录切换事务留在运行时，视图只表达意图。
  switchSession: (sessionId: string) => void; // 会话切换事务留在运行时，视图只表达意图。
  terminal: TerminalController; // 终端尺寸；协调器用它判定 resize 恢复边界。
  viewStore: SurfaceViewStore; // 当前 command session 的视图态来源。
  workspace: () => CommandWorkspaceBrowsePort; // 目录枚举能力；命令宿主晚于 UI 装配创建，因此按需读取。
};

/** 外壳注入的进程级依赖；运行时只装配会话内对象，不创建终端、store 或配置来源。 */
type SessionRuntimeOptions = {
  autoUpdate: UiInputController<CommandSurface>; // 最低优先级更新 modal；检查与呈现时机由外壳的 activity tick 驱动。
  backgroundTasks: BackgroundTaskManager; // 进程级后台 bash 管理器；终态由外壳转发回本运行时。
  cwd: string; // 该标签的初始工作目录；运行期切换由 `AppContext.switchCwd` 在本实例内完成。
  exit: () => void; // 进程退出入口；命令面板与本地 surface 复用同一条收尾路径。
  hooks: LifecycleHookDispatcher; // 生命周期 hook 派发器；进程级单例，只观察不阻塞主流程。
  mcpManager: McpManager; // 共享 MCP 连接；bootstrap 由外壳启动，这里只消费连接与 prompt 目录。
  observation: Observation; // 进程级观测出口。
  pointerRegistry: PointerHandlerRegistry; // 进程级指针注册表；会话注册 command 与后端专属 owner，标签栏等进程级 owner 由外壳注册。
  pointerRouter: PointerRouter; // 进程级指针路由；持有鼠标协议状态与区域校准，不随会话切换重建。
  runAgent: RunAgent; // 已绑定配置快照与工具目录的 agent runtime。
  sessionApprovalsStore: SessionApprovalsStore; // 会话授权 sidecar；与 journal 同目录同身份。
  ui: (ports: UiPorts) => UiComponents; // 外壳提供本后端的 UI 装配。
  terminal: TerminalController; // 终端尺寸与鼠标协议；进程级唯一实例。
  theme: TuiTheme; // 启动期主题快照。
  transcriptStore: TranscriptStore; // journal 存储；按会话 cwd 分区。
  usageStore: UsageStore; // 进程级 usage 账本。
  userConfigContext: UserConfigContext; // 共享配置 revision 来源。
  claimSession?: (sessionId: string) => boolean; // 该 session 已由某个标签持有时返回 true：入口只切焦点，不加载第二份。
  isSessionHeldByOther?: (sessionId: string) => boolean; // 该 session 仍被某个标签持有：删除入口据此拒绝，避免删掉别人在写的 journal。
  onTurnSettled?: (outcome: AssistantTurnOutcome) => void; // 一轮工作结束时的收尾通知；外壳据此给非活动标签发反馈。
};

/** 外壳可用的会话运行时能力；绘制、输入与收尾都由外壳在这些入口上推动。 */
type SessionRuntime = {
  appContext: AppContext; // 会话状态容器；外壳只读取启动/退出事实，不直接改会话状态。
  input: InputPorts; // 输入端口；key parser 归外壳所有并向这里派发语义事件。
  applyConfigChange(change: UserConfigChange): SessionConfigRedraw; // 落地配置快照并报告建议的重绘方式。
  attachPointerHandlers(): () => void; // 把本会话的指针 owner 挂进进程级注册表，返回注销函数。
  beginShutdown(): void; // 会话侧收尾；进程级资源由外壳在之后统一释放。
  canPresentAutoUpdate(): boolean; // 会话是否为空闲态；输入空闲时长由外壳另外叠加。
  closeRisks(): string[]; // 关闭本标签会中断的工作清单；只报告事实，确认文案由外壳拼装。
  clearFooter(): void; // 终端交还前擦掉 footer 占位。
  drainNotices(): void; // 响应占用结束后提交积压的可追溯通知。
  handleResize(): void; // 尺寸变化时按需做破坏性恢复；未变化时不重复绘制。
  isWaitingForUser(): boolean; // 是否有挂起的工具审批或用户提问；标签栏据此显示等待标记。
  notifyNotice(notice: TransientNotice): void; // 外壳向本标签投递一条瞬时通知（跨标签反馈用）。
  notifyBackgroundTaskRuntimeError(message: string, sessionId: string): void; // 后台任务故障；非本会话直接丢弃。
  notifyBackgroundTaskSettled(view: BackgroundTaskView): void; // 后台任务终态；只投影本次会话的瞬时通知。
  render(): void; // 按当前 owner 重绘活动投影。
  renderFullSnapshot(): void; // 整屏重建当前 owner 的投影；不记 resize 事实。
  renderInitial(): void; // 首帧：banner 与 footer，并建立鼠标校准尺寸。
  renderResizeRecovery(): void; // 清屏后按当前 owner 重建投影。
  renderTimedActivity(): void; // 仅当可见 owner 仍有计时活动时周期重绘。
  restoreSession(sessionId: string): boolean; // 从标签布局恢复会话：只载入状态，不绘制；失败时不改变当前会话。
  setMcpBootstrapPending(): void; // bootstrap 开始：状态置 initializing 并显示 working。
  setMcpBootstrapReady(): void; // bootstrap 落地：停 spinner 并允许模式切换与更新提示。
  showBootstrapFailure(message: string): void; // bootstrap 失败：直接接管本地 info surface。
  showMcpDiagnostics(lines: string[]): void; // bootstrap 诊断：已有更具体 surface 时不覆盖。
  stopBackgroundTasks(): void; // 关闭标签时停止该会话的后台任务；其他标签不受影响。
  tickNotices(elapsedMs: number): void; // 推进瞬时通知驻留计时；输入被接管时冻结。
};

/** 指针 handler 返回的 Promise 只做失败吞掉，避免未处理拒绝影响终端协议事件。 */
function settlePointerResult(result: unknown): void {
  if (!result || typeof result !== 'object' || !('then' in result)) {
    return;
  }

  void Promise.resolve(result as Promise<unknown>).catch(() => {});
}

/**
 * 装配单个会话运行时。
 *
 * 组装期只接线，不绘制、不消费输入：所有回调都要等到外壳完成 start() 之后才会被调用，
 * 因此这里的转发闭包可以引用尚未声明的渲染协调器与输入仲裁。
 */
function createSessionRuntime(options: SessionRuntimeOptions): SessionRuntime {
  const {backgroundTasks, observation, runAgent, terminal, transcriptStore, userConfigContext} = options;
  let stopped = false;

  // AppContext 只组合语义 context，具体状态由子 context 持有。
  // 显式延迟读取工作目录：`/cd` 会改变会话根，装配处必须表达"每次读取当前值"而不是启动期快照。
  const appContext = new AppContext(terminal, transcriptStore, options.cwd, process.version, options.theme, undefined, userConfigContext, backgroundTasks);
  // 视图态（焦点区域与内容偏移）由单一实例持有，渲染与 command handler 共享同一份快照。
  const viewStore = new SurfaceViewStore();
  const toolResultStore = createToolResultStore({cwd: () => appContext.getCurrentCwd()});
  let activeShellController: AbortController | null = null;
  // 本地 info surface 共用一档优先级：引用准备失败不得被后到的 MCP 诊断覆盖。
  let referenceErrorSurface: CommandSurface | null = null;
  let diagnosticSurface: CommandSurface | null = null;
  let activeTurnObservationScope: AssistantTurnScope | null = null;

  const btwConversation = new BtwConversationController({
    runAgent,
    getParentSession: () => appContext.getAgentSession(),
    captureUserConfigSnapshot: () => appContext.captureUserConfigSnapshot(),
    getParentTurnState: () => ({
      pending: appContext.turnContext.getPending(),
      responding: appContext.turnContext.responding
    }),
    notifyNotice: (notice) => notices.notify(notice),
    render: (finalizeRecord) => renderer.render(finalizeRecord, 'btw'),
    renderRecords: (records) => renderer.renderRecords(records, 'btw'),
    repaint: () => renderer.renderResizeRecovery()
  });

  // subagent 会话窗口：按 runId 过滤主 transcript 的只读全屏投影；优先级低于 modal、高于 BTW。
  const subagentView = new SubagentViewController({
    getRecords: () => appContext.transcriptContext.getCompleteRecords(),
    getActivity: (runId) => appContext.subagentRunContext.getActivity(runId),
    hasActiveRuns: () => appContext.subagentRunContext.hasTimedActivity(),
    repaint: () => renderer.renderResizeRecovery()
  });

  // 本后端的 UI 装配由外壳提供：运行时只交出内部件，不判断后端、也不导入任一后端的装配。
  // 组装期只接线，不绘制、不开始消费输入，因此这里的回调可以引用下方尚未声明的对象。
  // 绘制入口与三组能力分开取用：绘制链只经过 renderer，其余部件在各自的使用点出现。
  const {renderer, surfaces, notices: uiNotices, interaction} = options.ui({
    appContext,
    btwConversation,
    getActiveInput: () => activeInputResolver,
    getToolApproval: () => toolApproval,
    isStopped: () => stopped,
    notify: (notice) => notices.notify(notice),
    observation,
    pointerRouter: options.pointerRouter,
    startNewSession: () => startNewSession(),
    subagentView,
    switchWorkspace: (target) => switchWorkspaceTo(target),
    switchSession: (sessionId) => switchSession(sessionId),
    terminal,
    viewStore,
    workspace: () => commandHost.workspace
  });

  const viewPort = createViewCommandPort({
    appContext,
    // 面板可用高度必须与后端的绘制预算同源，否则面板末行差一行滚不到。
    surfaceBodyHeight: surfaces.policy.bodyHeight,
    surfacePresentation: surfaces.policy.presentation,
    surfaceScrollMetrics: surfaces.policy.scrollMetrics,
    store: viewStore
  });

  // 授权 sidecar 跟随会话；写盘失败只提示，不改变本次会话的内存授权。
  // 阅读模式的滚动端口与渲染共用同一份 viewStore，因此在 viewPort 就绪后创建。
  const toolApproval = new ToolApprovalPrompt(
    () => renderer.render(),
    {
      getCwd: () => appContext.getCurrentCwd(),
      getSessionId: () => appContext.transcriptContext.getCurrentSessionId(),
      onPersistError(error, operation) {
        observation.sessionApprovalsStoreFailed({error, operation});
        notices.record('会话工具授权读写失败：本次会话仍生效，重启后可能需要重新审批。', 'error');
      },
      store: options.sessionApprovalsStore
    },
    viewPort
  );
  appContext.attachToolApprovalPrompt(toolApproval);

  // 瞬时通知：只覆盖显示，不参与输入仲裁、不落盘；计时统一由 activity tick 推进。
  // 后端没有浮层出口时，noticeSink 为空，notify 侧自动退化为可追溯记录。
  const notices = createNoticeEmitter({
    appContext,
    renderRecords: (records) => renderer.renderRecords(records, 'main'),
    noticeSink: uiNotices?.sink ?? null
  });

  // 其余交互状态在命令与提交控制器之前建立；组装期间不处理输入。
  const toolApprovalReviewer = createToolApprovalReviewer({
    cwd: () => appContext.getCurrentCwd(),
    usageStore: options.usageStore
  });
  const sessionTitleGenerator = createSessionTitleGenerator();
  const userQuestion = new UserQuestionPrompt(() => renderer.render());
  const filePicker = new FilePickerController(appContext.composerContext.composer, {
    cwd: () => appContext.getCurrentCwd(),
    onChange: () => renderer.render(),
    viewPort
  });

  // 命令可提交普通消息，因此 commandHost 的回调在实际执行命令时才访问下方的 submissionController。
  const commandHost = createCommandHost({
    appContext,
    renderRecords: (records) => renderer.renderRecords(records, 'main'),
    notifyNotice: (notice) => notices.notify(notice),
    btw: {
      open: (initialQuestion) => {
        // /btw 与 subagent 会话窗口互斥；打开临时会话前先静默关闭窗口。
        subagentView.close();
        btwConversation.open(initialQuestion);
      },
      handleEvent: (event) => btwConversation.handleEvent(event),
      close: () => btwConversation.close()
    },
    exit: options.exit,
    hooks: options.hooks,
    mcpManager: options.mcpManager,
    observation,
    render: renderer.render,
    renderResizeRecovery: renderer.renderResizeRecovery,
    submitUserMessage: (input) => submissionController.submitCommandMessage(input),
    terminal,
    usageStore: options.usageStore,
    userConfigContext,
    view: viewPort,
    claimSession: options.claimSession,
    isSessionHeldByOther: options.isSessionHeldByOther
  });
  const defaultSlashCommandHandlers = createDefaultSlashCommandHandlers(
    () => userConfigContext.capture().getAppSettings().agentInstructionFileName,
    () => commandHost.mcp.listPrompts(),
    // 预设名用于精确 match：命中判断要有真实数据，否则会吞掉排在后面的 skill fallback。
    () => commandHost.prompts.listDescriptors().map((descriptor) => descriptor.name)
  );
  // 命令覆盖只在模式装配里发生一次；执行、识别与 slash 建议读同一份结果，handler 不检查后端。
  const slashCommandHandlers = surfaces.selectCommandHandlers(defaultSlashCommandHandlers);
  const commandRuntime = createCommandRuntime({
    resolveSlashCommand: (text: string) => resolveSlashCommand(text, slashCommandHandlers),
    host: commandHost,
    viewStore
  });

  appContext.configureSlashSuggestions({
    commands: () => [
      ...createSlashCommandDescriptors(slashCommandHandlers),
      ...commandHost.prompts.listDescriptors(),
      ...commandHost.mcp.listPromptCommands(),
      ...commandHost.skills.listEnabledSkillDescriptors()
    ]
      .filter((descriptor, index, descriptors) => descriptors.findIndex((item) => item.name === descriptor.name) === index),
    hasActiveCommandSession: () => commandRuntime.hasActiveSession(),
    // 参数候选与命令执行共用同一份工作目录能力，不另造一套。
    workspace: commandHost.workspace
  });

  // 提交控制器是命令消息与普通 composer 的共同入口，依赖已组装的 commandRuntime。
  const submissionController = new ComposerSubmissionController({
    appContext,
    command: {
      hasActiveSession: commandRuntime.hasActiveSession,
      matches: (text: string) => Boolean(resolveSlashCommand(text, slashCommandHandlers)),
      startFromText: commandRuntime.startFromText
    },
    reference: commandHost.reference,
    startAssistantTurn: startMainAssistantTurn,
    submitShellCommand,
    showReferenceError(error: string): void {
      referenceErrorSurface = {
        kind: 'info',
        title: '会话引用准备失败',
        lines: [error],
        dismissal: 'enter-or-esc'
      };
    },
    render: renderer.render
  });

  // 输入优先级、鼠标命中和 key parser 最后接线；只有外壳 start() 完成组装后才注册终端监听。
  const activeInputResolver = createActiveInputRouting({
    appContext,
    autoUpdate: options.autoUpdate,
    cancelReferencePreparation: () => commandHost.reference.cancelPreparation(),
    command: commandRuntime,
    dispatchPendingMessage: () => submissionController.dispatchPendingMessage(),
    exit: options.exit,
    filePicker,
    localSurface: {
      dismiss(): void {
        if (referenceErrorSurface) {
          referenceErrorSurface = null;
        } else {
          diagnosticSurface = null;
        }
      },
      getSurface: () => referenceErrorSurface || diagnosticSurface
    },
    // 后端专属浮层仍插在统一优先级的固定位置，resolver 不依赖具体控制器。
    popoverConsumers: interaction.inputConsumers,
    render: renderer.render,
    subagentView,
    toolApproval,
    userQuestion
  });
  /**
   * 把本会话的指针 owner 挂进进程级注册表，返回一次性的注销函数。
   *
   * 多标签外壳只保留活动标签的这一份：非活动标签的 owner 不参与命中，
   * 关闭标签时也不会在注册表里留下悬空处理器。
   */
  function attachPointerHandlers(): () => void {
    const disposers: Array<() => void> = [];
    const sink: PointerHandlerSink = {
      register(handler) {
        const dispose = options.pointerRegistry.register(handler);
        disposers.push(dispose);
        return dispose;
      }
    };

    sink.register({
      id: 'command',
      // command 区域的 owner 是当前 session 身份；只有它与 live consumer 一致时才可执行。
      matches: (owner) => activeInputResolver.getPointerConsumer()?.id === owner,
      handlePointer(target, phase) {
        // 旧帧仍可拦截，但实时开关关闭后不能继续派发到审批等可选控件。
        if (!appContext.isMouseInteractionEnabled()) return;
        const consumer = activeInputResolver.getPointerConsumer();
        if (!consumer?.handlePointer || consumer.canHandlePointer?.() === false || target.kind !== 'command') return;
        settlePointerResult(consumer.handlePointer(target, phase));
      },
      handleWheel(target, direction) {
        if (!appContext.isMouseInteractionEnabled()) return;
        const consumer = activeInputResolver.getPointerConsumer();
        if (!consumer?.handleWheel || consumer.canHandleWheel?.() === false) return;
        if (target.pane !== 'secondary' && target.pane !== 'list') return;
        settlePointerResult(consumer.handleWheel(target, direction));
      }
    });
    interaction.registerPointerHandlers?.(sink);

    return () => {
      for (const dispose of disposers.splice(0)) dispose();
    };
  }

  /** 接收已解析的主会话提交，记录观测事实并运行 agent；结束时只清理本轮的观测范围。 */
  async function startMainAssistantTurn(submission: AssistantTurnSubmission): Promise<void> {
    const turnObservationScope: AssistantTurnScope = {
      cwd: appContext.getCurrentCwd(),
      interactionMode: appContext.getInteractionMode(),
      runtimeKind: 'tui'
    };
    activeTurnObservationScope = turnObservationScope;
    observation.userSubmitted({
      interactionMode: appContext.getInteractionMode(),
      text: submission.userText,
      displayText: submission.displayText,
      attachmentCount: submission.attachments?.length || 0,
      recordCount: appContext.transcriptContext.getRecordCount()
    });
    try {
      const outcome = await runAssistantTurn({
        appContext,
        runAgent,
        toolApproval,
        toolApprovalReviewer,
        sessionTitleGenerator,
        userQuestion,
        ...submission,
        notifyNotice: (notice) => notices.notify(notice),
        observation,
        observationScope: turnObservationScope,
        renderRecords: (records) => renderer.renderRecords(records, 'main'),
        render: (finalizeRecord) => renderer.render(finalizeRecord, 'main')
      });
      // 收尾事实交给外壳：非活动标签据此标记未读并发一条带标签标题的通知。
      if (!stopped) options.onTurnSettled?.(outcome);
    } finally {
      if (activeTurnObservationScope === turnObservationScope) activeTurnObservationScope = null;
      // 正常完成、失败与中断都在此收尾:派发下一条消息前先提交积压通知。
      notices.drain();
    }
  }

  /**
   * shell 模式执行 composer 命令；普通 shell 保留 bounded context，shell-local 把完整结果写入本地 transcript。
   */
  async function submitShellCommand(command: string): Promise<void> {
    const shellController = new AbortController();
    const includeInContext = appContext.getInteractionMode() === 'shell';
    activeShellController = shellController;
    appContext.turnContext.beginShellCommand(command, includeInContext);
    appContext.turnContext.startSpinner('working');
    renderer.render();
    let outcome: AssistantTurnOutcome = 'completed';

    try {
      const result = await runBashCommand({
        abortSignal: shellController.signal,
        command,
        cwd: appContext.getCurrentCwd(),
        maxOutputBytes: includeInContext ? undefined : null,
        onOutput(event) {
          appContext.turnContext.appendShellOutputPending(event);
        },
        timeoutMs: null,
        toolResultStore: includeInContext ? toolResultStore : undefined
      });
      renderer.renderRecords([appContext.turnContext.finishShellCommand(result, includeInContext)], 'main');
    } catch (error: unknown) {
      outcome = 'failed';
      renderer.renderRecords([appContext.turnContext.failShellCommand(error)], 'main');
    } finally {
      if (activeShellController === shellController) {
        activeShellController = null;
      }
      // shell 已释放响应锁:在回到 composer 之前提交积压通知。
      notices.drain();
      // 与 assistant turn 同一条收尾通道：切走标签后 shell 结束也会被提醒。
      if (!stopped) options.onTurnSettled?.(outcome);
    }
  }

  /**
   * 中断当前 shell mode 进程；输出收尾仍等待 runner 的 close 事件生成最终 shell record。
   */
  function interruptActiveShellCommand(): boolean {
    if (!activeShellController || activeShellController.signal.aborted) {
      return false;
    }

    activeShellController.abort();
    return true;
  }

  /**
   * 中断当前普通 assistant turn；modal/command surface 的 Esc 消费在调用前已完成。
   */
  function interruptActiveTurn(): boolean {
    const result = appContext.interruptActiveAssistantTurn();

    if (!result.interrupted) {
      return false;
    }

    if (result.reasoningRecord) {
      renderer.render(result.reasoningRecord, 'main');
    }

    if (result.partialRecord) {
      renderer.render(result.partialRecord, 'main');
    }

    if (result.interruptedToolRecords) {
      renderer.renderRecords(result.interruptedToolRecords, 'main');
    }

    if (result.noticeRecord) {
      renderer.renderRecords([result.noticeRecord], 'main');
    }
    if (activeTurnObservationScope) observation.assistantTurnCancelled({scope: activeTurnObservationScope});
    activeTurnObservationScope = null;
    // Esc 已释放响应锁:在下一条消息派发前提交,避免被下一轮挤到更晚的安全边界。
    notices.drain();
    void submissionController.dispatchPendingMessage();

    return true;
  }

  /**
   * 会话切换事务：复用 `/resume` 用的同一份 transcript 端口。
   *
   * 加载、清 context usage、整屏重建与「先加载成功再停旧会话任务」的顺序都由端口保证；
   * 端口内部也已处理空 sessionId、无后台管理器与「已由别的标签持有」三种非失败情形，
   * 这里只按结局分派：失败才提示，真正加载了才停止离开会话的任务。
   * 运行中切换已在指针处理器里被挡掉，因此不需要任何中断逻辑。
   */
  function switchSession(sessionId: string): void {
    const leavingSessionId = commandHost.transcript.getCurrentSessionId();
    const outcome = commandHost.transcript.loadSession(sessionId);

    if (outcome === 'failed') {
      notices.notify({level: 'error', text: '无法恢复该会话，已保持当前会话'});
      return;
    }

    if (outcome === 'loaded') {
      void commandHost.transcript.stopSessionTasks(leavingSessionId).catch(() => {});
    }
  }

  /**
   * 目录切换事务：与 `/cd` 保持同一顺序——迁移先行，成功且确实换目录时停止离开会话的任务，
   * 迁移成功时追加一条 notice。
   *
   * 视图只表达「切到哪个目录」，journal 迁移、sidecar 跟随与整屏重建都在工作目录端口内完成；
   * 运行中切换已在指针处理器里被挡掉，因此不需要任何中断逻辑。
   */
  function switchWorkspaceTo(target: string): CommandWorkspaceSwitchResult {
    const previousCwd = commandHost.workspace.getCurrent();
    const leavingSessionId = commandHost.transcript.getCurrentSessionId();
    const result = commandHost.workspace.switchTo(target);

    if (result.ok && result.changed) {
      void commandHost.transcript.stopSessionTasks(leavingSessionId).catch(() => {});
    }

    if (result.ok && result.migrated) {
      commandHost.transcript.append({
        role: 'local_notice',
        text: `会话已迁移到 ${result.cwd}（来源 ${previousCwd}）`
      });
    }

    return result;
  }

  /**
   * 新建会话事务：复用 `/clear` 的清理步骤，时序对齐 `switchSession`——清空先行、停止任务不阻塞重绘。
   *
   * 必须先取离开会话身份再清空：`transcript.clear()` 会解绑 session 指针，之后再也查不到
   * 后台任务的归属。清空后仍保留旧会话的 journal，用户可以在同一个浮层里切回。
   */
  function startNewSession(): void {
    const leavingSessionId = commandHost.transcript.getCurrentSessionId();

    commandHost.transcript.clear();
    void commandHost.transcript.stopSessionTasks(leavingSessionId).catch(() => {});
  }

  /**
   * 会话侧空闲门控：任何会接管 footer、消费输入或打断用户的活动活跃时都不适合呈现更新提示；
   * 输入空闲时长属于外壳的 key parser，由外壳叠加判定。
   */
  function canPresentAutoUpdate(): boolean {
    if (renderer.currentOwner() !== 'main' || activeInputResolver.hasActiveExcept(options.autoUpdate.id)) {
      return false;
    }

    if (appContext.getMcpBootstrapStatus() !== 'ready') {
      return false;
    }

    if (activeShellController || appContext.turnContext.responding) {
      return false;
    }

    if (appContext.pendingMessageContext.getPending()) {
      return false;
    }

    if (appContext.conversationReferenceContext.getPending() || appContext.conversationReferenceContext.isPreparing()) {
      return false;
    }

    return getText(appContext.composerContext.composer).trim() === '';
  }

  /**
   * 关闭本标签会中断的工作清单。
   *
   * 覆盖 `beginShutdown` 会清掉的全部东西：主草稿、主 turn、后台任务（含只读任务）、
   * 等待中的确认，以及 BTW 自己的草稿与 side turn。任何一项漏掉都会让关闭静默丢数据，
   * 因此风险判定放在运行时里，由外壳只负责拼确认文案。
   */
  function closeRisks(): string[] {
    const risks: string[] = [];
    const sessionId = appContext.transcriptContext.getCurrentSessionId();

    if (getText(appContext.composerContext.composer).trim() !== '') risks.push('有未发送草稿');
    if (appContext.turnContext.responding) risks.push('会停止当前生成');

    // 只读任务同样会被 stopSessionTasks 停掉，不能只看「可能写入」的那一类。
    const tasks = sessionId ? appContext.backgroundTasks?.listManaged(sessionId) ?? [] : [];

    if (tasks.some((task) => task.state === 'running' || task.state === 'stopping')) {
      risks.push('会停止该会话的后台任务');
    }

    if (toolApproval.isActive() || userQuestion.isActive()) risks.push('有等待中的确认');

    const btwComposer = btwConversation.getComposer();

    if (btwComposer && getText(btwComposer).trim() !== '') risks.push('有未发送的旁支草稿');
    if (btwConversation.hasTimedActivity()) risks.push('会中断旁支对话');

    return risks;
  }

  return {
    appContext,
    attachPointerHandlers,
    input: {
      appContext,
      resolver: activeInputResolver,
      openFilePicker: (triggerStart) => filePicker.open(triggerStart),
      openSubagentView: () => subagentView.toggle(),
      submitComposer: () => submissionController.submitComposer(),
      interruptActiveShellCommand,
      interruptActiveTurn,
      toggleAllowAllForSession: () => toolApproval.toggleAllowAllForSession(),
      // 选区只在 fullscreen 存在；Esc 的优先级与引用清理、turn/shell 中断保持不变。
      clearTranscriptSelection: interaction.clearSelection,
      render: renderer.render
    },
    applyConfigChange(change) {
      const modelChanged = change.domains.llm ? appContext.applyModelConfigSnapshot(change.snapshot) : false;
      const settingsRefresh = change.domains.appSettings
        ? appContext.applyAppSettingsSnapshot(change.snapshot)
        : null;

      if ((change.domains.llm && !modelChanged) || change.domains.tools) {
        appContext.clearContextUsage();
      }

      const refreshHistory = settingsRefresh?.historyRenderLineLimitChanged
        && renderer.usesConfiguredHistoryBudget
        && renderer.currentOwner() === 'main';

      if (settingsRefresh?.reasoningVisibilityChanged || refreshHistory) {
        return 'recovery';
      }

      return modelChanged
        || settingsRefresh?.slashSuggestionLimitChanged
        || settingsRefresh?.mouseInteractionChanged
        || settingsRefresh?.statusLineSegmentsChanged
        ? 'footer'
        : 'none';
    },
    beginShutdown() {
      stopped = true;
      // 先取消仍在运行的主 turn,避免它在清理期间继续发起工具调用。
      appContext.interruptActiveAssistantTurn();
      activeShellController?.abort();
      // 挂起的审批/提问要立即取消：否则等待它们的面板会一直挂着。
      toolApproval.cancelAllPending();
      userQuestion.cancelAllRequests('标签已关闭。');
      appContext.pendingMessageContext.clear();
      subagentView.close();
      btwConversation.close();
      appContext.conversationReferenceContext.clear();
      appContext.turnContext.stopSpinner();
      // 后端专属的持续动作（拖选自动滚动等）必须在终端交还前停止。
      interaction.stopInteractions?.();
    },
    canPresentAutoUpdate,
    closeRisks,
    clearFooter: () => renderer.clearFooter(),
    drainNotices: () => notices.drain(),
    handleResize: renderer.handleResize,
    isWaitingForUser: () => toolApproval.isActive() || userQuestion.isActive(),
    notifyNotice: (notice) => notices.notify(notice),
    // 终态通知只在当前会话身份下投递,清理期间与迟到回调都不得污染新会话。
    notifyBackgroundTaskSettled(view) {
      if (stopped) return;
      if (view.reference.sessionId !== appContext.transcriptContext.getCurrentSessionId()) return;

      // 子进程退出是任意时刻的异步事件:立即投影;有消费者接管时由通知层隐藏并冻结计时。
      notices.notify(createBackgroundTaskNotice(view));
    },
    notifyBackgroundTaskRuntimeError(message, sessionId) {
      if (stopped) return;
      // 归属会话来自任务本身:切换到新会话后,旧会话的故障不得写进新会话。
      if (sessionId !== appContext.transcriptContext.getCurrentSessionId()) return;

      notices.record(message, 'error');
    },
    render: renderer.render,
    renderFullSnapshot: renderer.renderFullSnapshot,
    renderInitial: renderer.renderInitial,
    renderResizeRecovery: renderer.renderResizeRecovery,
    renderTimedActivity: renderer.renderTimedActivity,
    // 恢复标签的会话：复用 AppContext 的同一份恢复事务（journal、change history、
    // 会话模型设置与授权 sidecar），但不经 `/resume` 的 transcript 端口——启动装配期
    // 没有离开会话要停，也不允许在首帧之前写终端。
    restoreSession(sessionId) {
      if (stopped) return false;
      if (!appContext.loadTranscriptSession(sessionId)) return false;

      appContext.clearContextUsage();
      return true;
    },
    // bootstrap 期间的会话状态：状态为 initializing，footer 显示 working。
    setMcpBootstrapPending() {
      appContext.setMcpBootstrapStatus('initializing');
      appContext.turnContext.startSpinner('working');
      renderer.render();
    },
    // bootstrap 落地：停 spinner、清 working 并允许 Tab 切模式与更新提示。
    setMcpBootstrapReady() {
      appContext.turnContext.stopSpinner();
      appContext.turnContext.clearWorking();
      appContext.setMcpBootstrapStatus('ready');
    },
    // bootstrap 失败直接接管本地 surface：它是本次启动最需要用户知道的事实。
    showBootstrapFailure(message) {
      diagnosticSurface = {kind: 'info', title: 'MCP initialization', lines: [message], dismissal: 'enter-or-esc'};
    },
    // 诊断只在没有更具体本地 surface 时投影，避免覆盖引用准备失败等提示。
    showMcpDiagnostics(lines) {
      if (diagnosticSurface) return;
      diagnosticSurface = {kind: 'info', title: 'MCP initialization', lines, dismissal: 'enter-or-esc'};
    },
    // 关闭标签只停止该会话的后台任务：其他标签持有的过程不受影响。
    stopBackgroundTasks() {
      const sessionId = appContext.transcriptContext.getCurrentSessionId();

      if (!sessionId) {
        return;
      }

      void backgroundTasks.stopSessionTasks(sessionId).catch(() => {});
    },
    tickNotices: (elapsedMs) => uiNotices?.tick(elapsedMs)
  };
}

export {createSessionRuntime};

export type {
  RenderCoordinator,
  SessionConfigRedraw,
  SessionRuntime,
  SessionRuntimeOptions,
  SurfacePolicy,
  UiComponents,
  UiInteraction,
  UiNotices,
  UiPorts,
  UiSurfaces
};
