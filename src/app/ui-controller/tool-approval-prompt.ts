import {INPUT_EVENTS} from '../../input/event-types';
import {formatSubagentRawName, isBuiltinSubagentName} from '../../agent/subagent/name';
import {applyComposerEditEvent, createComposer, getText} from '../../input/composer';
import {RUN_BASH_COMMAND_TOOL_NAME} from '../../tools/bash-tool-handler';
import {parseBashCommand} from '../../tools/tool-risk-classifier';
import {moveWrappedIndex} from '../utils';

import type {ToolApprovalDecision} from '../../types/agent';
import type {ChoiceCommandSurface, CommandViewPort} from '../../types/command';
import type {ComposerState} from '../../types/composer';
import type {InputEvent} from '../../types/input';
import type {MouseWheelDirection} from '../../types/input';
import type {SessionApprovalsStore} from '../../types/session-approvals';
import type {ToolApprovalRequest, ToolCall} from '../../types/tool';
import type {PointerClickTarget, PointerWheelTarget} from '../../types/pointer';
import type {UiInputController} from './ui-controller';

type ToolApprovalOptionId = 'allow_once' | 'allow_tool_for_session' | 'allow_command_for_session' | 'allow_all_for_session' | 'deny' | 'feedback';

type ToolApprovalOption = {
  id: ToolApprovalOptionId;
  label: string;
};

type ActiveToolApprovalRequest = {
  call: ToolCall;
  display?: ToolApprovalRequest;
  expanded: boolean; // 是否处于只读全文阅读模式；决议或返回面板时清除。
  feedbackComposer: ComposerState;
  options: ToolApprovalOption[]; // 授权选项只依赖工具名，建请求时算一次，避免每帧重建。
  selectedIndex: number;
  resolve: (decision: ToolApprovalDecision) => void;
};

type ToolApprovalPersistence = {
  getCwd: () => string; // 当前工作目录，决定 transcript 与 sidecar 的项目分区。
  getSessionId: () => string | null; // 当前已落盘会话标识；journal 尚未创建时为 null。
  onPersistError?: (error: unknown, operation: 'read' | 'write') => void; // sidecar 读写失败的提示与排障通道。
  store: SessionApprovalsStore; // 会话级授权 sidecar 读写入口。
};

const TOOL_APPROVAL_OPTIONS: ToolApprovalOption[] = [
  {id: 'allow_once', label: 'Allow once'},
  {id: 'allow_all_for_session', label: 'Allow all tools for this session'},
  {id: 'deny', label: 'Deny'},
  {id: 'feedback', label: 'Tell model what to do'}
];

const TOOL_APPROVAL_FEEDBACK_PLACEHOLDER = 'Type instruction for the model...';
const SURFACE_FEEDBACK_PLACEHOLDER = '输入给模型的修改建议';
const READER_WHEEL_STEP = 3;
const INTERRUPTED_APPROVAL_DECISION: ToolApprovalDecision = {kind: 'deny', message: 'Tool execution was interrupted.'};

/**
 * 管理 agent 工具执行前的用户授权 modal；只持有授权态，不触碰工具执行或主 composer。
 */
class ToolApprovalPrompt implements UiInputController<ChoiceCommandSurface> {
  readonly id = 'tool-approval';
  readonly isModal = true;
  activeRequest: ActiveToolApprovalRequest | null;
  private pendingRequests: ActiveToolApprovalRequest[];
  allowAllForSession: boolean;
  allowedToolsForSession: Set<string>;
  allowedBashCommandsForSession: Set<string>;
  onUpdate: () => void;
  private readonly persistence?: ToolApprovalPersistence;
  private readonly viewPort?: CommandViewPort;

  constructor(onUpdate: () => void, persistence?: ToolApprovalPersistence, viewPort?: CommandViewPort) {
    this.activeRequest = null;
    this.pendingRequests = [];
    this.allowAllForSession = false;
    this.allowedToolsForSession = new Set();
    this.allowedBashCommandsForSession = new Set();
    this.onUpdate = onUpdate;
    this.persistence = persistence;
    this.viewPort = viewPort;
  }

  /**
   * 处理一次工具授权请求；命中会话缓存时同步返回，只有真实打开选择界面时才返回 Promise。
   * 已有活跃请求时新请求进入 FIFO 队列等待，不抢占式拒绝现有请求。
   */
  request(call: ToolCall, display?: ToolApprovalRequest): ToolApprovalDecision | Promise<ToolApprovalDecision> {
    const cachedDecision = this.getCachedDecision(call);

    if (cachedDecision) {
      return cachedDecision;
    }

    return this.requestManual(call, display);
  }

  /** 返回当前会话缓存对该调用的决策；未授权时不创建 modal。 */
  getCachedDecision(call: ToolCall): ToolApprovalDecision | null {
    if (this.allowAllForSession) {
      return {kind: 'allow_all_for_session'};
    }

    if (call.toolName === RUN_BASH_COMMAND_TOOL_NAME) {
      const command = parseBashCommandCall(call);
      return command && this.allowedBashCommandsForSession.has(command)
        ? {kind: 'allow_command_for_session', toolName: RUN_BASH_COMMAND_TOOL_NAME, command}
        : null;
    }

    return this.allowedToolsForSession.has(call.toolName)
      ? {kind: 'allow_tool_for_session', toolName: call.toolName}
      : null;
  }

  /** 创建现有人工审批 modal；活跃请求存在时排队等待，调用方应先自行检查会话缓存。 */
  requestManual(call: ToolCall, display?: ToolApprovalRequest): Promise<ToolApprovalDecision> {
    return new Promise((resolve) => {
      const request: ActiveToolApprovalRequest = {
        call,
        display,
        expanded: false,
        feedbackComposer: createComposer(),
        options: this.createOptions(call),
        selectedIndex: 0,
        resolve
      };

      if (this.activeRequest) {
        this.pendingRequests.push(request);
        return;
      }

      this.activeRequest = request;
      this.onUpdate();
    });
  }

  /** 父 turn 中断时清算活跃与排队请求；全部以 interrupted 决议收尾，避免并行子 Agent 等待悬挂。 */
  cancelAllPending(): void {
    const request = this.activeRequest;
    const queued = this.pendingRequests;

    if (!request && queued.length === 0) {
      return;
    }

    this.resetReaderScroll(request);
    this.activeRequest = null;
    this.pendingRequests = [];
    request?.resolve(INTERRUPTED_APPROVAL_DECISION);
    for (const entry of queued) {
      entry.resolve(INTERRUPTED_APPROVAL_DECISION);
    }
    this.onUpdate();
  }

  /**
   * 返回当前是否存在需要用户处理的授权请求。
   */
  isActive(): boolean {
    return this.activeRequest !== null;
  }

  /**
   * 返回当前会话是否已放开全部工具授权，用于 status line 暴露安全边界变化。
   */
  isAllowAllForSession(): boolean {
    return this.allowAllForSession;
  }

  /**
   * 在普通输入态切换全部工具会话授权；返回切换后的状态供上层按需记录或渲染。
   * 两个方向都必须落盘：省略关闭方向的写入会让重启后的 TOOLS all 复活。
   */
  toggleAllowAllForSession(): boolean {
    this.allowAllForSession = !this.allowAllForSession;
    this.persistSessionApprovals();
    this.onUpdate();
    return this.allowAllForSession;
  }

  /**
   * 从当前会话的 sidecar 恢复授权；缺失或损坏一律按空授权处理，不向上抛出。
   * 由 /resume 成功加载会话后调用，使审批缓存跟随会话而不是进程。
   */
  restoreForSession(): void {
    this.resetSessionApprovals();

    const persistence = this.persistence;
    const sessionId = persistence?.getSessionId();

    if (persistence && sessionId) {
      try {
        const result = persistence.store.read(persistence.getCwd(), sessionId);

        if (result.kind === 'found') {
          this.applySessionApprovals(result.approvals.allowAll, result.approvals.tools, result.approvals.bashCommands);
        }
      } catch (error: unknown) {
        persistence.onPersistError?.(error, 'read');
      }
    }

    this.onUpdate();
  }

  /**
   * 清空内存授权；用于 /clear 之后的新会话边界。
   * 此处不写盘：调用点已解绑当前 session，新会话首次落盘后才会产生自己的 sidecar。
   */
  clearForNewSession(): void {
    this.resetSessionApprovals();
    this.onUpdate();
  }

  /**
   * 把当前内存授权写入已切换的新会话 sidecar；/fork 创建新会话后调用即可完成分支继承。
   */
  inheritToNewSession(): void {
    this.persistSessionApprovals();
  }

  /**
   * 尽力删除指定会话的授权 sidecar；失败静默，不影响已提交的 journal 删除结果。
   */
  discardSession(sessionId: string): void {
    const persistence = this.persistence;

    if (!persistence) {
      return;
    }

    try {
      persistence.store.remove(persistence.getCwd(), sessionId);
    } catch {
      // Sidecar 仅用于恢复，清理失败不改变调用方已经完成的历史会话删除。
    }
  }

  /**
   * 把会话授权 sidecar 搬到目标项目分区，供工作目录迁移后继续沿用已批准项。
   *
   * 调用方此时已经提交了 journal 迁移，因此这里任何失败都只降级成"目标分区没有 sidecar"：
   * 目标写入失败时保留源文件——先删源再写目标会让授权两边一起消失；旧分区已不再列出该会话，
   * 遗留的 sidecar 无法被正常路径读到，但至少留住了人工恢复的可能。
   */
  relocateSession(fromCwd: string, toCwd: string, sessionId: string): void {
    const persistence = this.persistence;

    if (!persistence) {
      return;
    }

    const result = persistence.store.read(fromCwd, sessionId);

    if (result.kind === 'found') {
      try {
        persistence.store.write(toCwd, {
          sessionId,
          allowAll: result.approvals.allowAll,
          tools: result.approvals.tools,
          bashCommands: result.approvals.bashCommands
        });
      } catch (error: unknown) {
        persistence.onPersistError?.(error, 'write');
        return;
      }
    }

    try {
      persistence.store.remove(fromCwd, sessionId);
    } catch (error: unknown) {
      persistence.onPersistError?.(error, 'write');
    }
  }

  /** 覆盖内存授权集合，只被恢复路径使用。 */
  private applySessionApprovals(allowAll: boolean, tools: string[], bashCommands: string[]): void {
    this.allowAllForSession = allowAll;
    this.allowedToolsForSession = new Set(tools);
    this.allowedBashCommandsForSession = new Set(bashCommands);
  }

  /** 清空三个内存字段，不触发写盘。 */
  private resetSessionApprovals(): void {
    this.allowAllForSession = false;
    this.allowedToolsForSession = new Set();
    this.allowedBashCommandsForSession = new Set();
  }

  /**
   * 把当前授权镜像到 sidecar；journal 尚未创建时跳过，写盘失败只提示并保留内存授权。
   */
  private persistSessionApprovals(): void {
    const persistence = this.persistence;
    const sessionId = persistence?.getSessionId();

    if (!persistence || !sessionId) {
      return;
    }

    try {
      persistence.store.write(persistence.getCwd(), {
        sessionId,
        allowAll: this.allowAllForSession,
        tools: [...this.allowedToolsForSession],
        bashCommands: [...this.allowedBashCommandsForSession]
      });
    } catch (error: unknown) {
      // 授权写盘失败只影响跨进程存活；本次会话仍按内存状态放行，不能因此中断工具执行。
      persistence.onPersistError?.(error, 'write');
    }
  }

  /**
   * 将当前授权请求投影成通用 choice surface；渲染层无需知道 tool approval 内部状态。
   */
  getView(): ChoiceCommandSurface | null {
    const request = this.activeRequest;

    return request ? this.projectSurface(request) : null;
  }

  /**
   * 把一次授权请求投影成表面快照。
   *
   * 只依赖传入的 request，因此可以在 `activeRequest` 已被清空后（决议、中断）继续清理阅读位置。
   */
  private projectSurface(request: ActiveToolApprovalRequest): ChoiceCommandSurface {
    const display = request.display;
    const origin = display?.origin;
    const source = origin ? formatApprovalAgentName(origin.agentName) : undefined;
    // 子运行优先使用请求携带的实际执行目录：worktree 内的执行目录与父会话目录可能不同。
    const cwd = origin ? origin.cwd : this.persistence?.getCwd();
    // 空字符串与缺省同义：没有可展示正文时不同时投影目录/语法，避免半套字段。
    const body = display?.preview ? {
      message: display.preview,
      messageTitle: display.previewTitle || 'command',
      messageStyle: 'code' as const,
      ...(cwd ? {messageMeta: cwd} : {}),
      ...(request.call.toolName === RUN_BASH_COMMAND_TOOL_NAME ? {messageSyntax: 'shell' as const} : {})
    } : {};

    return {
      kind: 'choice',
      variant: 'permission-surface',
      title: 'PERMISSION',
      ...(source ? {source} : {}),
      ...body,
      optionsTitle: 'action',
      options: request.options.map((option) => ({
        label: option.label,
        ...(option.id === 'feedback' ? {
          inlineInput: {
            cursor: request.feedbackComposer.cursor,
            placeholder: TOOL_APPROVAL_FEEDBACK_PLACEHOLDER,
            displayPlaceholder: SURFACE_FEEDBACK_PLACEHOLDER,
            text: getText(request.feedbackComposer)
          }
        } : {})
      })),
      focusedIndex: request.selectedIndex,
      keymap: 'confirm',
      ...(request.expanded ? {messageExpanded: true} : {})
    };
  }

  /**
   * 处理授权 modal 激活期间的输入事件；modal 会消费所有输入，避免污染主 composer。
   */
  handleEvent(event: InputEvent): boolean {
    const request = this.activeRequest;

    if (!request) {
      return false;
    }

    // `i` 是阅读模式开关；焦点在反馈输入时必须先让位给文本输入。
    if (isReaderToggleKey(event) && (request.expanded || !this.isFeedbackSelected())) {
      this.setExpanded(!request.expanded);
      return true;
    }

    if (request.expanded) {
      this.handleReaderEvent(event);
      return true;
    }

    if (event.type === INPUT_EVENTS.MOVE_UP) {
      this.moveSelection(-1);
      return true;
    }

    if (event.type === INPUT_EVENTS.MOVE_DOWN) {
      this.moveSelection(1);
      return true;
    }

    if (event.type === INPUT_EVENTS.SUBMIT) {
      this.resolveSelectedOption();
      return true;
    }

    if (event.type === INPUT_EVENTS.ESCAPE) {
      this.resolveActive({kind: 'deny'});
      return true;
    }

    if (this.isFeedbackSelected()) {
      this.handleFeedbackEditEvent(event);
      return true;
    }

    return true;
  }

  /** 按审批选项目标处理 hover 和激活；内联输入只获得焦点，不直接授权。 */
  handlePointer(target: PointerClickTarget, phase: 'hover' | 'activate'): boolean {
    if (target.kind !== 'command' || target.target.kind !== 'choice_option') return false;
    const {index, inlineInput} = target.target;
    const request = this.activeRequest;

    if (!request || !Number.isInteger(index) || index < 0) {
      return false;
    }

    const option = request.options[index];

    if (!option) {
      return false;
    }

    const focusChanged = request.selectedIndex !== index;
    if (focusChanged) {
      this.activeRequest = {...request, selectedIndex: index};
      this.onUpdate();
    }

    if (phase !== 'activate' || inlineInput || option.id === 'feedback') {
      return focusChanged;
    }

    this.resolveSelectedOption();
    return true;
  }

  private isFeedbackSelected(): boolean {
    const request = this.activeRequest;
    return request?.options[request.selectedIndex]?.id === 'feedback';
  }

  /**
   * 阅读模式只读：只接受返回与滚动，决议键一律消费但不产生决议。
   * 这样用户在核对完整命令时不可能误批。
   */
  private handleReaderEvent(event: InputEvent): void {
    if (event.type === INPUT_EVENTS.ESCAPE) {
      this.setExpanded(false);
      return;
    }

    if (event.type === INPUT_EVENTS.MOVE_UP || event.type === INPUT_EVENTS.MOVE_DOWN) {
      this.scrollReader(event.type === INPUT_EVENTS.MOVE_UP ? -1 : 1);
      return;
    }

    if (event.type === INPUT_EVENTS.PAGE_UP || event.type === INPUT_EVENTS.PAGE_DOWN) {
      this.scrollReaderByPage(event.type === INPUT_EVENTS.PAGE_UP ? -1 : 1);
    }
  }

  /** 切换阅读模式；打开时回到正文首行，关闭时清掉阅读位置。 */
  private setExpanded(expanded: boolean): void {
    const request = this.activeRequest;

    if (!request || request.expanded === expanded) {
      return;
    }

    if (!expanded) {
      this.resetReaderScroll(request);
    }

    const next = {...request, expanded};
    this.activeRequest = next;
    if (expanded) {
      this.viewPort?.scrollContentToEdge(this.projectSurface(next), 'start');
    }
    this.onUpdate();
  }

  /** 阅读模式下的当前 surface；未打开阅读时返回 null。 */
  private readerSurface(): ChoiceCommandSurface | null {
    const request = this.activeRequest;
    return request?.expanded === true ? this.projectSurface(request) : null;
  }

  /** 逐行滚动阅读正文；到边界时由 view port 自行停住，不触发重绘。 */
  private scrollReader(delta: number): void {
    const surface = this.readerSurface();

    if (surface && this.viewPort?.scrollContent(surface, delta)) this.onUpdate();
  }

  /** 按一屏滚动阅读正文；行数与滚动上界由 view port 与渲染层同源推导。 */
  private scrollReaderByPage(direction: 1 | -1): void {
    const surface = this.readerSurface();

    if (surface && this.viewPort?.scrollContentByPage(surface, direction)) this.onUpdate();
  }

  /**
   * 丢弃阅读位置；只按请求自身的投影清理，不依赖 `activeRequest` 是否还在，
   * 因此决议、中断与关闭阅读三条路径可以共用。
   */
  private resetReaderScroll(request: ActiveToolApprovalRequest | null): void {
    if (request?.expanded !== true) {
      return;
    }

    this.viewPort?.resetContentScroll(this.projectSurface(request));
  }

  /**
   * 阅读模式的滚轮入口：只接受 footer 正文栏（`secondary`），步长与键盘分页不同。
   * 没有打开阅读时返回 false，让指针层把滚轮交还会话视口。
   */
  handleWheel(target: PointerWheelTarget, direction: MouseWheelDirection): boolean {
    if (target.pane !== 'secondary' || this.activeRequest?.expanded !== true) {
      return false;
    }

    const step = direction === 'up' ? -READER_WHEEL_STEP : READER_WHEEL_STEP;
    this.scrollReader(step);
    return true;
  }

  /** 阅读模式下是否声明滚轮能力；只有它打开时才挂载 footer 滚轮区域。 */
  canHandleWheel(): boolean {
    return this.activeRequest?.expanded === true;
  }

  /**
   * 反馈输入项复用主 composer 的单行编辑语义；上下键仍保留给 choice 选择移动。
   */
  private handleFeedbackEditEvent(event: InputEvent): void {
    const request = this.activeRequest;

    if (!request) {
      return;
    }

    if (applyComposerEditEvent(request.feedbackComposer, event)) {
      this.onUpdate();
    }
  }

  private moveSelection(direction: number): void {
    const request = this.activeRequest;

    if (!request) {
      return;
    }

    const nextIndex = moveWrappedIndex(request.selectedIndex, direction, request.options.length);
    this.activeRequest = {...request, selectedIndex: nextIndex};
    this.onUpdate();
  }

  private resolveSelectedOption(): void {
    const request = this.activeRequest;

    if (!request) {
      return;
    }

    const option = request.options[request.selectedIndex];

    if (option.id === 'allow_once') {
      this.resolveActive({kind: 'allow_once'});
      return;
    }

    if (option.id === 'allow_tool_for_session') {
      this.allowedToolsForSession.add(request.call.toolName);
      this.persistSessionApprovals();
      this.resolveActive({kind: 'allow_tool_for_session', toolName: request.call.toolName});
      return;
    }

    if (option.id === 'allow_command_for_session') {
      const command = parseBashCommandCall(request.call);

      if (command) {
        this.allowedBashCommandsForSession.add(command);
        this.persistSessionApprovals();
        this.resolveActive({kind: 'allow_command_for_session', toolName: RUN_BASH_COMMAND_TOOL_NAME, command});
        return;
      }

      this.onUpdate();
      return;
    }

    if (option.id === 'allow_all_for_session') {
      this.allowAllForSession = true;
      this.persistSessionApprovals();
      this.resolveActive({kind: 'allow_all_for_session'});
      return;
    }

    if (option.id === 'feedback') {
      const message = getText(request.feedbackComposer).trim();

      if (message === '') {
        this.onUpdate();
        return;
      }

      this.resolveActive({kind: 'provide_feedback', message});
      return;
    }

    this.resolveActive({kind: 'deny'});
  }

  /**
   * 为当前工具调用生成授权选项；bash 只提供 command 级会话授权，避免放宽到整个 shell 工具。
   */
  private createOptions(call: ToolCall): ToolApprovalOption[] {
    const sessionOption = createSessionApprovalOption(call);
    return [
      TOOL_APPROVAL_OPTIONS[0],
      ...(sessionOption ? [sessionOption] : []),
      ...TOOL_APPROVAL_OPTIONS.slice(1)
    ];
  }

  private resolveActive(decision: ToolApprovalDecision): void {
    const request = this.activeRequest;

    if (!request) {
      return;
    }

    this.resetReaderScroll(request);
    // FIFO 提升下一个排队请求；没有排队时回到空闲态。
    this.activeRequest = this.pendingRequests.shift() || null;
    request.resolve(decision);
    this.onUpdate();
  }
}

/** 保留内置审批标题的大写文案，自定义名称按目录原名展示，并隔离损坏身份。 */
function formatApprovalAgentName(agentName: unknown): string {
  const safeName = formatSubagentRawName(agentName);
  return isBuiltinSubagentName(agentName) ? safeName.toUpperCase() : safeName;
}

function createSessionApprovalOption(call: ToolCall): ToolApprovalOption | null {
  if (call.toolName === RUN_BASH_COMMAND_TOOL_NAME) {
    return parseBashCommandCall(call) ? {id: 'allow_command_for_session', label: 'Allow this command for this session'} : null;
  }

  return {id: 'allow_tool_for_session', label: `Allow ${call.toolName} for this session`};
}

function parseBashCommandCall(call: ToolCall): string | null {
  if (call.toolName !== RUN_BASH_COMMAND_TOOL_NAME) {
    return null;
  }

  return parseBashCommand(call.argumentsText);
}

/** 阅读模式开关只接受单字符 `i`（含大写），带修饰或多字符的粘贴不触发。 */
function isReaderToggleKey(event: InputEvent): boolean {
  return event.type === INPUT_EVENTS.TEXT && (event.value === 'i' || event.value === 'I');
}

export {
  createSessionApprovalOption,
  parseBashCommandCall,
  ToolApprovalPrompt
};
