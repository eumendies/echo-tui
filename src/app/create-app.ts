/**
 * 共享 app 装配：一个 app runtime + 一次模式选择。
 *
 * 这里只创建两种模式共用的对象（会话、命令、审批、通知、输入路由与生命周期），
 * renderer、surface 预算、命令覆盖、专属交互和收尾显示都由 `./ui/` 的模式装配提供。
 */
import {createSessionApprovalsStore} from '../persistence/session-approvals-store';
import {createTranscriptStore} from '../persistence/transcript-store';
import {readTuiTheme} from '../config/theme-config';
import {readPackageVersion} from '../config/package-version';
import {UserConfigContext} from '../config/user-config-context';
import {McpManager, sanitizeMcpError} from '../mcp/manager';
import {runBashCommand} from '../tools/bash-command-runner';
import {createBackgroundTaskManager, createBackgroundTaskNotice} from '../tools/background-bash';
import {createToolResultStore} from '../tools/tool-result-offloading';
import {getText} from '../input/composer';
import {checkForUpdate} from '../update/update-check';
import {runUpdateAndRestart} from '../update/update-runner';
import {getDefaultUpdateStatePath, readUpdateState, writeUpdateState} from '../update/update-state';
import {setupTerminal} from '../terminal/tty';
import {createDefaultSlashCommandHandlers, createSlashCommandDescriptors, resolveSlashCommand} from '../commands/resolve-slash-command';
import {runAssistantTurn} from './assistant-turn-runner';
import {ComposerSubmissionController} from './composer-submission-controller';
import {InputEventController} from './input-event-controller';
import {createCommandHost} from './command/command-host';
import {createCommandRuntime} from './command/command-runtime';
import {SurfaceViewStore} from './command/surface-view-store';
import {createViewCommandPort} from './command/view-command-port';
import {AppContext} from './state/app-context';
import {FilePickerController} from './modal/file-picker-controller';
import {ToolApprovalPrompt} from './modal/tool-approval-prompt';
import {UserQuestionPrompt} from './modal/user-question-prompt';
import {BtwConversationController} from './btw-conversation-controller';
import {SubagentViewController} from './subagent-view-controller';
import {createToolApprovalReviewer} from './tool-approval/resolver';
import {createSessionTitleGenerator} from './session-title-generator';
import {AutoUpdateController} from './modal/auto-update-controller';
import {createActiveInputRouting} from './active-input-resolver';
import {createPointerHandlerRegistry} from './pointer/handler-registry';
import {PointerRouter} from './pointer/pointer-router';
import {createRenderCoordinator} from './render-coordinator';
import {createNoticeEmitter} from './notice-emitter';
import {selectUiMode} from './ui/mode';
import {createFullscreenUi} from './ui/fullscreen';
import {createInlineUi} from './ui/inline';

import type {RunAgent} from '../types/agent';
import type {AppController} from '../types/app';
import type {CommandSurface} from '../types/command';
import type {LifecycleHookDispatcher} from '../types/hooks';
import type {AssistantTurnScope, Observation} from '../observation/observation';
import type {UsageStore} from '../types/usage';
import type {UpdateCheckResult} from '../update/update-check';
import type {AssistantTurnSubmission} from './composer-submission-controller';
import type {BackgroundTaskView} from '../types/background-task';

const ACTIVITY_REDRAW_INTERVAL_MS = 100;
// 自动弹出的提示要求最近没有输入，避免与"刚按下 Enter / 正在打字"的用户竞争。
const AUTO_UPDATE_INPUT_IDLE_MS = 1000;

type UpdateAppDependencies = {
  applyUpdate?: (latestVersion: string) => Promise<number>; // 前台更新与重启替换缝；缺省执行真实 npm 全局安装
  checkUpdate?: () => Promise<UpdateCheckResult>; // 启动检查替换缝；缺省访问 npm registry
};

/** 指针 handler 返回的 Promise 只做失败吞掉，避免未处理拒绝影响终端协议事件。 */
function settlePointerResult(result: unknown): void {
  if (!result || typeof result !== 'object' || !('then' in result)) {
    return;
  }

  void Promise.resolve(result as Promise<unknown>).catch(() => {});
}

/**
 * 创建 app 编排控制器，串联真实 terminal、input、render 和 agent runtime。
 */
function createApp(runAgent: RunAgent, mcpManager: McpManager, hooks: LifecycleHookDispatcher, observation: Observation, usageStore: UsageStore, userConfigContext: UserConfigContext, updateDependencies: UpdateAppDependencies = {}): AppController {
  if (!userConfigContext) {
    throw new Error('createApp 必须注入共享的 UserConfigContext');
  }
  // app 层负责把 terminal、input、render 和 agent 串起来，不直接拼 ANSI 细节。
  const input = process.stdin;
  const output = process.stdout;
  // 有效模式在初始化终端前后只判定一次：它决定终端是否进入 alternate screen、装配哪套 UI，
  // 运行中不热切换，配置变更也只影响下一次启动。
  const uiMode = selectUiMode(userConfigContext.capture().getAppSettings().renderMode, input, output);
  const fullscreenBackend = uiMode === 'fullscreen';
  const terminal = setupTerminal(input, output, {fullscreen: fullscreenBackend});
  const transcriptStore = createTranscriptStore();
  const sessionApprovalsStore = createSessionApprovalsStore(transcriptStore);
  const theme = readTuiTheme();
  // 终态通知与故障提示需要 renderCoordinator,先以可变引用占位,组装完成后接管。
  let notifyBackgroundTaskSettled: (view: BackgroundTaskView) => void = () => {};
  let notifyBackgroundTaskRuntimeError: (message: string, sessionId: string) => void = () => {};
  const backgroundTasks = createBackgroundTaskManager({
    onRuntimeError(message: string, sessionId: string): void {
      notifyBackgroundTaskRuntimeError(message, sessionId);
    },
    onSettled(view: BackgroundTaskView): void {
      notifyBackgroundTaskSettled(view);
    }
  });

  // AppContext 只组合语义 context，具体状态由子 context 持有。
  // 显式延迟读取：`/cd` 会改变进程工作目录，装配处必须表达"每次读取当前值"而不是启动期快照。
  const appContext = new AppContext(terminal, transcriptStore, () => process.cwd(), process.version, theme, undefined, userConfigContext, backgroundTasks);
  // 视图态（焦点区域与内容偏移）由单一实例持有，渲染与 command handler 共享同一份快照。
  const viewStore = new SurfaceViewStore();
  const toolResultStore = createToolResultStore({cwd: () => appContext.getCurrentCwd()});
  let lifecycle: 'created' | 'running' | 'stopped' = 'created';
  let shutdownPromise: Promise<void> | null = null;
  let initialRenderComplete = false;
  let activityTimer: NodeJS.Timeout | null = null;
  let unsubscribeConfig: (() => void) | null = null;
  let mcpBootstrapTask: Promise<void> | null = null;
  let activeShellController: AbortController | null = null;
  let mcpDiagnosticSurface: CommandSurface | null = null;
  let referenceErrorSurface: CommandSurface | null = null;
  let activeTurnObservationScope: AssistantTurnScope | null = null;
  let footerPointer: PointerRouter | null = null;
  const btwConversation = new BtwConversationController({
    runAgent,
    getParentSession: () => appContext.getAgentSession(),
    captureUserConfigSnapshot: () => appContext.captureUserConfigSnapshot(),
    getParentTurnState: () => ({
      pending: appContext.turnContext.getPending(),
      responding: appContext.turnContext.responding
    }),
    notifyNotice: (notice) => notices.notify(notice),
    render: (finalizeRecord) => renderCoordinator.render(finalizeRecord, 'btw'),
    renderRecords: (records) => renderCoordinator.renderRecords(records, 'btw'),
    repaint: () => renderCoordinator.renderResizeRecovery()
  });

  // subagent 会话窗口：按 runId 过滤主 transcript 的只读全屏投影；优先级低于 modal、高于 BTW。
  const subagentView = new SubagentViewController({
    getRecords: () => appContext.transcriptContext.getCompleteRecords(),
    getActivity: (runId) => appContext.subagentRunContext.getActivity(runId),
    hasActiveRuns: () => appContext.subagentRunContext.hasTimedActivity(),
    repaint: () => renderCoordinator.renderResizeRecovery()
  });

  // 模式装配：renderer、surface 预算与呈现、命令覆盖、退出显示和专属交互都出自这一处选择。
  // 组装期只接线，不绘制、不开始消费输入。
  const ui = fullscreenBackend
    ? createFullscreenUi({
      appContext,
      getActiveInput: () => activeInputResolver,
      notify: (notice) => notices.notify(notice),
      output,
      render: () => renderCoordinator.render(),
      scrollTranscript: (direction, step) => renderCoordinator.scrollTranscript(direction, step),
      scrollTranscriptToBottom: () => renderCoordinator.scrollTranscriptToBottom(),
      subagentView,
      switchSession: (sessionId) => switchSession(sessionId),
      startNewSession: () => startNewSession()
    })
    : createInlineUi({output});

  const viewPort = createViewCommandPort({
    appContext,
    // 面板可用高度必须与当前后端的绘制预算同源，否则全屏下面板末行差一行滚不到。
    surfaceBodyHeight: ui.surfacePolicy.bodyHeight,
    surfacePresentation: ui.surfacePolicy.presentation,
    surfaceScrollMetrics: ui.surfacePolicy.scrollMetrics,
    store: viewStore
  });

  // 授权 sidecar 跟随会话；写盘失败只提示，不改变本次会话的内存授权。
  // 阅读模式的滚动端口与渲染共用同一份 viewStore，因此在 viewPort 就绪后创建。
  const toolApproval = new ToolApprovalPrompt(
    () => renderCoordinator.render(),
    {
      getCwd: () => appContext.getCurrentCwd(),
      getSessionId: () => appContext.transcriptContext.getCurrentSessionId(),
      onPersistError(error, operation) {
        observation.sessionApprovalsStoreFailed({error, operation});
        notices.record('会话工具授权读写失败：本次会话仍生效，重启后可能需要重新审批。', 'error');
      },
      store: sessionApprovalsStore
    },
    viewPort
  );
  appContext.attachToolApprovalPrompt(toolApproval);

  // 输入路由与鼠标控制器稍后装配；渲染只在首次输入/绘制时读取它们。
  const renderCoordinator = createRenderCoordinator({
    appContext,
    btwConversation,
    getActiveInputResolver: () => activeInputResolver,
    getFooterPointer: () => footerPointer,
    isStopped: () => lifecycle === 'stopped',
    observation,
    renderer: ui.renderer,
    subagentView,
    terminal,
    toolApproval,
    viewport: ui.viewport,
    viewStore
  });

  // 瞬时通知：只覆盖显示，不参与输入仲裁、不落盘；计时统一由 activity tick 推进。
  // inline 没有浮层出口，notify 侧会自动退化为可追溯记录。
  const notices = createNoticeEmitter({
    appContext,
    renderRecords: (records) => renderCoordinator.renderRecords(records, 'main'),
    noticeSink: ui.noticeSink
  });

  // 终态通知只在当前会话身份下投递,清理期间与迟到回调都不得污染新会话。
  notifyBackgroundTaskSettled = (view: BackgroundTaskView): void => {
    if (lifecycle === 'stopped') return;
    if (view.reference.sessionId !== appContext.transcriptContext.getCurrentSessionId()) return;

    // 子进程退出是任意时刻的异步事件:立即投影;有消费者接管时由通知层隐藏并冻结计时。
    notices.notify(createBackgroundTaskNotice(view));
  };
  notifyBackgroundTaskRuntimeError = (message: string, sessionId: string): void => {
    if (lifecycle === 'stopped') return;
    // 归属会话来自任务本身:切换到新会话后,旧会话的故障不得写进新会话。
    if (sessionId !== appContext.transcriptContext.getCurrentSessionId()) return;

    notices.record(message, 'error');
  };

  /**
   * 停止消费 stdin 与 resize 事件并暂停 stdin；更新流程收尾后终端要交给前台子进程，
   * 父进程必须让出输入，也避免 resize 触发对 npm 输出或重启进程画面的破坏性重绘。
   */
  function detachTerminalListeners(): void {
    inputController.cancelEscapeWait();
    if (typeof input.off === 'function') {
      input.off('data', inputController.handleChunk);
    }

    if (typeof output.off === 'function') {
      output.off('resize', renderCoordinator.handleResize);
    }

    // terminal.cleanup 的 pause 只覆盖"启动前已暂停"的情况；这里显式停止 libuv 对 fd 0 的轮询。
    input.pause();
  }

  /**
   * 异步幂等收尾：多个退出入口共享同一在途 Promise，后台任务清理有界，失败也恢复终端。
   */
  function shutdown(): Promise<void> {
    shutdownPromise = shutdownPromise || performShutdown();
    return shutdownPromise;
  }

  /**
   * 先同步使所有回调失效，再有界停止后台任务，最后在 finally 恢复终端并释放观察边界。
   * exit 与前台更新流程共用，不在此终止进程。
   */
  async function performShutdown(): Promise<void> {
    if (lifecycle === 'stopped') return;
    // 先使所有回调失效，再释放资源；异步 bootstrap 完成时也不得重新投影已交还的终端。
    lifecycle = 'stopped';
    observation.appExiting({cwd: appContext.getCurrentCwd(), interactionMode: appContext.getInteractionMode()});
    // 先取消仍在运行的主 turn,避免它在清理期间继续发起工具调用。
    appContext.interruptActiveAssistantTurn();
    activeShellController?.abort();
    appContext.pendingMessageContext.clear();
    if (activityTimer) clearInterval(activityTimer);
    activityTimer = null;
    detachTerminalListeners();
    unsubscribeConfig?.();
    unsubscribeConfig = null;
    subagentView.close();
    btwConversation.close();
    appContext.conversationReferenceContext.clear();
    userConfigContext.close();
    void mcpManager.close();
    // bootstrap 可能在 close 后才接入新 server；完成时再关闭一次，避免遗留连接。
    if (mcpBootstrapTask) void mcpBootstrapTask.then(() => mcpManager.close());
    appContext.turnContext.stopSpinner();
    // 模式专属的持续动作（拖选自动滚动等）必须在终端交还前停止。
    ui.stopInteractions();
    footerPointer?.dispose();

    try {
      await backgroundTasks.shutdown();
    } finally {
      ui.renderer.clearFooter();
      terminal.cleanup();
      // 收尾显示由启动时选定的模式决定：fullscreen 已离开 alternate screen，不再补空行。
      if (ui.exit.writeFinalNewline) output.write('\n');
      observation.close();
    }
  }

  /**
   * 停止 spinner、渲染最终 transcript，并在退出前恢复终端状态。
   */
  function exit(): void {
    void shutdown().then(
      () => process.exit(0),
      () => process.exit(1)
    );
  }

  /** 先推进自动更新的空闲提示，再由渲染协调器决定当前 owner 是否需要计时重绘。 */
  function tickActivity(): void {
    if (lifecycle === 'stopped') return;
    // 通知被别的消费者压住时冻结计时：用户回到普通输入态后继续显示剩余时长。
    ui.tickNotices(ACTIVITY_REDRAW_INTERVAL_MS);
    // 响应占用结束后统一提交积压的异步通知;drain 自身在忙碌时保持排队。
    notices.drain();
    autoUpdate.tick();
    renderCoordinator.renderTimedActivity();
  }

  // 其余交互状态在命令与提交控制器之前建立；组装期间不处理输入。
  const toolApprovalReviewer = createToolApprovalReviewer({
    cwd: () => appContext.getCurrentCwd(),
    usageStore
  });
  const sessionTitleGenerator = createSessionTitleGenerator();
  const userQuestion = new UserQuestionPrompt(() => renderCoordinator.render());
  const filePicker = new FilePickerController(appContext.composerContext.composer, {
    cwd: () => appContext.getCurrentCwd(),
    onChange: () => renderCoordinator.render(),
    viewPort
  });

  // 命令可提交普通消息，因此 commandHost 的回调在实际执行命令时才访问下方的 submissionController。
  const commandHost = createCommandHost({
    appContext,
    renderRecords: (records) => renderCoordinator.renderRecords(records, 'main'),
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
    exit,
    hooks,
    mcpManager,
    render: renderCoordinator.render,
    renderResizeRecovery: renderCoordinator.renderResizeRecovery,
    submitUserMessage: (input) => submissionController.submitCommandMessage(input),
    usageStore,
    userConfigContext,
    view: viewPort
  });
  const defaultSlashCommandHandlers = createDefaultSlashCommandHandlers(
    () => userConfigContext.capture().getAppSettings().agentInstructionFileName,
    () => commandHost.mcp.listPrompts()
  );
  // 命令覆盖只在模式装配里发生一次；执行、识别与 slash 建议读同一份结果，handler 不检查后端。
  const slashCommandHandlers = ui.selectCommandHandlers(defaultSlashCommandHandlers);
  const commandRuntime = createCommandRuntime({
    resolveSlashCommand: (text: string) => resolveSlashCommand(text, slashCommandHandlers),
    host: commandHost,
    viewStore
  });

  appContext.configureSlashSuggestions({
    commands: () => [
      ...createSlashCommandDescriptors(slashCommandHandlers),
      ...commandHost.skills.listEnabledSkillDescriptors(),
      ...commandHost.mcp.listPromptCommands()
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
    render: renderCoordinator.render
  });

  // 更新提示由启动后的 activity tick 驱动；其空闲门控届时才读取下方的输入路由与时间戳。
  const autoUpdate = new AutoUpdateController({
    applyUpdate: updateDependencies.applyUpdate || ((latestVersion) => runUpdateAndRestart({latestVersion})),
    canPresent: canPresentAutoUpdate,
    checkUpdate: updateDependencies.checkUpdate || (() => checkForUpdate({
      configEnabled: userConfigContext.capture().getAppSettings().checkUpdatesOnStartup,
      currentVersion: readPackageVersion()
    })),
    exit: (code) => process.exit(code),
    persistIgnoredVersion,
    render: () => renderCoordinator.render(),
    shutdown: () => shutdown()
  });

  // 输入优先级、鼠标命中和 key parser 最后接线；只有 start() 完成组装后才注册终端监听。
  const activeInputResolver = createActiveInputRouting({
    appContext,
    autoUpdate,
    cancelReferencePreparation: () => commandHost.reference.cancelPreparation(),
    command: commandRuntime,
    dispatchPendingMessage: () => submissionController.dispatchPendingMessage(),
    exit,
    filePicker,
    localSurface: {
      dismiss(): void {
        if (referenceErrorSurface) {
          referenceErrorSurface = null;
        } else {
          mcpDiagnosticSurface = null;
        }
      },
      getSurface: () => referenceErrorSurface || mcpDiagnosticSurface
    },
    // 模式专属浮层仍插在统一优先级的固定位置，resolver 不依赖具体控制器。
    popoverConsumers: ui.inputConsumers,
    render: renderCoordinator.render,
    subagentView,
    toolApproval,
    userQuestion
  });
  // 指针处理器注册表：command 语义由共享装配常驻，模式专属交互各自注册。
  // 后续新增交互只需注册 handler 并输出区域，不修改路由层。
  const pointerHandlers = createPointerHandlerRegistry();
  pointerHandlers.register({
    id: 'command',
    // command 区域的 owner 是当前 session 身份；只有它与 live consumer 一致时才可执行。
    matches: (owner) => activeInputResolver.getPointerConsumer()?.id === owner,
    handlePointer(target, phase) {
      const consumer = activeInputResolver.getPointerConsumer();
      if (!consumer?.handlePointer || target.kind !== 'command') return;
      settlePointerResult(consumer.handlePointer(target.target, phase === 'activate'));
    },
    handleWheel(target, direction) {
      const consumer = activeInputResolver.getPointerConsumer();
      if (!consumer?.handleWheel || target.pane !== 'secondary') return;
      settlePointerResult(consumer.handleWheel(target.pane, direction));
    }
  });
  ui.registerPointerHandlers(pointerHandlers);
  footerPointer = new PointerRouter({
    registry: pointerHandlers,
    // hover 高亮需要一帧反馈；其余语义由 handler 自行触发重绘。
    requestRender: () => renderCoordinator.render(),
    terminal
  });
  const inputController = new InputEventController({
    appContext,
    resolver: activeInputResolver,
    openFilePicker: (triggerStart) => filePicker.open(triggerStart),
    openSubagentView: () => subagentView.toggle(),
    submitComposer: () => submissionController.submitComposer(),
    interruptActiveShellCommand,
    interruptActiveTurn,
    exit,
    render: renderCoordinator.render,
    toggleAllowAllForSession: () => toolApproval.toggleAllowAllForSession(),
    // 选区只在 fullscreen 存在；Esc 的优先级与引用清理、turn/shell 中断保持不变。
    clearTranscriptSelection: () => ui.clearSelection(),
    pointer: footerPointer
  });

  /** 接收已解析的主会话提交，记录观测事实并运行 agent；结束时只清理本轮的观测范围。 */
  async function startMainAssistantTurn(submission: AssistantTurnSubmission): Promise<void> {
    const turnObservationScope: AssistantTurnScope = {interactionMode: appContext.getInteractionMode(), runtimeKind: 'tui'};
    activeTurnObservationScope = turnObservationScope;
    observation.userSubmitted({
      interactionMode: appContext.getInteractionMode(),
      text: submission.userText,
      displayText: submission.displayText,
      attachmentCount: submission.attachments?.length || 0,
      recordCount: appContext.transcriptContext.getRecordCount()
    });
    try {
      await runAssistantTurn({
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
        renderRecords: (records) => renderCoordinator.renderRecords(records, 'main'),
        render: (finalizeRecord) => renderCoordinator.render(finalizeRecord, 'main')
      });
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
    renderCoordinator.render();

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
      renderCoordinator.renderRecords([appContext.turnContext.finishShellCommand(result, includeInContext)], 'main');
    } catch (error: unknown) {
      renderCoordinator.renderRecords([appContext.turnContext.failShellCommand(error)], 'main');
    } finally {
      if (activeShellController === shellController) {
        activeShellController = null;
      }
      // shell 已释放响应锁:在回到 composer 之前提交积压通知。
      notices.drain();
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
      renderCoordinator.render(result.reasoningRecord, 'main');
    }

    if (result.partialRecord) {
      renderCoordinator.render(result.partialRecord, 'main');
    }

    if (result.interruptedToolRecords) {
      renderCoordinator.renderRecords(result.interruptedToolRecords, 'main');
    }

    if (result.noticeRecord) {
      renderCoordinator.renderRecords([result.noticeRecord], 'main');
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
   * 端口内部也已处理空 sessionId 与无后台管理器两种空情形，这里只补一条失败提示。
   * 运行中切换已在指针处理器里被挡掉，因此不需要任何中断逻辑。
   */
  function switchSession(sessionId: string): void {
    const leavingSessionId = commandHost.transcript.getCurrentSessionId();

    if (!commandHost.transcript.loadSession(sessionId)) {
      notices.notify({level: 'error', text: '无法恢复该会话，已保持当前会话'});
      return;
    }

    void commandHost.transcript.stopSessionTasks(leavingSessionId).catch(() => {});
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
   * 空闲门控：任何会接管 footer、消费输入或打断用户的活动活跃时都不适合呈现更新提示；
   * 条件不满足时等待下一个 activity tick 重试，不降级为 toast 或 transcript 记录。
   */
  function canPresentAutoUpdate(): boolean {
    if (renderCoordinator.currentOwner() !== 'main' || activeInputResolver.hasActiveExcept('auto-update')) {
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

    if (getText(appContext.composerContext.composer).trim() !== '') {
      return false;
    }

    return Date.now() - inputController.getLastInputAt() >= AUTO_UPDATE_INPUT_IDLE_MS;
  }

  /** 记录忽略版本；写入失败降级为仅本次会话忽略，不打扰用户。 */
  function persistIgnoredVersion(version: string): void {
    try {
      const statePath = getDefaultUpdateStatePath();
      writeUpdateState({...readUpdateState(statePath), ignoredVersion: version}, statePath);
    } catch {
      // 状态文件不可写时只保留会话级忽略。
    }
  }

  /** 启动 app 并注册配置、输入和 resize 监听；仅初始状态允许启动。 */
  function start(): void {
    if (lifecycle !== 'created') {
      return;
    }

    lifecycle = 'running';
    try {
      unsubscribeConfig = userConfigContext.subscribe((change) => {
        if (lifecycle === 'stopped') return;
        const modelChanged = change.domains.llm ? appContext.applyModelConfigSnapshot(change.snapshot) : false;
        const settingsRefresh = change.domains.appSettings
          ? appContext.applyAppSettingsSnapshot(change.snapshot)
          : null;

        if ((change.domains.llm && !modelChanged) || change.domains.tools) {
          appContext.clearContextUsage();
        }
        if (!initialRenderComplete) {
          return;
        }
        if (settingsRefresh?.reasoningVisibilityChanged
          || (settingsRefresh?.historyRenderLineLimitChanged && renderCoordinator.currentOwner() === 'main')) {
          renderCoordinator.renderResizeRecovery();
        } else if (modelChanged
          || settingsRefresh?.slashSuggestionLimitChanged
          || settingsRefresh?.mouseInteractionChanged
          || settingsRefresh?.statusLineSegmentsChanged) {
          renderCoordinator.render();
        }
      });
      userConfigContext.startWatching(
        (error) => {
          if (lifecycle !== 'stopped') observation.configurationWatchFailed({error});
        }
      );
    } catch (error: unknown) {
      observation.configurationWatchFailed({error});
    }
    observation.appStarted({
      scope: {cwd: appContext.getCurrentCwd(), nodeVersion: appContext.getNodeVersion(), pid: process.pid},
      terminalSize: terminal.getSize()
    });
    renderCoordinator.renderInitial();
    initialRenderComplete = true;
    activityTimer = setInterval(tickActivity, ACTIVITY_REDRAW_INTERVAL_MS);
    autoUpdate.start();

    appContext.setMcpBootstrapStatus('initializing');
    appContext.turnContext.startSpinner('working');
    renderCoordinator.render();
    mcpBootstrapTask = mcpManager.bootstrap().catch((error: unknown) => {
      if (lifecycle === 'stopped') return;
      mcpDiagnosticSurface = {kind: 'info', title: 'MCP initialization', lines: [`bootstrap: ${sanitizeMcpError(error)}`], dismissal: 'enter-or-esc'};
    }).then(() => {
      if (lifecycle === 'stopped') return;
      appContext.turnContext.stopSpinner();
      appContext.turnContext.clearWorking();
      appContext.setMcpBootstrapStatus('ready');
      const diagnostics = mcpManager.getDiagnostics();

      if (!mcpDiagnosticSurface && diagnostics.length > 0) {
        mcpDiagnosticSurface = {kind: 'info', title: 'MCP initialization', lines: diagnostics.map((diagnostic) => `${diagnostic.serverName}: ${diagnostic.message}`), dismissal: 'enter-or-esc'};
      }

      renderCoordinator.render();
    }).finally(() => {
      mcpBootstrapTask = null;
    });

    if (typeof input.on === 'function') {
      input.on('data', inputController.handleChunk);
    }

    if (typeof output.on === 'function') {
      output.on('resize', renderCoordinator.handleResize);
    }
  }

  return {
    exit,
    handleChunk: inputController.handleChunk,
    handleEvent: inputController.handleEvent,
    render: renderCoordinator.render,
    renderResizeRecovery: renderCoordinator.renderResizeRecovery,
    start
  };
}

export {
  createApp
};
