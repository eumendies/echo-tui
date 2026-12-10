/**
 * fullscreen 外壳：alternate screen + 多标签会话运行时。
 *
 * 外壳独占进程级资源——终端、stdin/stdout、共享 store、后台任务管理器、MCP、hooks、
 * observation、配置监听、activity timer、唯一整帧绘制器、指针路由与标签注册表。
 * 每个标签的会话内对象由 `createSessionRuntime` 装配，本文件只负责"哪个标签可见"；
 * 输入、指针与绘制始终只指向活动标签；非活动标签的业务状态仍独立推进，瞬时反馈由外壳转发。
 *
 * 与 inline 外壳的重复仅限于装配顺序：终端初始化、activity tick、配置与 MCP 广播、
 * 输入接线。会话领域逻辑留在共享的会话运行时里，不在此复制。
 */
import { createSessionApprovalsStore } from '../../persistence/session-approvals-store';
import { createTabLayoutStore } from '../../persistence/tab-layout-store';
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
import { createFullscreenFramePainter } from '../../render-fullscreen/frame-painter';
import { InputEventController } from '../input-event-controller';
import { AutoUpdateController } from '../ui-controller/auto-update-controller';
import { PointerHandlerRegistry } from '../pointer/handler-registry';
import { PointerRouter } from '../pointer/pointer-router';
import { createSessionRuntime } from '../session-runtime';
import { createWindowTitleSync } from '../window-title';
import { createTabBarController } from './tabs/tab-bar-controller';
import { createTabPreviewSource } from './tabs/tab-preview';
import { TabRegistry } from './tabs/tab-registry';
import { createRestorePlan, createTabRestoreRegistry, describeRestoreFailure } from './tabs/tab-restore';
import { createFullscreenUiComponents } from './ui';

import type { RunAgent } from '../../types/agent';
import type { AppController, UpdateAppDependencies } from '../../types/app';
import type { LifecycleHookDispatcher } from '../../types/hooks';
import type { Observation } from '../../observation/observation';
import type { UsageStore } from '../../types/usage';
import type { TabLayoutEntry } from '../../types/tab-layout';
import type { TabBarItem, TabFrameRender } from '../../types/tabs';
import type { SessionRuntime } from '../session-runtime';
import type { PendingTabRestore } from './tabs/tab-restore';

const ACTIVITY_REDRAW_INTERVAL_MS = 100;
// 自动弹出的提示要求最近没有输入，避免与"刚按下 Enter / 正在打字"的用户竞争。
const AUTO_UPDATE_INPUT_IDLE_MS = 1000;

/** 一个标签：运行时 + 它在进程级注册表里的注销函数。 */
type TabEntry = {
  id: string; // 标签身份，与注册表记录一一对应。
  releasePointerHandlers: (() => void) | null; // 已挂载的指针 owner；切走或关闭时调用。
  runtime: SessionRuntime; // 该标签独占的会话运行时。
};

/**
 * 创建 fullscreen app 外壳。
 *
 * 模式由入口判定并分派，因此这里不再接收模式标识：终端一定进入 alternate screen，
 * 绘制出口一定是整帧绘制器，标签机制无条件装配。
 */
function createFullscreenApp(runAgent: RunAgent, mcpManager: McpManager, hooks: LifecycleHookDispatcher, observation: Observation, usageStore: UsageStore, userConfigContext: UserConfigContext, updateDependencies: UpdateAppDependencies = {}): AppController {
  if (!userConfigContext) {
    throw new Error('fullscreen 外壳必须注入共享的 UserConfigContext');
  }
  // app 层负责把 terminal、input、render 和 agent 串起来，不直接拼 ANSI 细节。
  const input = process.stdin;
  const output = process.stdout;
  const terminal = setupTerminal(input, output, { fullscreen: true });
  // 终端标题跟随活动标签的会话标题；切换与标题落地都投递到这里。
  const windowTitle = createWindowTitleSync({ writeSequence: terminal.writeSequence });
  const transcriptStore = createTranscriptStore();
  const sessionApprovalsStore = createSessionApprovalsStore(transcriptStore);
  const tabLayoutStore = createTabLayoutStore(transcriptStore);
  // 待加载会话只登记身份与快照，不影响标签自身：TabEntry 仍只表达「身份 + 运行时」。
  const tabRestore = createTabRestoreRegistry();
  const theme = readTuiTheme();
  let lifecycle: 'created' | 'running' | 'stopped' = 'created';
  let shutdownPromise: Promise<void> | null = null;
  let initialRenderComplete = false;
  let activityTimer: NodeJS.Timeout | null = null;
  let unsubscribeConfig: (() => void) | null = null;
  let mcpBootstrapTask: Promise<void> | null = null;
  // 装配期恢复失败时首帧还没画：文案先记下，由 start() 在首帧之后补发一次。
  let startupRestoreFailure: string | null = null;
  // 装配期是否真的恢复出历史：首帧形态由这份事实决定，不靠渲染层再从记录数推断。
  let startupRestoredHistory = false;
  // bootstrap 是进程级事实，但每个标签各存一份状态：新标签必须补齐，否则它永远停在 `idle`。
  // 阶段只表达「是否已结束」，成败由 `bootstrapFailure` 单独表达——失败是独立的终态，
  // 不能退回 `initializing`，否则新标签会卡在初始化中，提交与模式切换全被拦住。
  let bootstrapPhase: 'idle' | 'initializing' | 'ready' | 'failed' = 'idle';
  let bootstrapFailure: string | null = null;
  let bootstrapDiagnostics: string[] = [];
  // 唯一绘制出口，因为output只有一个所以绑定output的painter也是所有标签页共享一个
  const painter = createFullscreenFramePainter(output);
  const tabRegistry = new TabRegistry();
  const tabEntries = new Map<string, TabEntry>();
  // 已在等待确认的标签：只在「没在等 → 在等」时提醒一次，重复 tick 不重复通知。
  const waitingTabs = new Set<string>();

  // 后台任务是进程级单例：终态投递给持有该 session 的标签；session 已不在任何标签中时不投递。
  const backgroundTasks = createBackgroundTaskManager({
    onRuntimeError: (message, sessionId) => {
      const entry = findTabBySession(sessionId);

      if (!entry) {
        return;
      }

      entry.runtime.notifyBackgroundTaskRuntimeError(message, sessionId);
      notifyInactiveTab(entry.id, 'warning', (title) => `后台任务出错 · 「${title}」`);
    },
    onSettled: (view) => {
      const entry = findTabBySession(view.reference.sessionId);

      if (!entry) {
        return;
      }

      // 后台终态已有专门的跨标签提示，不能再经来源标签的通用通知出口发第二条。
      // 只有来源本身活动时才显示包含命令和状态的标签内通知。
      if (entry.id === tabRegistry.activeId()) entry.runtime.notifyBackgroundTaskSettled(view);
      notifyInactiveTab(entry.id, 'info', (title) => `后台任务已完成 · 「${title}」`);
    }
  });

  // 更新提示由启动后的 activity tick 驱动；检查结果与呈现时机属于进程级，
  // 空闲门控要求所有标签都空闲，避免更新重启杀掉后台工作。
  const autoUpdate = new AutoUpdateController({
    applyUpdate: updateDependencies.applyUpdate || ((latestVersion) => runUpdateAndRestart({ latestVersion })),
    canPresent: canPresentAutoUpdate,
    checkUpdate: updateDependencies.checkUpdate || (() => checkForUpdate({
      configEnabled: userConfigContext.capture().getAppSettings().checkUpdatesOnStartup,
      currentVersion: readPackageVersion()
    })),
    exit: (code) => process.exit(code),
    persistIgnoredVersion,
    render: () => activeRuntime().render(),
    shutdown: () => shutdown()
  });

  // 指针注册表与路由属于进程级：只有一份鼠标协议状态与区域校准，标签只往里挂自己的 owner。
  const pointerRegistry = new PointerHandlerRegistry();
  const pointerRouter = new PointerRouter({
    registry: pointerRegistry,
    // hover 高亮需要一帧反馈；其余语义由 handler 自行触发重绘。
    requestRender: () => activeRuntime().render(),
    terminal
  });

  const tabBarController = createTabBarController({
    getActiveTabId: () => tabRegistry.activeId(),
    getCloseRisk: (id) => closeRisk(id),
    // 标签动作读实时投影：键盘入口不依赖上一帧，标签栏与动作两侧不会各说一套顺序。
    getItems: () => projectTabItems(),
    getHoveredRegionId: () => pointerRouter.hoveredRegionKey(),
    onActivate: (id) => activateTab(id),
    onClose: (id) => closeTab(id),
    onCreate: () => activateTab(openTab()),
    onFrame: () => activeRuntime().render()
  });
  // 标签栏不受可选鼠标开关或会话审批限制，切换标签也不卸载它。
  pointerRegistry.register(tabBarController);

  const inputController = new InputEventController({
    exit,
    // 标签快捷键与标签浮层属于外壳：在会话输入链之前消费，浮层的 Esc 不会落到活动标签的中断路径。
    overlay: (event) => tabBarController.handleEvent(event),
    pointer: pointerRouter,
    ports: () => activeRuntime().input
  });

  /**
   * 标签悬停预览的快照来源。
   *
   * 只在 hover 身份、活动标签、列宽或主题变化时重新投影：同一段悬停期间目标标签继续
   * 产生记录也不会改动预览行。主题按运行时现值读取——外壳启动期的那份快照不会跟着
   * 配置中心切换。
   */
  const tabPreview = createTabPreviewSource({
    getActiveTabId: () => tabRegistry.activeId(),
    getColumns: () => terminal.getSize().columns,
    getHoveredRegionId: () => pointerRouter.hoveredRegionKey(),
    getRecords: (id) => tabEntries.get(id)?.runtime.appContext.transcriptContext.getResidentRecords() ?? null,
    getRows: () => terminal.getSize().rows,
    getShowReasoningSummary: () => userConfigContext.capture().getAppSettings().showReasoningSummary,
    getTheme: () => activeRuntime().appContext.renderContext.theme,
  });

  // 装配期只建标签、只挂指针 owner 与焦点，首帧留给 start() 的 renderInitial。
  restoreTabs();

  /**
   * 按落盘布局创建标签，最后只激活其中的活动标签。
   *
   * 装配期不写盘也不绘制；布局缺失、整份作废或没有任何可恢复条目时退回单标签，
   * 与全新启动完全一致，不向用户报告错误。
   */
  function restoreTabs(): void {
    const plan = createRestorePlan(tabLayoutStore.read(process.cwd()), {
      cwd: process.cwd(),
      isSessionAvailable: (cwd, sessionId) => tabLayoutStore.sessionExists(cwd, sessionId)
    });

    if (plan === null) {
      activateTab(openTab());
      return;
    }

    const ids = plan.entries.map((entry) => openTab(
      entry.cwd,
      entry.sessionId === null ? null : { sessionId: entry.sessionId, cwd: entry.cwd, title: entry.title }
    ));

    activateTab(ids[plan.activeIndex]);
  }

  /**
   * 当前活动标签的运行时。
   *
   * 应用始终至少持有一个标签（关闭最后一个会立即新建），因此这是恒可用的入口；
   * 输入、指针回调与绘制都经它转发，标签切换只改这里的指向。
   */
  function activeRuntime(): SessionRuntime {
    const activeId = tabRegistry.activeId();
    const entry = activeId ? tabEntries.get(activeId) : null;

    if (!entry) {
      throw new Error('没有活动标签运行时');
    }

    return entry.runtime;
  }

  /**
   * 把活动标签的会话标题同步给宿主终端。
   *
   * 装配期标签可能尚未建立，因此只在运行态读取；去重与防抖由 windowTitle 内部负责。
   */
  function syncWindowTitle(): void {
    if (lifecycle === 'stopped') return;
    const activeId = tabRegistry.activeId();
    const entry = activeId ? tabEntries.get(activeId) : null;

    if (entry) {
      windowTitle.update(entry.runtime.appContext.transcriptContext.getSessionTitle());
    }
  }

  /** 新标签继承活动标签的工作目录：没有活动标签时（首次启动）以进程启动目录为准。 */
  function inheritedCwd(): string {
    const activeId = tabRegistry.activeId();
    const entry = activeId ? tabEntries.get(activeId) : null;
    return entry ? entry.runtime.appContext.getCurrentCwd() : process.cwd();
  }

  /** 创建标签运行时并登记；调用方决定是否激活，恢复入口另外交来待载入会话。 */
  function openTab(cwd: string = inheritedCwd(), pendingRestore: PendingTabRestore | null = null): string {
    const id = tabRegistry.add();
    const runtime = createSessionRuntime({
      autoUpdate,
      backgroundTasks,
      // 去重入口按运行时现值判定归属：命中的会话只切换焦点，不加载第二份。
      claimSession,
      // 删除与恢复对称：任何标签还持有该会话时都不允许删除它的 journal。
      isSessionHeldByOther: (sessionId) => findTabBySession(sessionId) !== null,
      // 工作目录从此归本标签所有：`/cd` 只改这个值，不再调用 process.chdir。
      cwd,
      exit,
      hooks,
      mcpManager,
      observation,
      // 收尾事实交给外壳：非活动标签据此标记未读并发一条带标签标题的通知。
      onTurnSettled: (outcome) => settleTabActivity(id, outcome),
      pointerRegistry,
      pointerRouter,
      runAgent,
      sessionApprovalsStore,
      // 本标签的绘制出口与专属交互全部由本外壳提供，运行时内部不含后端判别。
      ui: (ports) => {
        const ui = createFullscreenUiComponents({
          output,
          painter,
          // 装配期一律不画：恢复会话会触发授权 sidecar 等副作用回调重绘，
          // 那些帧必须让位给 start() 的启动首帧，否则首帧之前就写了一次终端。
          shouldPaint: () => lifecycle === 'running' && tabRegistry.activeId() === id,
          // 标签快照属于本外壳：视图与它的协调器每帧现取，会话状态里不留副本。
          // 带上本标签身份：预览只由活动标签的那一帧计算，后台帧的排版没人会画出来。
          tabFrame: () => createTabFrame(id)
        }, ports);
        const localSink = ui.notices.sink;

        return {
          ...ui,
          notices: {
            ...ui.notices,
            sink: {
              show(notice) {
                if (lifecycle === 'stopped' || ports.isStopped() || !tabEntries.has(id)) return;
                if (tabRegistry.activeId() === id) {
                  localSink.show(notice);
                  return;
                }

                // 新的后台瞬时反馈只进入活动标签；切走前已有的来源通知仍留在原标签冻结。
                const activeId = tabRegistry.activeId();
                const active = activeId ? tabEntries.get(activeId) : null;
                if (!active) return;
                tabRegistry.markUnread(id);
                active.runtime.notifyNotice({...notice, text: `「${tabTitle(id)}」· ${notice.text}`});
              }
            }
          }
        };
      },
      terminal,
      theme,
      transcriptStore,
      usageStore,
      userConfigContext
    });

    applyBootstrapFacts(runtime);
    if (pendingRestore !== null) tabRestore.register(id, pendingRestore);

    tabEntries.set(id, { id, releasePointerHandlers: null, runtime });
    return id;
  }

  /** 把当前 bootstrap 事实补给一个标签；没有它，新标签的 MCP 状态永远是 `idle`。 */
  function applyBootstrapFacts(runtime: SessionRuntime): void {
    if (bootstrapPhase === 'initializing') runtime.setMcpBootstrapPending();
    // 已结束的两种终态都要补 ready：失败时仍要允许提交与模式切换，
    // 否则新标签会一直停在初始化中，连 `/mcp` 这样的补救命令都提交不出去。
    else if (bootstrapPhase !== 'idle') runtime.setMcpBootstrapReady();

    if (bootstrapFailure !== null) runtime.showBootstrapFailure(bootstrapFailure);
    if (bootstrapDiagnostics.length > 0) runtime.showMcpDiagnostics([...bootstrapDiagnostics]);
  }

  /** 切换活动标签：摘掉旧 owner、换焦点、重挂 owner，再用目标视图重画一帧。 */
  function activateTab(id: string): void {
    const entry = tabEntries.get(id);

    if (!entry) {
      return;
    }

    if (tabRegistry.activeId() === id) {
      tabRegistry.activate(id);
      entry.runtime.render();
      return;
    }

    const previousId = tabRegistry.activeId();
    const previous = previousId ? tabEntries.get(previousId) : null;

    if (previous) {
      detachPointers(previous);
    }

    tabRegistry.activate(id);
    entry.releasePointerHandlers = entry.runtime.attachPointerHandlers();

    // 待加载标签在激活这一刻才重放 journal；装配期同样执行，首帧才有历史可画。
    const restored = ensureTabRestored(entry);

    // 装配期只接线不绘制：首帧形态由 start() 按「是否恢复出历史」分派。
    if (lifecycle === 'created') {
      if (restored) startupRestoredHistory = true;
      return;
    }

    persistTabLayout();

    // 刚载入的标签还没有任何已绘制的行缓冲：增量重绘只会画出一帧空白。
    if (restored) {
      entry.runtime.renderFullSnapshot();
      return;
    }

    // 后台期间终端宽度可能已经变化：激活后的第一帧必须按新宽度重建。
    entry.runtime.handleResize();
    entry.runtime.render();
  }

  /**
   * 载入标签的待恢复会话；返回是否真的载入了会话。
   *
   * 载入失败时该标签降级为空白标签并给一条一次性提示：装配期首帧还没画，文案先记下，
   * 由 `start()` 在首帧之后补发，避免提示落在上一帧的终端状态里。
   */
  function ensureTabRestored(entry: TabEntry): boolean {
    const pending = tabRestore.take(entry.id);

    if (pending === null) return false;

    if (entry.runtime.restoreSession(pending.sessionId)) return true;

    // 待加载内容已经作废：空白标签继续存在，提示按时机投递给本标签或留给首帧之后。
    const text = describeRestoreFailure(pending, entry.runtime.appContext.transcriptContext.getSessionTitle());

    if (lifecycle === 'created') startupRestoreFailure = text;
    else entry.runtime.notifyNotice({ level: 'warning', text });

    return false;
  }

  /** 关闭标签：先做会话侧收尾，再移除记录并处理焦点，最后一个标签换成空标签。 */
  function closeTab(id: string): void {
    const entry = tabEntries.get(id);

    if (!entry) {
      return;
    }

    const wasActive = tabRegistry.activeId() === id;
    // 关闭最后一个标签时要新建一个空标签：目录应留在用户刚才所在的位置。
    const cwd = entry.runtime.appContext.getCurrentCwd();
    detachPointers(entry);
    // 收尾顺序：中断本轮 turn/shell、清挂起提示，再停掉该会话的后台任务。
    entry.runtime.beginShutdown();
    entry.runtime.stopBackgroundTasks();
    tabEntries.delete(id);
    tabRestore.forget(id);
    waitingTabs.delete(id);
    const removedIndex = tabRegistry.remove(id) ?? 0;

    if (tabEntries.size === 0) {
      // 关闭最后一个标签不退出应用：新建空标签承载焦点，已落盘记录保留。
      activateTab(openTab(cwd));
      return;
    }

    if (wasActive) {
      // 焦点落到「原下标与剩余数减一」中的较小者；移除活动标签时注册表已清空活动身份。
      const remaining = [...tabEntries.keys()];
      activateTab(remaining[Math.min(removedIndex, remaining.length - 1)]);
      return;
    }

    persistTabLayout();
    activeRuntime().render();
  }

  /** 先取消活动标签的在途拖选，再卸载其指针 owner；重复调用安全。 */
  function detachPointers(entry: TabEntry): void {
    // 只取消正在解绑的活动标签：后台标签没有挂载 owner，关闭它不能打断当前拖选。
    if (entry.releasePointerHandlers) pointerRouter.cancelDrag();
    entry.releasePointerHandlers?.();
    entry.releasePointerHandlers = null;
  }

  /**
   * 标签投影：身份与顺序来自外壳的标签集合，标题与运行状态每次从各自运行时现读。
   *
   * 帧绘制与标签键盘动作共用这一次投影，因此键盘读到的顺序与身份永远是最新的；
   * 注册表只提供身份与未读标记，不存在需要与运行时保持同步的第二份状态。
   */
  function projectTabItems(): TabBarItem[] {
    const entries = [...tabEntries.values()];
    // 每帧对每个标签只读一次状态：标题占位与「是否空白」来自同一份投影。
    const emptyFlags = entries.map(isEmptyTab);
    const emptyTotal = emptyFlags.filter(Boolean).length;

    return entries.map((entry, index) => {
      const context = entry.runtime.appContext;
      const pending = tabRestore.get(entry.id);

      return {
        id: entry.id,
        // 待加载标签用布局里的标题快照：没重放 journal 就没有会话标题，但标签栏不能因此说谎。
        title: pending !== null
          ? pending.title || context.transcriptContext.getSessionTitle()
          : emptyFlags[index]
            ? (emptyTotal > 1 ? `新会话 ${index + 1}` : '新会话')
            : context.transcriptContext.getSessionTitle(),
        active: entry.id === tabRegistry.activeId(),
        running: context.turnContext.responding,
        unread: tabRegistry.get(entry.id)?.unread ?? false,
        waiting: entry.runtime.isWaitingForUser()
      };
    });
  }

  /** 空白标签：没有待载入会话，也没有任何记录；「新会话」占位只属于这一类。 */
  function isEmptyTab(entry: TabEntry): boolean {
    return tabRestore.get(entry.id) === null && entry.runtime.appContext.transcriptContext.getRecordCount() === 0;
  }

  /**
   * 把当前标签集合落盘成布局。
   *
   * 结构变化（新建、关闭、切换）与退出收尾时各写一次：前者让异常终止最多丢最后一次调整，
   * 后者收齐只有运行期才知道的事实——`/cd` 之后的目录、首次提交才产生的会话身份与已生成的标题。
   * 装配期与恢复过程不写：那时标签集合还没定型，写出去只会得到半份布局。
   */
  function persistTabLayout(): void {
    if (lifecycle === 'created') {
      return;
    }

    const activeId = tabRegistry.activeId();
    const entries: TabLayoutEntry[] = [];
    let activeIndex = 0;

    for (const entry of tabEntries.values()) {
      if (entry.id === activeId) {
        activeIndex = entries.length;
      }

      const context = entry.runtime.appContext;

      entries.push(tabRestore.captureEntry(entry.id, {
        cwd: context.getCurrentCwd(),
        sessionId: context.transcriptContext.getCurrentSessionId(),
        title: context.transcriptContext.getSessionTitle()
      }));
    }

    tabLayoutStore.write({ cwd: process.cwd(), activeIndex, entries });
  }

  /** 本帧的标签栏、标签浮层与悬停预览投影；条带内容与浮层候选来自同一份标签投影。 */
  function createTabFrame(sourceTabId: string): TabFrameRender {
    const items = projectTabItems();
    const hoveredRegionId = pointerRouter.hoveredRegionKey();
    const overlayState = tabBarController.getView();
    // 只有活动标签的帧会被写出；后台帧顺手跳过预览排版。
    const preview = sourceTabId === tabRegistry.activeId() ? tabPreview() : undefined;

    return {
      tabBar: {
        items,
        shimmerStep: tabBarController.shimmerStep(),
        // 列表打开时入口保持强调态；这里只读快照，不额外持有开关状态。
        listOpen: overlayState?.kind === 'tab-list',
        ...(hoveredRegionId ? { hoveredRegionId } : {})
      },
      tabOverlay: overlayState,
      ...(preview ? { preview } : {})
    };
  }

  /** 关闭前的事实检查：风险条目由会话运行时给出，外壳只负责转交，不参与排版。 */
  function closeRisk(id: string): { reasons: string[] } | null {
    const entry = tabEntries.get(id);

    if (!entry) {
      return null;
    }

    const reasons = entry.runtime.closeRisks();

    return reasons.length > 0 ? { reasons } : null;
  }

  /** 已打开的 session 不再加载第二份：只把焦点切到持有它的标签，归属按运行时现值判定。 */
  function claimSession(sessionId: string): boolean {
    const holder = findTabBySession(sessionId);

    if (holder === null) {
      return false;
    }

    if (holder.id !== tabRegistry.activeId()) {
      activateTab(holder.id);
    }

    return true;
  }

  /** 按会话身份找持有它的标签；后台任务终态与跨标签提示都靠它定位归属。 */
  function findTabBySession(sessionId: string): TabEntry | null {
    for (const entry of tabEntries.values()) {
      // 待加载标签同样持有该会话：恢复入口据此只切焦点，删除入口据此拒绝删除。
      if (tabRestore.get(entry.id)?.sessionId === sessionId) {
        return entry;
      }

      if (entry.runtime.appContext.transcriptContext.getCurrentSessionId() === sessionId) {
        return entry;
      }
    }

    return null;
  }

  /** 标签标题：优先用同一份标签投影里的标题，其次回退到会话标题。 */
  function tabTitle(id: string): string {
    return projectTabItems().find((item) => item.id === id)?.title
      ?? tabEntries.get(id)?.runtime.appContext.transcriptContext.getSessionTitle()
      ?? '标签';
  }

  /**
   * 非活动标签的跨标签反馈：标记未读，并在当前标签发一条带标签标题的瞬时通知。
   *
   * 通知直接走活动标签的浮层，不经过来源标签的通用跨标签转发，避免同一事件重复显示。
   * 未读标记留到用户进入该标签才清除，因此"看到过"和"被提醒过"是两件事。
   */
  function notifyInactiveTab(id: string, level: 'info' | 'warning', describe: (title: string) => string): void {
    if (lifecycle === 'stopped' || id === tabRegistry.activeId() || !tabEntries.has(id)) {
      return;
    }

    tabRegistry.markUnread(id);
    activeRuntime().notifyNotice({level, text: describe(tabTitle(id))});
  }

  /**
   * 一轮标签内工作的收尾：完成、失败与中断各给一条不同的跨标签提示。
   *
   * 状态在前、标签标题在后：卡片按行预算截断正文尾部，标题很长时只有前置的状态能保住。
   */
  function settleTabActivity(id: string, outcome: 'completed' | 'failed' | 'interrupted'): void {
    const level = outcome === 'failed' ? 'warning' : 'info';
    const describe = (title: string): string => outcome === 'failed'
      ? `执行失败 · 「${title}」`
      : outcome === 'interrupted' ? `已中断 · 「${title}」` : `已完成 · 「${title}」`;
    notifyInactiveTab(id, level, describe);
  }

  /**
   * 同步等待确认标记：非活动标签第一次进入等待时提醒一次。
   *
   * 用状态跃迁而不是轮询语义：`isWaitingForUser` 为真期间重复 tick 不会重复发通知，
   * 用户处理完再进入等待才会再次提醒。
   */
  function syncWaitingTabs(): void {
    for (const [id, entry] of tabEntries) {
      if (!entry.runtime.isWaitingForUser()) {
        waitingTabs.delete(id);
        continue;
      }

      if (waitingTabs.has(id)) {
        continue;
      }

      waitingTabs.add(id);
      notifyInactiveTab(id, 'warning', (title) => `等待你的确认 · 「${title}」`);
    }
  }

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

  /**
   * 异步幂等收尾：多个退出入口共享同一在途 Promise，后台任务清理有界，失败也恢复终端。
   */
  function shutdown(): Promise<void> {
    shutdownPromise = shutdownPromise || performShutdown();
    return shutdownPromise;
  }

  /**
   * 先同步使所有标签的回调失效，再有界停止后台任务，最后在 finally 恢复终端并释放观察边界。
   * exit 与前台更新流程共用，不在此终止进程。
   */
  async function performShutdown(): Promise<void> {
    if (lifecycle === 'stopped') return;
    // 先使所有回调失效，再释放资源；异步 bootstrap 完成时也不得重新投影已交还的终端。
    lifecycle = 'stopped';
    const runtime = activeRuntime();
    observation.appExiting({ cwd: runtime.appContext.getCurrentCwd(), interactionMode: runtime.appContext.getInteractionMode() });
    // 退出前的权威快照：此时每个标签的目录、会话身份与标题都是最终值。
    persistTabLayout();
    // 标签侧收尾先执行：中断每个标签的本轮工作、停止模式专属持续动作。
    for (const entry of tabEntries.values()) {
      detachPointers(entry);
      entry.runtime.beginShutdown();
    }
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
      // 终端清理只有一次：绘制器状态与 alternate screen 都由外壳统一收尾。
      runtime.clearFooter();
      // 标题要在交还终端前清掉，让下一次 shell 提示符重新设置它。
      windowTitle.clear();
      terminal.cleanup();
      // alternate screen 已经交还宿主画面，再补空行会把用户 shell 里的内容推下去。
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
    const runtime = activeRuntime();
    // 通知被别的消费者压住时冻结计时：用户回到普通输入态后继续显示剩余时长。
    runtime.tickNotices(ACTIVITY_REDRAW_INTERVAL_MS);
    // 每个标签各自提交积压通知：后台标签只更新自己的记录与视图，不写终端。
    for (const entry of tabEntries.values()) entry.runtime.drainNotices();
    autoUpdate.tick();
    runtime.renderTimedActivity();
    // 标题可能在后台标签里由模型生成，轮询活动标签的当前值即可覆盖这类变化。
    syncWindowTitle();
    // 非活动标签第一次进入等待确认时提醒一次；重复 tick 不重复通知。
    syncWaitingTabs();
    // 运行中标签的亮带由共享 tick 推进，不新建每标签定时器。标签栏是模态面板/整屏页面
    // 唯一不覆盖的区域，因此它的推进不受阻塞式提示影响：等待确认期间，其他标签的运行
    // 状态仍然可见。代价是模态打开期间也按同一节奏重绘一帧。
    const running = [...tabEntries.values()].some((entry) => entry.runtime.appContext.turnContext.responding);

    if (tabBarController.tick(running)) runtime.render();
  }

  /**
   * 空闲门控：任何标签接管 footer、消费输入或正在工作时都不适合呈现更新提示；
   * 条件不满足时等待下一个 activity tick 重试，不降级为 toast 或 transcript 记录。
   */
  function canPresentAutoUpdate(): boolean {
    for (const entry of tabEntries.values()) {
      if (!entry.runtime.canPresentAutoUpdate()) return false;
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

  /** 尺寸变化：只有活动标签立即重建；后台标签在激活时按各自尺寸判定是否需要恢复。 */
  function handleResize(): void {
    if (lifecycle === 'stopped') return;
    activeRuntime().handleResize();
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
        // 配置是进程级事实：广播到所有标签，各自决定是否需要重建。
        const recoveries: TabEntry[] = [];
        let wantsFooter = false;
        let activeWantsFooter = false;

        for (const entry of tabEntries.values()) {
          const result = entry.runtime.applyConfigChange(change);

          if (result === 'recovery') {
            recoveries.push(entry);
          } else if (result === 'footer') {
            wantsFooter = true;
            if (entry.id === tabRegistry.activeId()) activeWantsFooter = true;
          }
        }

        if (!initialRenderComplete) {
          return;
        }

        if (recoveries.length > 0) {
          // 恢复必须落到**发起请求的那个标签**：后台标签的缓冲同样要在新设置下重建，
          // 只是它画不出来（`shouldPaint` 为假），状态推进照常发生。
          for (const entry of recoveries) entry.runtime.renderResizeRecovery();
          // 后台恢复不发布活动帧；活动标签只需刷新 footer 时不能被它遮掉。
          if (activeWantsFooter) activeRuntime().render();
        } else if (wantsFooter) {
          activeRuntime().render();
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
      scope: { cwd: activeRuntime().appContext.getCurrentCwd(), nodeVersion: activeRuntime().appContext.getNodeVersion(), pid: process.pid },
      terminalSize: terminal.getSize()
    });
    // 首帧形态取自装配期的那次恢复：有历史就整屏重建，否则只画 banner。
    if (startupRestoredHistory) activeRuntime().renderFullSnapshot();
    else activeRuntime().renderInitial();
    initialRenderComplete = true;
    syncWindowTitle();
    // 恢复失败（journal 在计划之后消失）到此刻才说得出口：首帧已经落屏，提示才有地方显示。
    if (startupRestoreFailure !== null) {
      activeRuntime().notifyNotice({ level: 'warning', text: startupRestoreFailure });
      startupRestoreFailure = null;
    }
    activityTimer = setInterval(tickActivity, ACTIVITY_REDRAW_INTERVAL_MS);
    autoUpdate.start();

    bootstrapPhase = 'initializing';
    for (const entry of tabEntries.values()) entry.runtime.setMcpBootstrapPending();
    mcpBootstrapTask = mcpManager.bootstrap().catch((error: unknown) => {
      if (lifecycle === 'stopped') return;
      const message = `bootstrap: ${sanitizeMcpError(error)}`;
      bootstrapFailure = message;
      for (const entry of tabEntries.values()) entry.runtime.showBootstrapFailure(message);
    }).then(() => {
      if (lifecycle === 'stopped') return;
      const diagnostics = mcpManager.getDiagnostics();
      bootstrapPhase = bootstrapFailure === null ? 'ready' : 'failed';
      bootstrapDiagnostics = diagnostics.map((diagnostic) => `${diagnostic.serverName}: ${diagnostic.message}`);

      for (const entry of tabEntries.values()) {
        entry.runtime.setMcpBootstrapReady();

        if (diagnostics.length > 0) {
          entry.runtime.showMcpDiagnostics([...bootstrapDiagnostics]);
        }

        entry.runtime.render();
      }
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
    render: () => activeRuntime().render(),
    renderResizeRecovery: () => activeRuntime().renderResizeRecovery(),
    start
  };
}

export {
  createFullscreenApp
};

