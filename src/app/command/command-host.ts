import {createAssistantCommandPort} from './assistant-command-port';
import {createBackgroundCommandPort} from './background-command-port';
import {writeClipboardText} from '../clipboard';
import {createConversationReferenceCommandPort} from './conversation-reference-command-port';
import {createAgentsCommandPort} from './agents-command-port';
import {createHistoryCommandPorts} from './history-command-ports';
import {createHooksCommandPort} from './hooks-command-port';
import {createMcpCommandPort} from './mcp-command-port';
import {createMemoryCommandPort} from './memory-command-port';
import {createModelCommandPorts} from './model-command-ports';
import {createPromptsCommandPort} from './prompts-command-port';
import {createSettingsCommandPorts} from './settings-command-ports';
import {createSkillsCommandPort} from './skills-command-port';
import {createStatusCommandPorts, createStatusSnapshot} from './status-command-ports';
import {createConfigCommandPorts} from './config-command-port';
import {createCopyableRecords, createTranscriptCommandPort} from './transcript-command-ports';
import {createWorkspaceCommandPort} from './workspace-command-port';
import type {CommandHostApp} from '../../types/command';
import type {TerminalController} from '../../types/app';
import type {TransientNotice} from '../../types/notice';
import type {UserConfigContext} from '../../config/user-config-context';
import type {LifecycleHookDispatcher} from '../../types/hooks';
import type {TranscriptRecord} from '../../types/transcript';
import type {UsageStore} from '../../types/usage';
import type {McpManager} from '../../mcp/manager';
import type {Observation} from '../../observation/observation';
import type {AppContext} from '../state/app-context';
import type {InputEvent} from '../../types/input';
import type {CommandViewPort} from '../../types/command';

type CommandHostOptions = {
  appContext: AppContext;
  claimSession?: (sessionId: string) => boolean; // 该 session 已由某个标签持有时返回 true：恢复入口只切焦点，不重复加载。
  isSessionHeldByOther?: (sessionId: string) => boolean; // 该 session 仍被某个标签持有：删除入口据此拒绝。
  renderRecords: (records: TranscriptRecord[]) => void;
  notifyNotice: (notice: TransientNotice) => void; // 瞬时通知出口；命令 handler 的即时反馈不进 transcript。
  exit: () => void;
  hooks: LifecycleHookDispatcher;
  mcpManager: McpManager;
  observation: Observation; // 将进程级诊断出口传给手动压缩端口。
  render: () => void;
  renderResizeRecovery: () => void;
  usageStore: UsageStore;
  terminal: TerminalController; // 终端输出通道；OSC 52 序列经它写出，非 TTY 时自然降级。
  userConfigContext: UserConfigContext;
  view: CommandViewPort; // 视图端口；与渲染读取的是同一份视图态。
  submitUserMessage: CommandHostApp['assistant']['submitUserMessage']; // 由组合根绑定到真实提交控制器。
  btw: {
    open(initialQuestion?: string): void; // 打开 BTW 临时会话。
    handleEvent(event: InputEvent): Promise<void> | void; // 转发 BTW composer 输入。
    close(): void; // 丢弃 BTW 并退出临时视图。
  };
};

/**
 * 在 app 组合根装配 command handler 可用的受控领域端口。
 */
function createCommandHost(options: CommandHostOptions): CommandHostApp {
  const {appContext, notifyNotice, renderRecords, btw, exit, hooks, mcpManager, render, renderResizeRecovery, usageStore} = options;
  const userConfigContext = options.userConfigContext;
  if (appContext.captureUserConfigSnapshot() !== userConfigContext.capture()) {
    throw new Error('CommandHost 与 AppContext 必须共享同一个 UserConfigContext');
  }
  const cwd = () => appContext.getCurrentCwd();
  const modelPorts = createModelCommandPorts({appContext, render});
  const configPorts = createConfigCommandPorts({appContext, mcpManager, userConfigContext});
  const settingsPorts = createSettingsCommandPorts({appContext, render, renderResizeRecovery});
  const statusPorts = createStatusCommandPorts({
    appContext,
    usageStore,
    userConfigContext
  });
  const historyPorts = createHistoryCommandPorts(appContext);

  return {
    btw,
    notice: {notify: notifyNotice},
    transcript: createTranscriptCommandPort({
      appContext,
      claimSession: options.claimSession,
      isSessionHeldByOther: options.isSessionHeldByOther,
      renderRecords,
      renderResizeRecovery
    }),
    workspace: createWorkspaceCommandPort({appContext, repaint: renderResizeRecovery}),
    background: createBackgroundCommandPort(appContext),
    reference: createConversationReferenceCommandPort({appContext, render, usageStore, userConfigContext}),
    clipboard: {
      // 写入口由终端层持有：命令不可用时改发 OSC 52，非 TTY 时终端层直接拒绝。
      writeText: (text) => writeClipboardText(text, {
        writeSequence: options.terminal.writeSequence
      })
    },
    model: modelPorts.model,
    config: configPorts,
    skills: createSkillsCommandPort({cwd, clearContextUsage: () => appContext.clearContextUsage()}),
    prompts: createPromptsCommandPort(),
    mcp: createMcpCommandPort({appContext, mcpManager, render, userConfigContext}),
    memory: createMemoryCommandPort(cwd),
    agents: createAgentsCommandPort({
      captureUserConfigSnapshot: () => userConfigContext.capture(),
      cwd
    }),
    hooks: createHooksCommandPort({
      cwd,
      getInteractionMode: () => appContext.getInteractionMode(),
      hooks,
      userConfigContext
    }),
    mode: settingsPorts.mode,
    theme: settingsPorts.theme,
    context: statusPorts.context,
    status: statusPorts.status,
    usage: statusPorts.usage,
    diff: historyPorts.diff,
    undo: historyPorts.undo,
    assistant: createAssistantCommandPort({
      appContext,
      mcpManager,
      observation: options.observation,
      renderRecords,
      render,
      submitUserMessage: options.submitUserMessage,
      usageStore,
      userConfigContext
    }),
    ui: {exit, render, renderResizeRecovery}
    ,
    view: options.view
  };
}

export {
  createCommandHost,
  createCopyableRecords,
  createStatusSnapshot
};

export type {
  CommandHostOptions
};
