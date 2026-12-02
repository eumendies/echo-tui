import {ComposerContext} from './composer-context';
import {ModelContext, type AgentModelSelectionOverride} from './model-context';
import {ModelTuningContext} from './model-tuning-context';
import {RenderContext} from './render-context';
import {SlashSuggestionContext} from './slash-suggestion-context';
import {TranscriptContext} from './transcript-context';
import {TurnContext} from './turn-context';
import {SubagentRunContext} from './subagent-run-context';
import {ChangeHistoryContext} from './change-history-context';
import {ConversationReferenceContext} from './conversation-reference-context';
import {PendingMessageContext} from './pending-message-context';
import {INPUT_EVENTS} from '../../input/event-types';
import {createDiffSourceResult} from '../diff/source';
import {DEFAULT_TUI_THEME, type TuiTheme} from '../../config/theme-config';
import {STATUS_LINE_SEGMENT_KEYS} from '../../config/app-settings-config';
import type {UserConfigContext, UserConfigSnapshot} from '../../config/user-config-context';
import {createSessionModelSettingsStore} from '../../persistence/session-model-settings-store';
import {isShellInteractionMode} from '../../types/agent';
import {createModeTransitionUserMessage} from '../../agent/context/interaction-mode';
import {hasUnconfirmedBashCommands, UNCONFIRMED_BASH_UNDO_REASON} from '../../tools/bash-command-runner';

import type {TerminalController} from '../../types/app';
import type {ActiveTurnMessagePolicy, AgentSessionInput, AgentUserConfigSnapshot, ContextUsage, InteractionMode, ReasoningEffort} from '../../types/agent';
import type {AgentToolPolicy} from '../../types/agent';
import type {BackgroundTaskManager} from '../../types/background-task';
import type {ToolApprovalSettings} from '../../config/app-settings-config';
import type {DiffSourceResult} from '../../types/diff';
import type {CommandSurface, CommandWorkspaceSwitchResult, SlashCommandDescriptor} from '../../types/command';
import type {InputEvent} from '../../types/input';
import type {RenderState, SlashSuggestionState, StatusLineModelRenderState} from '../../types/render';
import type {ToolExecutionResult} from '../../types/tool';
import type {TranscriptForkResult, TranscriptRecord, TranscriptSessionDeleteResult, TranscriptStore, UserTranscriptMetadata} from '../../types/transcript';
import type {SessionModelSettingsStore} from '../../types/session-model-settings';
import type {ChangeCheckpoint, UndoExecuteResult} from '../../types/change-history';

const BACKGROUND_WRITE_UNDO_REASON = '仍有后台命令可能写入文件，请稍后重试。';
import type {AssistantTurnHandle, InterruptAssistantTurnResult} from './turn-context';

/** AppContext 在会话生命周期节点需要触发的授权 sidecar 动作；由组合根绑定真实 ToolApprovalPrompt。 */
type SessionApprovalsLifecycle = {
  clearForNewSession: () => void; // 新会话边界清空内存授权。
  discardSession: (sessionId: string) => void; // 尽力删除已删除历史会话的授权 sidecar。
  inheritToNewSession: () => void; // 把当前授权写入新会话 sidecar，用于 /fork 继承。
  relocateSession: (fromCwd: string, toCwd: string, sessionId: string) => void; // 把授权 sidecar 搬到新项目分区，用于工作目录迁移。
  restoreForSession: () => void; // 从当前会话 sidecar 恢复授权，用于 /resume。
};

type AppSettingsApplyResult = {
  agentInstructionFileChanged: boolean; // 项目指令来源变化，需要清除旧上下文用量。
  historyRenderLineLimitChanged: boolean; // 主会话稳定历史软预算变化，仅在主投影可见时恢复历史。
  reasoningVisibilityChanged: boolean; // 推理摘要可见性变化，需要更新渲染。
  skillCatalogContextRatioChanged: boolean; // 技能目录预算变化，使旧上下文用量失效。
  slashSuggestionLimitChanged: boolean; // slash 建议列表高度预算变化。
  mouseInteractionChanged: boolean; // 终端鼠标协议与可执行 hit region 是否需要重新投影。
  statusLineSegmentsChanged: boolean; // status line 段显隐变化，只需重绘 footer。
  toolApprovalChanged: boolean; // 审批模式或 reviewer profile 是否变化，不代表需要 transcript 重绘。
};

function isInteractionMode(value: unknown): value is InteractionMode {
  return value === 'normal' || value === 'plan' || value === 'shell' || value === 'shell-local';
}

/** 只把受控失败原因映射成文案；store 已给出的具体原因（读取、改写、移动）由调用方优先透出。 */
function createCwdSwitchFailureMessage(reason: 'missing' | 'conflict' | 'failed'): string {
  if (reason === 'conflict') {
    return '目标目录已存在同名会话记录';
  }

  if (reason === 'missing') {
    return '当前会话记录已不存在';
  }

  return '无法迁移会话记录';
}

/**
 * 组合单个 createApp 实例需要的语义 context；状态由各子 context 自己持有。
 */
class AppContext {
  /** 后台 bash 管理器;只有交互式主会话装配,headless 与测试可缺省。 */
  readonly backgroundTasks: BackgroundTaskManager | null;
  private readonly getCurrentCwdValue: string | (() => string);
  private readonly getNodeVersionValue: string | (() => string);
  readonly composerContext: ComposerContext;
  readonly transcriptContext: TranscriptContext;
  readonly modelContext: ModelContext;
  readonly modelTuningContext: ModelTuningContext;
  readonly turnContext: TurnContext;
  readonly subagentRunContext: SubagentRunContext;
  readonly changeHistoryContext: ChangeHistoryContext;
  readonly conversationReferenceContext: ConversationReferenceContext;
  readonly pendingMessageContext: PendingMessageContext;
  readonly renderContext: RenderContext;
  private theme: TuiTheme;
  private appSettingsSnapshot: UserConfigSnapshot;
  private slashSuggestionContext: SlashSuggestionContext;
  private interactionMode: InteractionMode;
  private contextUsage: ContextUsage | null;
  private mcpBootstrapStatus: 'idle' | 'initializing' | 'ready';
  private modelConfigSnapshot: UserConfigSnapshot;
  private readonly userConfigContext: UserConfigContext;
  private readonly sessionModelSettingsStore: SessionModelSettingsStore;
  private toolApprovalLifecycle: SessionApprovalsLifecycle | null = null;

  constructor(
    terminal: TerminalController,
    transcriptStore: TranscriptStore,
    cwd: string | (() => string),
    nodeVersion: string | (() => string),
    theme: TuiTheme = DEFAULT_TUI_THEME,
    sessionModelSettingsStore: SessionModelSettingsStore = createSessionModelSettingsStore(transcriptStore),
    userConfigContext: UserConfigContext,
    backgroundTasks: BackgroundTaskManager | null = null
  ) {
    if (!userConfigContext) {
      throw new Error('AppContext 必须注入共享的 UserConfigContext');
    }
    this.getCurrentCwdValue = cwd;
    this.getNodeVersionValue = nodeVersion;
    this.backgroundTasks = backgroundTasks;
    this.userConfigContext = userConfigContext;
    this.sessionModelSettingsStore = sessionModelSettingsStore;
    this.modelConfigSnapshot = userConfigContext.capture();
    this.appSettingsSnapshot = this.modelConfigSnapshot;
    const initialAppSettings = this.appSettingsSnapshot.getAppSettings();

    this.composerContext = new ComposerContext(() => this.turnContext.isResponding());
    this.transcriptContext = new TranscriptContext(transcriptStore, () => this.getCurrentCwd());
    this.modelContext = new ModelContext({
      config: {
        getModelInfo: () => this.modelConfigSnapshot.getLlmModelConfigInfo(),
        resolveLlmConfig: (options) => this.modelConfigSnapshot.resolveLlmConfig(options)
      },
      getCurrentCwd: () => this.getCurrentCwd(),
      getCurrentSessionId: () => this.transcriptContext.getCurrentSessionId(),
      settingsStore: sessionModelSettingsStore
    });
    this.modelTuningContext = new ModelTuningContext();
    this.turnContext = new TurnContext(this.transcriptContext);
    this.subagentRunContext = new SubagentRunContext();
    this.changeHistoryContext = new ChangeHistoryContext();
    this.conversationReferenceContext = new ConversationReferenceContext();
    this.pendingMessageContext = new PendingMessageContext();
    this.theme = theme;
    this.interactionMode = initialAppSettings.defaultInteractionMode;
    this.contextUsage = null;
    this.mcpBootstrapStatus = 'idle';
    this.slashSuggestionContext = new SlashSuggestionContext([], {
      hasActiveCommandSession: () => false,
      isAssistantTurnActive: () => this.turnContext.canInterruptAssistantTurn()
    });
    this.renderContext = new RenderContext(
      terminal,
      () => this.getCurrentCwd(),
      () => this.getNodeVersion(),
      this.composerContext,
      {
        canInterruptAssistantTurn: () => this.turnContext.canInterruptAssistantTurn(),
        getPending: () => this.subagentRunContext.getPending() || this.turnContext.getPending(),
        getOutputRate: () => this.turnContext.getOutputRate(),
        getWorking: () => this.turnContext.getWorking()
      },
      this,
      () => this.interactionMode,
      this.theme
    );
  }

  getMcpBootstrapStatus(): 'idle' | 'initializing' | 'ready' {
    return this.mcpBootstrapStatus;
  }

  setMcpBootstrapStatus(status: 'idle' | 'initializing' | 'ready'): void {
    this.mcpBootstrapStatus = status;
  }

  /**
   * 返回当前 app 工作目录；持久化分区和 banner 展示共用同一来源。
   */
  getCurrentCwd(): string {
    return String(typeof this.getCurrentCwdValue === 'function' ? this.getCurrentCwdValue() : this.getCurrentCwdValue);
  }

  /**
   * 返回当前实例缓存的超限图片压缩偏好，供提交前 mention 展开使用。
   */
  getAutoCompressImages(): boolean {
    return this.userConfigContext.capture().getAppSettings().autoCompressImages;
  }

  /** 返回当前实例缓存的 UI 鼠标交互开关；main render 据此决定是否暴露可执行 hit region。 */
  isMouseInteractionEnabled(): boolean {
    return this.appSettingsSnapshot.getAppSettings().mouseInteractionEnabled;
  }

  /**
   * 返回工具审批设置副本，供 assistant turn 在启动时固定策略与模型引用。
   */
  getToolApprovalSettings(snapshot: AgentUserConfigSnapshot = this.userConfigContext.capture()): ToolApprovalSettings {
    const settings = snapshot.getAppSettings();
    return {
      mode: settings.toolApprovalMode,
      ...(settings.toolApprovalModelProfileId ? {modelProfileId: settings.toolApprovalModelProfileId} : {})
    };
  }

  /** 捕获当前用户配置 revision，供一次操作的所有下游请求共享。 */
  captureUserConfigSnapshot(): UserConfigSnapshot {
    return this.userConfigContext.capture();
  }

  /**
   * 返回当前 Node.js 版本展示文本。
   */
  getNodeVersion(): string {
    return String(typeof this.getNodeVersionValue === 'function' ? this.getNodeVersionValue() : this.getNodeVersionValue);
  }

  /**
   * 返回当前交互模式；mode 选择不写配置，模型可见切换由下一条 user record 持久化。
   */
  getInteractionMode(): InteractionMode {
    return this.interactionMode;
  }

  /**
   * 切换当前交互模式，供本地 slash 命令控制 agent 工具边界。
   */
  setInteractionMode(mode: InteractionMode): void {
    this.interactionMode = mode;
  }

  /**
   * 替换当前进程的 render theme；后续快照和重绘都会使用新 theme。
   */
  setTheme(theme: TuiTheme): void {
    this.theme = theme;
    this.renderContext.theme = theme;
  }

  /**
   * 在普通、规划、进入上下文的 shell 和本地 shell 之间循环切换。
   */
  cycleInteractionMode(): InteractionMode {
    if (this.interactionMode === 'normal') {
      this.setInteractionMode('plan');
      return this.interactionMode;
    }

    if (this.interactionMode === 'plan') {
      this.setInteractionMode('shell');
      return this.interactionMode;
    }

    if (this.interactionMode === 'shell') {
      this.setInteractionMode('shell-local');
      return this.interactionMode;
    }

    const nextMode = 'normal';
    this.setInteractionMode(nextMode);
    return nextMode;
  }

  /**
   * 组合渲染层需要的瞬时状态，避免 main.ts 反复散落访问实例字段。
   */
  createRenderState(options: {commandSurface?: CommandSurface | null; footerInteractionId?: RenderState['footerInteractionId']; toolApproval?: {isAllowAllForSession(): boolean} | null} = {}): RenderState {
    const appSettings = this.userConfigContext.capture().getAppSettings();
    const commandSurface = options.commandSurface ?? null;
    const modelTuningSnapshot = commandSurface ? null : this.modelTuningContext.getRenderState();
    const slashSuggestions = commandSurface || modelTuningSnapshot || this.mcpBootstrapStatus === 'initializing' ? null : this.getSlashSuggestionState();
    const model = commandSurface
      ? undefined
      : modelTuningSnapshot
        ? {
            kind: 'tuning' as const,
            label: modelTuningSnapshot.modelLabel,
            effort: modelTuningSnapshot.effort,
            activeField: modelTuningSnapshot.activeField,
            ...(modelTuningSnapshot.error ? {error: modelTuningSnapshot.error} : {})
          }
        : this.createStatusLineModelRenderState();

    const state = this.renderContext.createRenderState({
      commandSurface,
      conversationReference: this.conversationReferenceContext.getRenderState(),
      contextUsage: this.contextUsage,
      footerInteractionId: options.footerInteractionId,
      model,
      pendingMessage: this.pendingMessageContext.getRenderState(),
      renderPreferences: {
        historyRenderLineLimit: appSettings.historyRenderLineLimit,
        showReasoningSummary: appSettings.showReasoningSummary,
        slashSuggestionMaxVisible: appSettings.slashSuggestionMaxVisible,
        statusLineSegments: appSettings.statusLineSegments
      },
      allowAllTools: options.toolApproval?.isAllowAllForSession() || false,
      sessionTitle: this.transcriptContext.getSessionTitle(),
      slashSuggestions
    });

    // 全屏后端据此决定是否暴露会话视口滚轮区域；inline 渲染路径不读取该字段。
    return {...state, mouseInteractionEnabled: this.isMouseInteractionEnabled()};
  }

  /**
   * 从当前模型快照启动 composer 调节；配置不可用时返回 false 且不创建瞬时状态。
   */
  openModelTuning(): boolean {
    if (this.turnContext.responding || this.mcpBootstrapStatus === 'initializing' || isShellInteractionMode(this.interactionMode)) {
      return false;
    }

    return this.modelTuningContext.open(this.modelContext.createModelCommandInfo());
  }

  /**
   * 原子应用暂存 model/effort；失败时保留调节状态并显示脱敏错误。
   */
  applyModelTuning(): boolean {
    const selection = this.modelTuningContext.getSelection();

    if (!selection) {
      return false;
    }

    const result = this.modelContext.selectModelAndEffort(selection.modelId, selection.effort);

    if (!result.ok) {
      this.modelTuningContext.setError(result.error || '无法保存模型调节选择');
      return false;
    }

    this.clearContextUsage();

    this.modelTuningContext.cancel();
    return true;
  }

  /**
   * 消费活跃调节模式的 modal 输入；Exit 留给 app 全局退出流程处理。
   */
  handleModelTuningEvent(event: InputEvent): boolean {
    if (!this.modelTuningContext.isActive() || event.type === INPUT_EVENTS.EXIT) {
      return false;
    }

    if (event.type === INPUT_EVENTS.ESCAPE || event.type === INPUT_EVENTS.TOGGLE_MODEL_TUNING) {
      this.modelTuningContext.cancel();
      return true;
    }

    if (event.type === INPUT_EVENTS.TAB || event.type === INPUT_EVENTS.SHIFT_TAB) {
      this.modelTuningContext.toggleField();
      return true;
    }

    if (event.type === INPUT_EVENTS.MOVE_LEFT || event.type === INPUT_EVENTS.MOVE_RIGHT) {
      this.modelTuningContext.cycle(event.type === INPUT_EVENTS.MOVE_LEFT ? -1 : 1);
      return true;
    }

    if (event.type === INPUT_EVENTS.SUBMIT) {
      this.applyModelTuning();
      return true;
    }

    return true;
  }

  /**
   * 保存最近一次 provider 返回的真实 context usage；该状态只用于当前进程 status line。
   */
  setContextUsage(usage: ContextUsage): void {
    this.contextUsage = {...usage};
  }

  /**
   * 清理已失去语义的 provider usage，例如模型切换、清空或恢复会话后。
   */
  clearContextUsage(): void {
    this.contextUsage = null;
  }

  /**
   * 返回当前 provider context usage 快照，避免命令层修改 AppContext 持有的瞬时状态。
   */
  getContextUsage(): ContextUsage | null {
    return this.contextUsage
      ? {...this.contextUsage, segments: this.contextUsage.segments ? [...this.contextUsage.segments] : undefined}
      : null;
  }

  /**
   * 配置文件发生外部变化时刷新模型缓存；模型语义变化会使旧 context usage 失效。
   */
  applyModelConfigSnapshot(snapshot: UserConfigSnapshot): boolean {
    this.modelConfigSnapshot = snapshot;
    const changed = this.modelContext.refreshModelState();

    if (changed) {
      this.clearContextUsage();
    }

    return changed;
  }

  /**
   * 刷新常规设置缓存并报告渲染影响；工具 schema 的失效由共享 tools 域刷新链路处理。
   */
  applyAppSettingsSnapshot(snapshot: UserConfigSnapshot): AppSettingsApplyResult {
    const previous = this.appSettingsSnapshot.getAppSettings();
    const next = snapshot.getAppSettings();
    const agentInstructionFileChanged = next.agentInstructionFileName !== previous.agentInstructionFileName;
    const historyRenderLineLimitChanged = next.historyRenderLineLimit !== previous.historyRenderLineLimit;
    const reasoningVisibilityChanged = next.showReasoningSummary !== previous.showReasoningSummary;
    const skillCatalogContextRatioChanged = next.skillCatalogContextRatio !== previous.skillCatalogContextRatio;
    const slashSuggestionLimitChanged = next.slashSuggestionMaxVisible !== previous.slashSuggestionMaxVisible;
    const mouseInteractionChanged = next.mouseInteractionEnabled !== previous.mouseInteractionEnabled;
    // 逐项比较六个开关：快照每次刷新都会产生新对象，整对象引用比较会把同值通知误判成变化。
    const statusLineSegmentsChanged = STATUS_LINE_SEGMENT_KEYS.some(
      (segment) => next.statusLineSegments[segment] !== previous.statusLineSegments[segment]
    );
    const toolApprovalChanged = next.toolApprovalMode !== previous.toolApprovalMode
      || next.toolApprovalModelProfileId !== previous.toolApprovalModelProfileId;

    this.appSettingsSnapshot = snapshot;
    if (agentInstructionFileChanged || skillCatalogContextRatioChanged) {
      this.clearContextUsage();
    }
    return {agentInstructionFileChanged, historyRenderLineLimitChanged, reasoningVisibilityChanged, skillCatalogContextRatioChanged, slashSuggestionLimitChanged, mouseInteractionChanged, statusLineSegmentsChanged, toolApprovalChanged};
  }

  /**
   * 读取当前选择模型的展示名；配置不可用时返回稳定占位，避免 footer 重绘打断主流程。
   */
  private createStatusLineModelRenderState(): StatusLineModelRenderState {
    const model = this.turnContext.getActiveStatusLineModelState() ?? this.modelContext.getStatusLineModelState();

    return {
      kind: 'default',
      label: model.modelLabel,
      ...(model.reasoningEffort ? {effort: model.reasoningEffort} : {}),
      ...(model.skillOverride ? {skillOverride: true} : {})
    };
  }

  /**
   * 配置 composer 编辑态 slash 命令提示；AppContext 仍是 main.ts 唯一直接持有的语义 context。
   */
  configureSlashSuggestions(commands: SlashCommandDescriptor[] | (() => SlashCommandDescriptor[]), hasActiveCommandSession: () => boolean): void {
    this.slashSuggestionContext = new SlashSuggestionContext(commands, {
      hasActiveCommandSession,
      isAssistantTurnActive: () => this.turnContext.canInterruptAssistantTurn()
    });
  }

  /**
   * 返回当前 composer 对应的 slash suggestion 渲染状态。
   */
  getSlashSuggestionState(): SlashSuggestionState | null {
    return this.slashSuggestionContext.getState(this.composerContext.getText());
  }

  /**
   * 处理 composer 编辑态 slash suggestion 事件；返回事件是否已被消费。
   */
  handleSlashSuggestionEvent(event: InputEvent): boolean {
    const composerText = this.composerContext.getText();

    if (!this.slashSuggestionContext.isVisible(composerText)) {
      return false;
    }

    if (event.type === INPUT_EVENTS.MOVE_UP) {
      this.slashSuggestionContext.moveSelection(composerText, -1);
      return true;
    }

    if (event.type === INPUT_EVENTS.MOVE_DOWN) {
      this.slashSuggestionContext.moveSelection(composerText, 1);
      return true;
    }

    if (event.type === INPUT_EVENTS.TAB || event.type === INPUT_EVENTS.SUBMIT) {
      const completedText = this.slashSuggestionContext.completeSelection(composerText, {appendSpace: event.type === INPUT_EVENTS.TAB});

      if (completedText) {
        this.composerContext.leaveHistoryBrowsing();
        this.composerContext.setText(completedText);
        this.slashSuggestionContext.resetSelection();
      }

      return event.type === INPUT_EVENTS.TAB;
    }

    return false;
  }

  /**
   * 处理 slash 建议的鼠标命中；点击只完成命令文本，不复用 Enter 的提交语义。
   */
  handleSlashSuggestionPointer(index: number, activate: boolean): boolean {
    const composerText = this.composerContext.getText();

    if (!this.slashSuggestionContext.isVisible(composerText)) {
      return false;
    }

    const focused = this.slashSuggestionContext.selectIndex(composerText, index);

    if (!activate) {
      return focused;
    }

    const completedText = this.slashSuggestionContext.completeSelection(composerText, {appendSpace: true});

    if (!completedText) {
      return focused;
    }

    this.composerContext.leaveHistoryBrowsing();
    this.composerContext.setText(completedText);
    this.slashSuggestionContext.resetSelection();
    return true;
  }

  /**
   * 恢复 session 的活跃 transcript 及关联状态，只返回成功标志，不向调用方复制会话记录。
   */
  loadTranscriptSession(sessionId: string): boolean {
    const loadedSession = this.transcriptContext.loadSession(sessionId);

    if (loadedSession) {
      this.conversationReferenceContext.clear();
      this.pendingMessageContext.clear();
      this.changeHistoryContext.restoreHistory(this.transcriptContext.changeHistory);
      this.modelContext.restoreSession(sessionId);
      // 授权跟随会话：恢复成功后立刻用该 session 的 sidecar 替换进程内的临时授权。
      this.toolApprovalLifecycle?.restoreForSession();
    }

    return loadedSession;
  }

  /**
   * 切换会话工作目录，并把已落盘会话的持久化状态迁到目标分区。
   *
   * journal 迁移先于 chdir：迁移是最可能失败的步骤，它失败时工作目录完全没动过、无需回滚；
   * 反过来 chdir 失败时用一次反向迁移把 journal 搬回原分区。
   * 迁移成功后复用 `/resume` 的同一恢复事务，因此 journal、两个 sidecar、context usage 与重绘不会分叉。
   */
  switchCwd(toCwd: string): CommandWorkspaceSwitchResult {
    const fromCwd = this.getCurrentCwd();

    if (fromCwd === toCwd) {
      return {ok: true, cwd: toCwd, changed: false, migrated: false};
    }

    const sessionId = this.transcriptContext.getCurrentSessionId();

    if (sessionId) {
      const relocated = this.transcriptContext.transcriptStore.relocateSession(fromCwd, toCwd, sessionId);

      if (!relocated.ok) {
        return {ok: false, error: relocated.error || createCwdSwitchFailureMessage(relocated.reason)};
      }
    }

    try {
      process.chdir(toCwd);
    } catch {
      if (sessionId && !this.transcriptContext.transcriptStore.relocateSession(toCwd, fromCwd, sessionId).ok) {
        // 反向迁移也失败：journal 留在目标分区而工作目录没变。继续持有旧指针会让后续写入落到错误分区，
        // 因此解绑当前会话，让用户可以去目标目录用 /resume 找回它。
        this.clearTranscriptRecords();
        return {ok: false, error: `无法切换到该目录，会话已留在 ${toCwd} 分区，可在该目录用 /resume 恢复`};
      }

      return {ok: false, error: '无法切换到该目录'};
    }

    if (sessionId) {
      this.relocateSessionSidecars(fromCwd, toCwd, sessionId);

      // journal 已经落到新分区：恢复失败时如实上报，不把已迁移的会话谎称留在原处。
      if (!this.loadTranscriptSession(sessionId)) {
        return {ok: false, error: '会话已迁移，但无法在新目录重新加载'};
      }
    } else {
      this.conversationReferenceContext.clear();
      this.pendingMessageContext.clear();
    }

    // 两条分支都要清：旧目录的 provider 用量与新的工作目录没有关系。
    this.clearContextUsage();

    return {ok: true, cwd: toCwd, changed: true, migrated: Boolean(sessionId)};
  }

  /**
   * 删除非当前的历史 transcript，并在 journal 提交后尽力回收对应 sidecar。
   */
  deleteTranscriptSession(sessionId: string): TranscriptSessionDeleteResult {
    const result = this.transcriptContext.deleteSession(sessionId);
    if (!result.ok) {
      return result;
    }

    try {
      this.sessionModelSettingsStore.remove(this.getCurrentCwd(), result.sessionId);
    } catch {
      // Sidecar 仅用于恢复，清理失败不得改变已提交的 journal 删除结果。
    }

    // 授权 sidecar 的删除失败由 ToolApprovalPrompt 内部隔离，这里不重复兜底。
    this.toolApprovalLifecycle?.discardSession(result.sessionId);

    return result;
  }

  /**
   * 从当前稳定 transcript 创建独立 session，并协调新 sidecar 与失效的 provider usage。
   */
  forkTranscriptSession(): TranscriptForkResult {
    try {
      const result = this.transcriptContext.forkSession();

      if (result.ok) {
        this.modelContext.rebindCurrentSelectionToSession();
        this.clearContextUsage();
        // fork 是当前对话的延续，安全上下文不变：把源会话授权写入新 session。
        this.toolApprovalLifecycle?.inheritToNewSession();
      }

      return result;
    } catch {
      return {ok: false, reason: 'failed', error: '无法创建分叉会话'};
    }
  }

  /**
   * 清空当前 transcript records，并把当前持久化 session 指针从实例上解绑。
   */
  clearTranscriptRecords(): void {
    this.conversationReferenceContext.clear();
    this.pendingMessageContext.clear();
    this.transcriptContext.clearRecords();
    this.changeHistoryContext.restoreHistory(this.transcriptContext.changeHistory);
    this.modelContext.resetSessionToGlobalDefaults();
    // 新会话是新安全边界：清空内存授权，避免旧会话的批准泄漏到空白会话。
    this.toolApprovalLifecycle?.clearForNewSession();
  }

  /**
   * 绑定组合根创建的授权 context，使会话生命周期节点能够驱动 sidecar 的恢复、继承与清空。
   * 该方法只接受生命周期动作，AppContext 不持有审批队列或 surface 状态。
   */
  attachToolApprovalPrompt(lifecycle: SessionApprovalsLifecycle): void {
    this.toolApprovalLifecycle = lifecycle;
  }

  /**
   * 把两个按 session 派生的 sidecar 复制到目标分区。
   * 迁移提交点已经过去，因此任一失败都只降级该缓存：模型回落全局默认，授权从空集合开始。
   */
  private relocateSessionSidecars(fromCwd: string, toCwd: string, sessionId: string): void {
    try {
      const settings = this.sessionModelSettingsStore.read(fromCwd, sessionId);

      if (settings.kind === 'found') {
        this.sessionModelSettingsStore.write(toCwd, {
          sessionId,
          modelProfileId: settings.settings.modelProfileId,
          ...(settings.settings.reasoningEffortOverride !== undefined
            ? {reasoningEffortOverride: settings.settings.reasoningEffortOverride}
            : {})
        });
      }

      this.sessionModelSettingsStore.remove(fromCwd, sessionId);
    } catch {
      // settings sidecar 只服务恢复；写入失败不阻塞迁移，留待后续正常提交时再同步。
    }

    this.toolApprovalLifecycle?.relocateSession(fromCwd, toCwd, sessionId);
  }

  /**
   * 开始记录本轮 assistant loop 的文件变更 checkpoint。
   */
  beginChangeCheckpoint(): void {
    this.changeHistoryContext.beginCheckpoint({
      compactionBefore: this.transcriptContext.compaction ? {...this.transcriptContext.compaction} : undefined,
      cwd: this.getCurrentCwd(),
      transcriptStartIndex: this.transcriptContext.getRecordCount()
    });

    // 后台写任务跨轮存活:与它重叠的轮次即使正常结束也无法安全回退,必须在轮次开始时立即失效。
    const sessionId = this.transcriptContext.getCurrentSessionId();
    if (sessionId && this.backgroundTasks?.hasActiveWriteTask(sessionId)) {
      this.changeHistoryContext.invalidate(BACKGROUND_WRITE_UNDO_REASON);
    }
    if (hasUnconfirmedBashCommands(this.getCurrentCwd())) {
      this.changeHistoryContext.markUntracked(UNCONFIRMED_BASH_UNDO_REASON);
    }
  }

  /**
   * 完成本轮文件变更 checkpoint，并把它放入 history。
   */
  finalizeChangeCheckpoint(): void {
    const delta = this.changeHistoryContext.finalizeCheckpoint();

    if (delta) {
      this.transcriptContext.stageChangeHistoryDelta(delta);
    }

    this.transcriptContext.persistCurrentSession();
  }

  /**
   * 读取当前 `/diff` 数据源；Git 成功时使用真实工作区，否则使用持久化 history fallback。
   */
  createDiffSourceResult(): DiffSourceResult {
    return createDiffSourceResult({
      cwd: this.getCurrentCwd(),
      changeHistory: this.changeHistoryContext.getHistory()
    });
  }

  /**
   * 只有跨驻留边界的 undo 才预读完整历史，读取失败不得先改写文件；其余回退直接截短驻留后缀。
   */
  async executeUndo(): Promise<UndoExecuteResult> {
    const sessionId = this.transcriptContext.getCurrentSessionId();

    if (hasUnconfirmedBashCommands(this.getCurrentCwd())) {
      return {ok: false, reason: 'invalid', message: UNCONFIRMED_BASH_UNDO_REASON};
    }

    // 摘要入口与执行入口各自查询保护态,覆盖确认面板打开期间的状态变化。
    if (sessionId && this.backgroundTasks?.hasActiveWriteTask(sessionId)) {
      return {ok: false, reason: 'invalid', message: BACKGROUND_WRITE_UNDO_REASON};
    }

    const target = this.changeHistoryContext.last;
    let completeRecords: TranscriptRecord[] | undefined;
    if (target?.status === 'ready' && (target.compactionBefore?.activeStartIndex ?? 0) < this.transcriptContext.baseRecordIndex) {
      const loadedRecords = this.transcriptContext.getCompleteRecords();
      if (!loadedRecords) {
        return {ok: false, reason: 'restore_failed', message: '无法读取当前会话的完整历史'};
      }
      completeRecords = loadedRecords;
    }

    // 回退会删除本轮的后台启动记录:先停掉仍在运行的只读任务,再改写文件与 transcript。
    const cleanup = await this.stopUndoRangeBackgroundTasks(target, sessionId, completeRecords);
    if (!cleanup.ok) {
      return {ok: false, reason: 'invalid', message: cleanup.message};
    }

    if (this.changeHistoryContext.last?.id !== target?.id) {
      return {ok: false, reason: 'invalid', message: '回退目标已发生变化，请重新执行 /undo。'};
    }

    if (hasUnconfirmedBashCommands(this.getCurrentCwd())) {
      return {ok: false, reason: 'invalid', message: UNCONFIRMED_BASH_UNDO_REASON};
    }

    if (sessionId && this.backgroundTasks?.hasActiveWriteTask(sessionId)) {
      return {ok: false, reason: 'invalid', message: BACKGROUND_WRITE_UNDO_REASON};
    }

    const result = this.changeHistoryContext.executeUndo();

    if (!result.ok) {
      return result;
    }

    try {
      this.transcriptContext.restoreToBoundary(
        result.checkpoint.transcriptStartIndex,
        result.checkpoint.compactionBefore,
        completeRecords
      );
      this.changeHistoryContext.markLastUsed();
      this.clearContextUsage();
      return result;
    } catch (error: unknown) {
      return {
        ok: false,
        reason: 'restore_failed',
        message: error instanceof Error && error.message.trim() !== '' ? error.message : 'transcript 回退失败'
      };
    }
  }

  /**
   * 从待截断区间收集后台任务引用,并停止仍由当前实例持有的运行任务。
   * 写任务已在入口被拦截,这里只会命中只读任务;停止属于不可逆副作用,失败时保留记录供重试。
   */
  private async stopUndoRangeBackgroundTasks(
    checkpoint: ChangeCheckpoint | null,
    sessionId: string | null,
    completeRecords: TranscriptRecord[] | undefined
  ): Promise<{ok: true} | {ok: false; message: string}> {
    const manager = this.backgroundTasks;

    if (!manager || !checkpoint || !sessionId || checkpoint.status !== 'ready') {
      return {ok: true};
    }

    const records = completeRecords ?? this.transcriptContext.getResidentRecords();
    const baseIndex = completeRecords ? 0 : this.transcriptContext.baseRecordIndex;
    const startIndex = Math.max(0, checkpoint.transcriptStartIndex - baseIndex);
    const taskIds = new Set<string>();

    for (let index = startIndex; index < records.length; index += 1) {
      const record = records[index];

      if (record.role !== 'tool_result' || record.details.kind !== 'bash') {
        continue;
      }

      const background = record.details.background;

      if (!background || background.sessionId !== sessionId || background.ownerInstanceId !== manager.ownerInstanceId) {
        continue;
      }

      taskIds.add(background.taskId);
    }

    for (const taskId of taskIds) {
      const view = manager.getManaged(taskId);

      // 没有句柄的历史条目无需清理,也不得按文件状态推断仍在运行。
      if (!view || (view.state !== 'running' && view.state !== 'stopping')) {
        continue;
      }

      await manager.stop(taskId);
      const settled = manager.getManaged(taskId);

      if (settled && (settled.state === 'running' || settled.state === 'stopping')) {
        return {ok: false, message: `后台任务 ${taskId} 未能确认停止，未执行回退。`};
      }
    }

    return {ok: true};
  }

  /**
   * 复制活跃 transcript 与完整历史起点，将独立快照所有权交给 runtime 原地裁剪。
   */
  getAgentSession(skillOverride: AgentModelSelectionOverride = {}, snapshot?: AgentUserConfigSnapshot, toolPolicy?: AgentToolPolicy): AgentSessionInput {
    const modelSelection = this.modelContext.resolveAgentSelection(skillOverride);
    const sessionJournalPath = this.transcriptContext.getCurrentSessionJournalPath();
    const sessionId = this.transcriptContext.getCurrentSessionId();
    const capturedSnapshot = snapshot || this.userConfigContext.capture();
    const appSettings = capturedSnapshot.getAppSettings();

    return {
      records: structuredClone(this.transcriptContext.getResidentRecords()),
      baseRecordIndex: this.transcriptContext.baseRecordIndex,
      recordsOwnership: 'transfer',
      compaction: this.transcriptContext.compaction ? {...this.transcriptContext.compaction} : undefined,
      todoState: structuredClone(this.transcriptContext.todoState),
      interactionMode: this.interactionMode,
      compactionThresholdRatio: appSettings.compactionThresholdRatio,
      skillCatalogContextRatio: appSettings.skillCatalogContextRatio,
      userConfigSnapshot: capturedSnapshot,
      ...(sessionJournalPath ? {sessionJournalPath} : {}),
      ...(sessionId ? {sessionId} : {}),
      // 只读运行不注入后台能力:能力缺失本身就是该运行拒绝 background 的判据。
      ...(this.backgroundTasks && toolPolicy !== 'readonly' ? {backgroundTaskManager: this.backgroundTasks} : {}),
      ...(modelSelection || {})
    };
  }

  /**
   * 按提交记录的 mode 进入响应状态；共享转换函数仅在模型语义改变时追加切换说明。
   */
  beginUserTurn(userText: string, options: {displayText?: string; metadata?: UserTranscriptMetadata; attachments?: ToolExecutionResult['attachments']} = {}): TranscriptRecord {
    const interactionMode = options.metadata?.interactionMode ?? this.interactionMode;
    const transition = createModeTransitionUserMessage(userText, this.getLastSubmittedInteractionMode(), interactionMode);
    const record = this.turnContext.beginUserTurn(transition?.text || userText, {
      ...options,
      ...(transition ? {displayText: options.displayText || userText} : {}),
      metadata: {
        ...(options.metadata || {}),
        ...(transition ? {
          interactionMode,
          modeTransition: transition.metadata
        } : {})
      }
    });

    this.modelContext.persistCurrentSessionSettings();
    return record;
  }

  /**
   * 从已提交历史取得原始 interaction mode，包含同轮引导；无有效模式记录或历史读取失败时回退 normal。
   * 每个压缩周期最多回读一次：新的 user record 落入驻留后缀后，上面的驻留扫描即可命中。
   */
  private getLastSubmittedInteractionMode(): InteractionMode {
    const residentRecords = this.transcriptContext.getResidentRecords();
    for (let index = residentRecords.length - 1; index >= 0; index -= 1) {
      const record = residentRecords[index];

      if (record.role === 'user' && isInteractionMode(record.metadata?.interactionMode)) {
        return record.metadata.interactionMode;
      }
    }
    if (this.transcriptContext.baseRecordIndex > 0) {
      const records = this.transcriptContext.getCompleteRecords();
      if (records) {
        for (let index = this.transcriptContext.baseRecordIndex - 1; index >= 0; index -= 1) {
          const record = records[index];
          if (record.role === 'user' && isInteractionMode(record.metadata?.interactionMode)) return record.metadata.interactionMode;
        }
      }
    }
    return 'normal';
  }

  /**
   * 创建当前 assistant turn 句柄并固定启动 snapshot 的消息策略；句柄用于绑定回调和整轮取消。
   */
  beginAssistantTurn(modelProfileIdOverride?: string, reasoningEffortOverride?: ReasoningEffort, messagePolicy: ActiveTurnMessagePolicy = 'pending'): AssistantTurnHandle {
    const statusLineModel = modelProfileIdOverride || reasoningEffortOverride
      ? this.modelContext.resolveSkillOverrideStatusLineModelState({modelProfileIdOverride, reasoningEffortOverride})
      : this.modelContext.getStatusLineModelState();

    return this.turnContext.beginAssistantTurn(statusLineModel, messagePolicy);
  }

  /**
   * 中断当前 active assistant turn。
   */
  interruptActiveAssistantTurn(): InterruptAssistantTurnResult {
    const result = this.turnContext.interruptActiveAssistantTurn();

    if (result.interrupted) {
      this.subagentRunContext.markParentCancelled();
      this.finalizeChangeCheckpoint();
    }

    return result;
  }
}

export {
  AppContext,
  BACKGROUND_WRITE_UNDO_REASON
};
