/**
 * inline 外壳：就地追加 scrollback 的单标签 TUI。
 *
 * 与 fullscreen 外壳的结构差异是本质性的：这里没有标签注册表、没有整帧绘制器、
 * 没有指针命中区域、没有会话视口与选区，因此也不注册任何 fullscreen 专属交互。
 *
 * 与 fullscreen 外壳重复的只有装配顺序——终端初始化、activity tick、配置与 MCP 广播、
 * 输入接线。这样两个后端可以各自演进，改一方的绘制或交互不需要看另一方的约束。
 */
import { createSessionApprovalsStore } from '../../persistence/session-approvals-store';
import { createTranscriptStore } from '../../persistence/transcript-store';
import { readTuiTheme } from '../../config/theme-config';
import { readPackageVersion } from '../../config/package-version';
import { UserConfigContext } from '../../config/user-config-context';
import { McpManager, sanitizeMcpError } from '../../mcp/manager';
import { createBackgroundTaskManager } from '../../tools/background-bash';
import { checkForUpdate } from '../../update/update-check';
import { runUpdateAndRestart } from '../../update/update-runner';
import { getDefaultUpdateStatePath, readUpdateState, writeUpdateState } from '../../update/update-state';
import { setupTerminal } from '../../terminal/tty';
import { InputEventController } from '../input-event-controller';
import { AutoUpdateController } from '../ui-controller/auto-update-controller';
import { PointerHandlerRegistry } from '../pointer/handler-registry';
import { PointerRouter } from '../pointer/pointer-router';
import { createSessionRuntime } from '../session-runtime';
import { createInlineUiComponents } from './ui';
import { createWindowTitleSync } from '../window-title';

import type { RunAgent } from '../../types/agent';
import type { AppController, UpdateAppDependencies } from '../../types/app';
import type { LifecycleHookDispatcher } from '../../types/hooks';
import type { Observation } from '../../observation/observation';
import type { UsageStore } from '../../types/usage';
import type { SessionRuntime } from '../session-runtime';

const ACTIVITY_REDRAW_INTERVAL_MS = 100;
// 自动弹出的提示要求最近没有输入，避免与"刚按下 Enter / 正在打字"的用户竞争。
const AUTO_UPDATE_INPUT_IDLE_MS = 1000;

/**
 * 创建 inline app 外壳。
 *
 * 模式由入口判定并分派，因此这里不再接收模式标识：终端不进入 alternate screen，
 * 绘制出口是就地追加的 renderer，且全程只有一个会话运行时。
 */
function createInlineApp(runAgent: RunAgent, mcpManager: McpManager, hooks: LifecycleHookDispatcher, observation: Observation, usageStore: UsageStore, userConfigContext: UserConfigContext, updateDependencies: UpdateAppDependencies = {}): AppController {
  if (!userConfigContext) {
    throw new Error('inline 外壳必须注入共享的 UserConfigContext');
  }
  const input = process.stdin;
  const output = process.stdout;
  const terminal = setupTerminal(input, output, { fullscreen: false });
  // 终端标题只跟随当前会话：inline 没有标签切换，标题变化来自会话标题本身。
  const windowTitle = createWindowTitleSync({ writeSequence: terminal.writeSequence });
  const transcriptStore = createTranscriptStore();
  const sessionApprovalsStore = createSessionApprovalsStore(transcriptStore);
  const theme = readTuiTheme();
  let lifecycle: 'created' | 'running' | 'stopped' = 'created';
  let shutdownPromise: Promise<void> | null = null;
  let initialRenderComplete = false;
  let activityTimer: NodeJS.Timeout | null = null;
  let unsubscribeConfig: (() => void) | null = null;
  let mcpBootstrapTask: Promise<void> | null = null;
  // 单标签：运行时只赋值一次，装配完成后即恒定。先声明槽位、后写入，是因为
  // backgroundTasks / autoUpdate / pointerRouter / inputController 的回调都要引用它。
  let runtime: SessionRuntime;

  // 后台任务仍是进程级单例：inline 只有一个会话，终态直接投递给它。
  const backgroundTasks = createBackgroundTaskManager({
    onRuntimeError: (message, sessionId) => {
      runtime.notifyBackgroundTaskRuntimeError(message, sessionId);
    },
    onSettled: (view) => {
      runtime.notifyBackgroundTaskSettled(view);
    }
  });

  // 更新提示由启动后的 activity tick 驱动；inline 只有一个会话参与空闲门控。
  const autoUpdate = new AutoUpdateController({
    applyUpdate: updateDependencies.applyUpdate || ((latestVersion) => runUpdateAndRestart({ latestVersion })),
    canPresent: canPresentAutoUpdate,
    checkUpdate: updateDependencies.checkUpdate || (() => checkForUpdate({
      configEnabled: userConfigContext.capture().getAppSettings().checkUpdatesOnStartup,
      currentVersion: readPackageVersion()
    })),
    exit: (code) => process.exit(code),
    persistIgnoredVersion,
    render: () => runtime.render(),
    shutdown: () => shutdown()
  });

  // inline 的 footer 也支持鼠标：命中区域只覆盖 footer 内的命令与建议，没有会话窗口。
  const pointerRegistry = new PointerHandlerRegistry();
  const pointerRouter = new PointerRouter({
    registry: pointerRegistry,
    requestRender: () => runtime.render(),
    terminal
  });

  const inputController = new InputEventController({
    exit,
    // inline 没有外壳级浮层：没有任何东西需要抢在会话输入之前消费 Esc。
    pointer: pointerRouter,
    ports: () => runtime.input
  });

  runtime = createSessionRuntime({
    autoUpdate,
    backgroundTasks,
    // 工作目录归本会话所有：`/cd` 只改这个值，不再调用 process.chdir。
    cwd: process.cwd(),
    exit,
    hooks,
    mcpManager,
    observation,
    pointerRegistry,
    pointerRouter,
    runAgent,
    sessionApprovalsStore,
    // inline 的绘制出口与专属交互全部由本外壳提供，运行时内部不含后端判别。
    ui: (ports) => createInlineUiComponents({ output }, ports),
    terminal,
    theme,
    transcriptStore,
    usageStore,
    userConfigContext
  });
  // 单会话的 owner 从装配起就一直挂着：inline 没有切标签，也没有需要摘除的时点。
  // 返回的注销函数仍要留到收尾，保证终端交还前注册表里不留悬空处理器。
  const releasePointerHandlers = runtime.attachPointerHandlers();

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
      output.off('resize', handleResize);
    }

    // terminal.cleanup 的 pause 只覆盖"启动前已暂停"的情况；这里显式停止 libuv 对 fd 0 的轮询。
    input.pause();
  }

  /** 异步幂等收尾：多个退出入口共享同一在途 Promise，失败也恢复终端。 */
  function shutdown(): Promise<void> {
    shutdownPromise = shutdownPromise || performShutdown();
    return shutdownPromise;
  }

  /** 先使会话回调失效，再有界停止后台任务，最后在 finally 恢复终端并释放观察边界。 */
  async function performShutdown(): Promise<void> {
    if (lifecycle === 'stopped') return;
    lifecycle = 'stopped';
    const session = runtime;
    observation.appExiting({ cwd: session.appContext.getCurrentCwd(), interactionMode: session.appContext.getInteractionMode() });
    releasePointerHandlers();
    session.beginShutdown();
    pointerRouter.dispose();
    if (activityTimer) clearInterval(activityTimer);
    activityTimer = null;
    detachTerminalListeners();
    unsubscribeConfig?.();
    unsubscribeConfig = null;
    userConfigContext.close();
    void mcpManager.close();
    // bootstrap 可能在 close 后才接入新 server；完成时再关闭一次，避免遗留连接。
    if (mcpBootstrapTask) void mcpBootstrapTask.then(() => mcpManager.close());

    try {
      await backgroundTasks.shutdown();
    } finally {
      // 终端清理只有一次：footer 占位与恢复都由外壳统一收尾。
      session.clearFooter();
      // 标题要在交还终端前清掉，让下一次 shell 提示符重新设置它。
      windowTitle.clear();
      terminal.cleanup();
      // inline 的 footer 写在宿主 scrollback 里，退出后需要补一个换行把光标移出末行。
      output.write('\n');
      observation.close();
    }
  }

  /** 停止 spinner、渲染最终 transcript，并在退出前恢复终端状态。 */
  function exit(): void {
    void shutdown().then(
      () => process.exit(0),
      () => process.exit(1)
    );
  }

  /** 推进自动更新的空闲提示，再由渲染协调器决定当前 owner 是否需要计时重绘。 */
  function tickActivity(): void {
    if (lifecycle === 'stopped') return;
    // 通知被别的消费者压住时冻结计时：用户回到普通输入态后继续显示剩余时长。
    runtime.tickNotices(ACTIVITY_REDRAW_INTERVAL_MS);
    runtime.drainNotices();
    autoUpdate.tick();
    runtime.renderTimedActivity();
    syncWindowTitle();
  }

  /**
   * 把当前会话标题同步给宿主终端。
   *
   * 标题落地会触发重绘，但不一定经过本函数，因此由 activity tick 兜底轮询；
   * 去重与防抖都在 windowTitle 内部完成，这里只管投递最新值。
   */
  function syncWindowTitle(): void {
    if (lifecycle === 'stopped') return;
    windowTitle.update(runtime.appContext.transcriptContext.getSessionTitle());
  }

  /** 空闲门控：接管 footer、消费输入或正在工作时都不适合呈现更新提示。 */
  function canPresentAutoUpdate(): boolean {
    if (!runtime.canPresentAutoUpdate()) {
      return false;
    }

    return Date.now() - inputController.getLastInputAt() >= AUTO_UPDATE_INPUT_IDLE_MS;
  }

  /** 记录忽略版本；写入失败降级为仅本次会话忽略，不打扰用户。 */
  function persistIgnoredVersion(version: string): void {
    try {
      const statePath = getDefaultUpdateStatePath();
      writeUpdateState({ ...readUpdateState(statePath), ignoredVersion: version }, statePath);
    } catch {
      // 状态文件不可写时只保留会话级忽略。
    }
  }

  /** 尺寸变化：单会话立即按新宽度与行数判定是否需要恢复。 */
  function handleResize(): void {
    if (lifecycle === 'stopped') return;
    runtime.handleResize();
  }

  /** 启动 app 并注册配置、输入和 resize 监听；仅初始状态允许启动。 */
  function start(): void {
    if (lifecycle !== 'created') {
      return;
    }

    lifecycle = 'running';
    const session = runtime;
    try {
      unsubscribeConfig = userConfigContext.subscribe((change) => {
        if (lifecycle === 'stopped') return;
        const result = session.applyConfigChange(change);

        if (!initialRenderComplete) {
          return;
        }

        if (result === 'recovery') {
          session.renderResizeRecovery();
        } else if (result === 'footer') {
          session.render();
        }
      });
      userConfigContext.startWatching(
        (error) => {
          if (lifecycle !== 'stopped') observation.configurationWatchFailed({ error });
        }
      );
    } catch (error: unknown) {
      observation.configurationWatchFailed({ error });
    }
    observation.appStarted({
      scope: { cwd: session.appContext.getCurrentCwd(), nodeVersion: session.appContext.getNodeVersion(), pid: process.pid },
      terminalSize: terminal.getSize()
    });
    session.renderInitial();
    initialRenderComplete = true;
    syncWindowTitle();
    activityTimer = setInterval(tickActivity, ACTIVITY_REDRAW_INTERVAL_MS);
    autoUpdate.start();

    session.setMcpBootstrapPending();
    mcpBootstrapTask = mcpManager.bootstrap().catch((error: unknown) => {
      if (lifecycle === 'stopped') return;
      session.showBootstrapFailure(`bootstrap: ${sanitizeMcpError(error)}`);
    }).then(() => {
      if (lifecycle === 'stopped') return;
      session.setMcpBootstrapReady();
      const diagnostics = mcpManager.getDiagnostics();

      if (diagnostics.length > 0) {
        session.showMcpDiagnostics(diagnostics.map((diagnostic) => `${diagnostic.serverName}: ${diagnostic.message}`));
      }

      session.render();
    }).finally(() => {
      mcpBootstrapTask = null;
    });

    if (typeof input.on === 'function') {
      input.on('data', inputController.handleChunk);
    }

    if (typeof output.on === 'function') {
      output.on('resize', handleResize);
    }
  }

  return {
    exit,
    handleChunk: inputController.handleChunk,
    handleEvent: inputController.handleEvent,
    render: () => runtime.render(),
    renderResizeRecovery: () => runtime.renderResizeRecovery(),
    start
  };
}

export {
  createInlineApp
};

