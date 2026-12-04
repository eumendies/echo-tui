const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const composerOps = require('../../src/input/composer');
const {createSessionRuntime} = require('../../src/app/session-runtime');
const {PointerHandlerRegistry} = require('../../src/app/pointer/handler-registry');
const {PointerRouter} = require('../../src/app/pointer/pointer-router');
const {createSessionApprovalsStore} = require('../../src/persistence/session-approvals-store');
const {createTranscriptStore} = require('../../src/persistence/transcript-store');
const {UserConfigContext} = require('../../src/config/user-config-context');
const {DEFAULT_TUI_THEME} = require('../../src/config/theme-config');
const {disabledObservation} = require('../../src/observation/observation');
const {AgentAbortError} = require('../../src/types/agent');
const {createInlineUiComponents} = require('../../src/app/inline/ui');

const MCP_STUB = {
  bootstrap: async () => {},
  close: async () => {},
  getDiagnostics: () => [],
  getPrompt: async () => ({messages: []}),
  listPrompts: () => [],
  listTools: () => [],
  reload: async () => {}
};
const HOOKS_STUB = {emit() {}, updateConfig() {}};
const USAGE_STUB = {appendEvent: () => null, listDailyUsage: () => [], listModelUsage: () => []};
// 更新提示是进程级 modal：会话只把它当作最低优先级消费者读取，不驱动检查。
const AUTO_UPDATE_STUB = {getSurface: () => null, handleEvent: () => true, hasActiveRequest: () => false};
// 后台任务管理器是会话必需依赖；这里只记录被停止的会话，不启动任何进程。
function createBackgroundTasksStub() {
  const stopped = [];

  return {
    stopped,
    hasActiveWriteTask: () => false,
    // 关闭风险要看到全部运行中的任务（含只读），因此默认不返回任何受管条目。
    listManaged: () => [],
    stopSessionTasks: async (sessionId) => {
      stopped.push(sessionId);
    }
  };
}

/**
 * 按真实注入形态装配一个会话运行时：终端、store 与配置来源是进程级替身，
 * 会话内对象全部走真实实现，因此断言的是隔离边界而不是替身行为。
 */
function createHarness(rootDir, overrides = {}) {
  const writes = [];
  const output = {
    columns: 80,
    rows: 24,
    write(chunk) {
      writes.push(String(chunk));
      return true;
    }
  };
  const terminal = {
    cleanup() {},
    getSize: () => ({columns: 80, rows: 24}),
    requestCursorPosition: () => false,
    setMouseTracking() {}
  };
  const transcriptStore = createTranscriptStore({rootDir: path.join(rootDir, 'sessions')});
  const pointerRegistry = new PointerHandlerRegistry();
  const pointerRouter = new PointerRouter({registry: pointerRegistry, requestRender() {}, terminal});
  const backgroundTasks = overrides.backgroundTasks || createBackgroundTasksStub();
  const runtime = createSessionRuntime({
    autoUpdate: AUTO_UPDATE_STUB,
    backgroundTasks,
    cwd: rootDir,
    exit() {},
    hooks: HOOKS_STUB,
    mcpManager: MCP_STUB,
    observation: disabledObservation,
    pointerRegistry,
    pointerRouter,
    runAgent: async () => {},
    sessionApprovalsStore: createSessionApprovalsStore(transcriptStore),
    // 模式 UI 由外壳提供：测试沿用真实 inline 装配，断言的是运行时本身的行为。
    ui: (ports) => createInlineUiComponents({output}, ports),
    terminal,
    theme: DEFAULT_TUI_THEME,
    transcriptStore,
    usageStore: USAGE_STUB,
    userConfigContext: new UserConfigContext({configPath: path.join(rootDir, 'config.json')}),
    ...overrides
  });

  return {backgroundTasks, pointerRegistry, pointerRouter, runtime, writes};
}

/**
 * 跑完一轮并把外壳收到的收尾结论收集起来；`runAgent` 决定这一轮以什么方式结束。
 *
 * `interrupt` 为真时在 turn 真正占用响应锁之后按 Esc，用于覆盖中断分支。
 */
async function settleOneTurn(runAgent, interrupt = false) {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-session-settled-'));
  const outcomes = [];

  try {
    const {runtime} = createHarness(rootDir, {
      onTurnSettled: (outcome) => outcomes.push(outcome),
      runAgent
    });

    runtime.appContext.composerContext.setText('hello');
    const submitting = runtime.input.submitComposer();

    if (interrupt) {
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(runtime.input.interruptActiveTurn(), true);
    }

    await submitting;
    return outcomes;
  } finally {
    fs.rmSync(rootDir, {recursive: true, force: true});
  }
}

test('每个会话运行时独占草稿、响应锁与交互模式', () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-session-runtime-'));

  try {
    const a = createHarness(rootDir);
    const b = createHarness(rootDir);

    // 组合根拆分的意义就在这里：两个运行时之间不共享任何会话状态对象。
    assert.notEqual(a.runtime.appContext, b.runtime.appContext);
    assert.notEqual(a.runtime.appContext.transcriptContext, b.runtime.appContext.transcriptContext);
    assert.notEqual(a.runtime.input.resolver, b.runtime.input.resolver);

    composerOps.insertText(a.runtime.appContext.composerContext.composer, 'alpha');
    assert.equal(composerOps.getText(a.runtime.appContext.composerContext.composer), 'alpha');
    assert.equal(composerOps.getText(b.runtime.appContext.composerContext.composer), '');

    // 一个标签占用响应锁（手动压缩与 assistant turn 共用同一把锁）时，另一个标签的门控不受影响。
    b.runtime.setMcpBootstrapReady();
    assert.equal(b.runtime.canPresentAutoUpdate(), true);
    a.runtime.appContext.turnContext.beginManualCompaction();
    assert.equal(a.runtime.appContext.turnContext.responding, true);
    assert.equal(a.runtime.canPresentAutoUpdate(), false);
    assert.equal(b.runtime.canPresentAutoUpdate(), true);
    assert.equal(b.runtime.appContext.turnContext.responding, false);

    a.runtime.appContext.cycleInteractionMode();
    assert.equal(a.runtime.appContext.getInteractionMode(), 'plan');
    assert.equal(b.runtime.appContext.getInteractionMode(), 'normal');

    // 指针注册表是进程级的：运行时把 owner 挂进外壳给的实例，注销后不留悬空处理器。
    assert.notEqual(a.pointerRegistry, b.pointerRegistry);
    const release = a.runtime.attachPointerHandlers();
    assert.ok(a.pointerRegistry.resolve('command'));
    assert.equal(b.pointerRegistry.resolve('command'), null);
    release();
    assert.equal(a.pointerRegistry.resolve('command'), null);
  } finally {
    fs.rmSync(rootDir, {recursive: true, force: true});
  }
});

test('最小会话视图：适配器缺省的绘制入口不再由运行时兜底', () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-session-minimal-view-'));

  try {
    const renders = [];
    // 只提供绘制入口、呈现预算与输入消费：这正是不带浮层、选区和专属指针的后端形态。
    const {runtime} = createHarness(rootDir, {
      ui: () => ({
        renderer: {
          clearFooter() {},
          currentOwner: () => 'main',
          handleResize() {},
          render() { renders.push('render'); },
          renderInitial() {},
          renderRecords() {},
          renderResizeRecovery() {},
          renderTimedActivity() {}
        },
        surfaces: {
          policy: {presentation: () => 'surface', bodyHeight: () => 10},
          selectCommandHandlers: (defaults) => defaults
        },
        interaction: {inputConsumers: []}
      })
    });

    // 没有专属指针处理：挂载只登记共享的 command owner，注销可重复调用。
    const release = runtime.attachPointerHandlers();
    release();
    release();
    // 没有浮层计时：周期调用是空操作，而不是让运行时判断后端。
    runtime.tickNotices(1_000);
    // 没有选区：Esc 的选区清理一级直接不存在，输入控制器按缺省继续往下传。
    assert.equal(runtime.input.clearTranscriptSelection, undefined);

    runtime.render();
    assert.deepEqual(renders, ['render']);

    // 「退出后不再写终端」由该模式的协调器读 `isStopped` 判定，运行时不再叠加一层守卫：
    // 这里的最小装配不做该判定，因此运行时照样把这次重绘交给它。
    runtime.beginShutdown();
    runtime.render();
    assert.deepEqual(renders, ['render', 'render']);
  } finally {
    fs.rmSync(rootDir, {recursive: true, force: true});
  }
});

test('会话运行时收尾后不再写终端，迟到回调也不落记录', () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-session-shutdown-'));

  try {
    const {runtime, writes} = createHarness(rootDir);

    runtime.renderInitial();
    const renderedBytes = writes.length;
    assert.ok(renderedBytes > 0, '首帧必须真的写过终端');

    runtime.beginShutdown();
    runtime.render();
    runtime.renderTimedActivity();
    runtime.renderResizeRecovery();
    runtime.showMcpDiagnostics(['late diagnostic']);
    runtime.render();
    // 后台任务终态在收尾后才到达：既不能重绘，也不能追加本地记录。
    runtime.notifyBackgroundTaskRuntimeError('late failure', 'session-a');

    assert.equal(writes.length, renderedBytes);
    assert.equal(runtime.appContext.transcriptContext.getRecordCount(), 0);
  } finally {
    fs.rmSync(rootDir, {recursive: true, force: true});
  }
});

test('会话运行时把一轮的收尾结论交给外壳：完成、失败与中断三态', async () => {
  // 只有真正走到 onComplete 才算完成：模型回完了才有「已完成」。
  assert.deepEqual(await settleOneTurn(async (_session, callbacks) => {
    callbacks.onComplete('done');
  }), ['completed']);

  // provider 失败必须如实上报，否则后台标签会被标成「已完成」。
  assert.deepEqual(await settleOneTurn(async () => {
    throw new Error('provider down');
  }), ['failed']);

  // 被 Esc 中断的轮次报中断，既不报完成也不报失败。
  assert.deepEqual(await settleOneTurn(async (session) => {
    await new Promise((_resolve, reject) => {
      session.abortSignal.addEventListener('abort', () => reject(new AgentAbortError()), {once: true});
    });
  }, true), ['interrupted']);
});

test('标签收尾之后不再上报一轮的收尾结论', async () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-session-settled-closed-'));
  let release;
  const outcomes = [];

  try {
    const {runtime} = createHarness(rootDir, {
      onTurnSettled: (outcome) => outcomes.push(outcome),
      // 手工把持 provider 的返回时机，让本轮跨越标签收尾。
      runAgent: () => new Promise((resolve) => {
        release = resolve;
      })
    });

    runtime.appContext.composerContext.setText('hello');
    const submitting = runtime.input.submitComposer();
    await new Promise((resolve) => setImmediate(resolve));

    runtime.beginShutdown();
    release();
    await submitting;

    // 标签已关闭：外壳不能再去给它发未读与跨标签提示。
    assert.deepEqual(outcomes, []);
  } finally {
    fs.rmSync(rootDir, {recursive: true, force: true});
  }
});

test('关闭标签只停止本会话的后台任务', async () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-session-stop-tasks-'));
  const backgroundTasks = createBackgroundTasksStub();

  try {
    const {runtime} = createHarness(rootDir, {backgroundTasks});

    // 空白标签还没有 session 身份：没有可归属的任务，不该触发停止。
    runtime.stopBackgroundTasks();
    assert.deepEqual(backgroundTasks.stopped, []);

    runtime.appContext.transcriptContext.appendRecord({role: 'user', text: 'hello'});
    runtime.stopBackgroundTasks();
    assert.deepEqual(backgroundTasks.stopped, [runtime.appContext.transcriptContext.getCurrentSessionId()]);
  } finally {
    fs.rmSync(rootDir, {recursive: true, force: true});
  }
});

test('关闭风险清单覆盖主草稿与全部运行中的后台任务', () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-session-close-risks-'));
  const backgroundTasks = createBackgroundTasksStub();
  backgroundTasks.listManaged = () => [{state: 'running'}];

  try {
    const {runtime} = createHarness(rootDir, {backgroundTasks});
    // 没有草稿也没有会话时不该报任何风险。
    assert.deepEqual(runtime.closeRisks(), []);

    // 先建立会话身份（fork 会落盘），关闭风险才会按 sessionId 去查后台任务。
    runtime.appContext.transcriptContext.appendRecord({role: 'user', text: 'hi'});
    runtime.appContext.forkTranscriptSession();
    composerOps.setText(runtime.appContext.composerContext.composer, '未发送');

    // 只读任务同样会被关闭动作停掉，因此风险文案不再区分「可能写入」。
    assert.deepEqual(runtime.closeRisks(), ['有未发送草稿', '会停止该会话的后台任务']);
  } finally {
    fs.rmSync(rootDir, {recursive: true, force: true});
  }
});
