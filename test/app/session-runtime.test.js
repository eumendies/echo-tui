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
const {createFullscreenUiComponents} = require('../../src/app/fullscreen/ui');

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
const AUTO_UPDATE_STUB = {id: 'auto-update', isModal: true, getView: () => null, handleEvent: () => true, isActive: () => false};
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
    writeSequence: () => false,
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

test('更新空闲门控排除更新控制器自身，但不忽略其他活动消费者', () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-session-update-gate-'));
  let updateActive = true;
  let popoverActive = false;
  const autoUpdate = {...AUTO_UPDATE_STUB, id: 'custom-update-owner', isActive: () => updateActive};
  const popover = {
    id: 'another-consumer', viewKind: 'popover', getView: () => null,
    isActive: () => popoverActive, handleEvent: () => true
  };

  try {
    const {runtime} = createHarness(rootDir, {
      autoUpdate,
      ui: (ports) => {
        const ui = createInlineUiComponents({output: {write: () => true}}, ports);
        return {...ui, interaction: {...ui.interaction, inputConsumers: [popover]}};
      }
    });
    runtime.setMcpBootstrapReady();
    assert.equal(runtime.canPresentAutoUpdate(), true);
    popoverActive = true;
    assert.equal(runtime.canPresentAutoUpdate(), false);
    updateActive = false;
    assert.equal(runtime.canPresentAutoUpdate(), false);
    popoverActive = false;
    assert.equal(runtime.canPresentAutoUpdate(), true);
    runtime.beginShutdown();
  } finally {
    fs.rmSync(rootDir, {recursive: true, force: true});
  }
});

for (const mode of ['inline', 'fullscreen']) {
  test(`${mode} 直接使用同一组共享提示的键盘与指针能力`, {timeout: 5000}, async () => {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), `echo-session-prompt-${mode}-`));
    let results;
    const output = {write: () => true};
    const ui = mode === 'fullscreen'
      ? (ports) => createFullscreenUiComponents({
        output,
        tabFrame: () => ({tabBar: {items: [], shimmerStep: 0}, tabOverlay: null})
      }, ports)
      : (ports) => createInlineUiComponents({output}, ports);
    try {
      fs.writeFileSync(path.join(rootDir, 'entry.txt'), 'content');
      fs.writeFileSync(path.join(rootDir, 'config.json'), JSON.stringify({ui: {mouseInteractionEnabled: true}}));
      const {runtime, pointerRegistry} = createHarness(rootDir, {
        ui,
        async runAgent(_session, callbacks) {
          const approval = callbacks.onToolApprovalRequest({callId: 'approval', toolName: 'apply_patch', argumentsText: 'patch'});
          const question = callbacks.onUserQuestionRequest({callId: 'question', toolName: 'ask_user_questions', argumentsText: '{}'}, {
            questions: [{question: '请选择', options: [{label: 'A'}, {label: 'B'}]}]
          });
          results = await Promise.all([approval, question]);
          callbacks.onComplete('done');
        }
      });
      const release = runtime.attachPointerHandlers();
      runtime.appContext.composerContext.setText('hello');
      const turn = runtime.input.submitComposer();
      await new Promise((resolve) => setImmediate(resolve));

      const resolver = runtime.input.resolver;
      assert.equal(resolver.resolve().id, 'user-question');
      assert.equal(resolver.getSurface('main').message, '请选择');
      pointerRegistry.resolve('user-question').handlePointer({
        kind: 'command', target: {kind: 'choice_option', index: 1, inlineInput: false}
      }, 'activate');
      assert.equal(resolver.resolve().id, 'tool-approval');
      resolver.resolve().handleEvent({type: 'text', value: 'i'});
      assert.equal(resolver.getSurface('main').messageExpanded, true);
      pointerRegistry.resolve('tool-approval').handleWheel({pane: 'secondary'}, 'down');
      resolver.resolve().handleEvent({type: 'escape'});
      assert.equal(resolver.getSurface('main').messageExpanded, undefined);
      resolver.resolve().handleEvent({type: 'escape'});
      await turn;
      assert.equal(results[0].kind, 'deny');
      assert.match(results[1].text, /"selected":"B"/);

      runtime.appContext.composerContext.setText('@');
      runtime.input.openFilePicker(0);
      assert.equal(resolver.resolve().id, 'file-picker');
      const picker = resolver.getSurface('main');
      const entry = picker.entries.find((item) => item.name === 'entry.txt');
      pointerRegistry.resolve('file-picker').handlePointer({
        kind: 'command', target: {kind: 'file_picker_entry', id: entry.path}
      }, 'activate');
      assert.equal(composerOps.getText(runtime.appContext.composerContext.composer), '@');
      resolver.resolve().handleEvent({type: 'escape'});
      release();
      runtime.beginShutdown();
    } finally {
      fs.rmSync(rootDir, {recursive: true, force: true});
    }
  });
}

for (const mode of ['inline', 'fullscreen']) {
  test(`${mode} 关闭鼠标后旧审批点击与阅读滚轮不执行，重新开启后恢复`, {timeout: 5000}, async () => {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), `echo-session-stale-pointer-${mode}-`));
    const configPath = path.join(rootDir, 'config.json');
    fs.writeFileSync(configPath, JSON.stringify({ui: {mouseInteractionEnabled: true}}));
    const userConfigContext = new UserConfigContext({configPath});
    const output = {write: () => true};
    let viewStore;
    let decision;
    let runtime;
    let turn;
    let release;
    let unsubscribe;
    let releaseFallback;
    const ui = (ports) => {
      viewStore = ports.viewStore;
      return mode === 'fullscreen'
        ? createFullscreenUiComponents({output, tabFrame: () => ({tabBar: {items: [], shimmerStep: 0}, tabOverlay: null})}, ports)
        : createInlineUiComponents({output}, ports);
    };
    try {
      const harness = createHarness(rootDir, {
        ui,
        userConfigContext,
        async runAgent(_session, callbacks) {
          decision = await callbacks.onToolApprovalRequest(
            {callId: 'approval', toolName: 'apply_patch', argumentsText: 'patch'},
            {preview: Array.from({length: 100}, (_, index) => `line ${index}`).join('\n')}
          );
          callbacks.onComplete('done');
        }
      });
      runtime = harness.runtime;
      const {pointerRegistry, pointerRouter} = harness;
      unsubscribe = userConfigContext.subscribe((change) => runtime.applyConfigChange(change));
      release = runtime.attachPointerHandlers();
      runtime.appContext.composerContext.setText('hello');
      turn = runtime.input.submitComposer();
      await new Promise((resolve) => setImmediate(resolve));

      const resolver = runtime.input.resolver;
      const handler = pointerRegistry.resolve('tool-approval');
      const oldTarget = {kind: 'command', target: {kind: 'choice_option', index: 0, inlineInput: false}};
      assert.equal(resolver.resolve().id, 'tool-approval');
      let fallthroughs = 0;
      releaseFallback = pointerRegistry.register({
        id: 'underlying',
        handlePointer: () => { fallthroughs += 1; },
        handleWheel: () => { fallthroughs += 1; }
      });
      // 真实路由器使用旧帧，低层区域与审批区域重合；不得因为开关关闭而穿透。
      const oldFrame = {
        version: 1, footerCursorRow: 0, footerCursorColumn: 0, footerTopStable: false, footerTopRow: 4,
        regions: [
          {kind: 'click', space: 'footer', owner: 'underlying', target: oldTarget, rowStart: 0, rowEnd: 1, columnStart: 1, columnEnd: 10},
          {kind: 'click', space: 'footer', owner: 'tool-approval', target: {kind: 'command', target: {kind: 'choice_option', index: 1, inlineInput: false}}, rowStart: 0, rowEnd: 0, columnStart: 1, columnEnd: 10, hover: 'select'},
          {kind: 'click', space: 'footer', owner: 'tool-approval', target: oldTarget, rowStart: 1, rowEnd: 1, columnStart: 1, columnEnd: 10},
          {kind: 'wheel', space: 'footer', owner: 'underlying', target: {pane: 'secondary'}, rowStart: 2, rowEnd: 2, columnStart: 1, columnEnd: 10},
          {kind: 'wheel', space: 'footer', owner: 'tool-approval', target: {pane: 'secondary'}, rowStart: 2, rowEnd: 2, columnStart: 1, columnEnd: 10}
        ]
      };
      pointerRouter.update(oldFrame);
      userConfigContext.updateRoot((root) => { root.ui.mouseInteractionEnabled = false; });
      // 原区域仍命中同一 owner，但不得悬停选中或提交授权。
      assert.strictEqual(pointerRegistry.resolve('tool-approval'), handler);
      pointerRouter.handleEvent({type: 'mouse', phase: 'move', row: 4, column: 1, button: 'none', shift: false, alt: false, ctrl: false});
      assert.equal(resolver.getSurface('main').focusedIndex, 0);
      pointerRouter.handleEvent({type: 'mouse', phase: 'down', row: 5, column: 1, button: 'left', shift: false, alt: false, ctrl: false});
      assert.equal(resolver.resolve().id, 'tool-approval');
      assert.equal(decision, undefined);
      assert.equal(fallthroughs, 0);

      // 阅读页的旧滚轮区域同样要受实时开关约束，不依赖新帧已发布。
      userConfigContext.updateRoot((root) => { root.ui.mouseInteractionEnabled = true; });
      resolver.resolve().handleEvent({type: 'text', value: 'i'});
      assert.equal(resolver.getSurface('main').messageExpanded, true);
      const before = viewStore.scrollOf('preview');
      pointerRouter.update(oldFrame);
      userConfigContext.updateRoot((root) => { root.ui.mouseInteractionEnabled = false; });
      pointerRouter.handleEvent({type: 'mouse_wheel', direction: 'down', row: 6, column: 1});
      assert.equal(viewStore.scrollOf('preview'), before);
      assert.equal(fallthroughs, 0);
      userConfigContext.updateRoot((root) => { root.ui.mouseInteractionEnabled = true; });
      pointerRouter.handleEvent({type: 'mouse_wheel', direction: 'down', row: 6, column: 1});
      assert.ok(viewStore.scrollOf('preview') > before);

      resolver.resolve().handleEvent({type: 'escape'});
      handler.handlePointer(oldTarget, 'activate');
      await turn;
      assert.equal(decision.kind, 'allow_once');
    } finally {
      runtime?.beginShutdown();
      await turn?.catch(() => {});
      release?.();
      releaseFallback?.();
      unsubscribe?.();
      userConfigContext.close();
      fs.rmSync(rootDir, {recursive: true, force: true});
    }
  });
}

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
          renderFullSnapshot() {},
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

test('关闭标签或退出应用时逐个结算各会话的当前与排队提示', {timeout: 5000}, async () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-session-prompt-shutdown-'));
  const calls = [];
  const runAgent = async (session, callbacks) => {
    const request = {questions: [{question: '继续?', options: [{label: '是'}]}]};
    const approvals = ['approval-a', 'approval-b'].map((callId) => callbacks.onToolApprovalRequest({
      callId, toolName: 'apply_patch', argumentsText: 'patch'
    }));
    const questions = ['question-a', 'question-b'].map((callId) => callbacks.onUserQuestionRequest({
      callId, toolName: 'ask_user_questions', argumentsText: '{}'
    }, request));
    const entry = {callbacks, settlements: [0, 0, 0, 0]};
    calls.push(entry);
    entry.results = await Promise.all([...approvals, ...questions].map((result, index) => Promise.resolve(result).then((value) => {
      entry.settlements[index] += 1;
      return value;
    })));
    if (session.abortSignal.aborted) throw new AgentAbortError();
  };

  try {
    const a = createHarness(rootDir, {runAgent}).runtime;
    const b = createHarness(rootDir, {runAgent}).runtime;
    a.appContext.composerContext.setText('tab a');
    b.appContext.composerContext.setText('tab b');
    const turnA = a.input.submitComposer();
    const turnB = b.input.submitComposer();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(calls.length, 2);
    assert.equal(a.isWaitingForUser(), true);
    assert.equal(b.isWaitingForUser(), true);

    a.beginShutdown();
    await turnA;
    assert.deepEqual(calls[0].settlements, [1, 1, 1, 1]);
    assert.deepEqual(calls[0].results.slice(0, 2).map((result) => result.kind), ['deny', 'deny']);
    assert.ok(calls[0].results.slice(2).every((result) => result.ok === false));
    assert.equal(b.isWaitingForUser(), true, '关闭一个标签不得影响另一个标签');

    // 进程退出按相同入口逐个收尾；重复收尾不得重新完成旧请求。
    a.beginShutdown();
    b.beginShutdown();
    b.beginShutdown();
    await turnB;
    assert.deepEqual(calls[0].settlements, [1, 1, 1, 1]);
    assert.deepEqual(calls[1].settlements, [1, 1, 1, 1]);
    assert.deepEqual(calls[1].results.slice(0, 2).map((result) => result.kind), ['deny', 'deny']);
    assert.ok(calls[1].results.slice(2).every((result) => result.ok === false));
    assert.equal(a.isWaitingForUser(), false);
    assert.equal(b.isWaitingForUser(), false);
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

for (const mode of ['inline', 'fullscreen']) {
  test(`${mode} 子 Agent 窗口快照与审批、提问、历史和 BTW 共用真实会话链路`, {timeout: 5000}, async () => {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), `echo-subagent-window-${mode}-`));
    const writes = [];
    const output = {write(chunk) { writes.push(String(chunk)); return true; }};
    let ports;
    let components;
    let turn;
    let runtime;
    try {
      const ui = (received) => {
        ports = received;
        components = mode === 'fullscreen'
          ? createFullscreenUiComponents({output, tabFrame: () => ({tabBar: {items: [], shimmerStep: 0}, tabOverlay: null})}, received)
          : createInlineUiComponents({output}, received);
        return components;
      };
      ({runtime} = createHarness(rootDir, {
        ui,
        async runAgent(_session, callbacks) {
          const approval = callbacks.onToolApprovalRequest({callId: 'approval-view', toolName: 'apply_patch', argumentsText: 'patch'});
          const question = callbacks.onUserQuestionRequest({callId: 'question-view', toolName: 'ask_user_questions', argumentsText: '{}'}, {
            questions: [{question: '窗口审批期间的问题', options: [{label: 'A'}]}]
          });
          await Promise.all([approval, question]);
          callbacks.onComplete('done');
        }
      }));
      runtime.setMcpBootstrapReady();
      runtime.appContext.composerContext.setText('start turn');
      turn = runtime.input.submitComposer();
      await new Promise((resolve) => setImmediate(resolve));

      const start = {
        role: 'subagent', runId: 'worker-run', parentToolCallId: 'parent', agentName: 'worker', text: 'task',
        event: {kind: 'start', task: '审查\n任务\x1b]9;bad\x07', model: 'child-model', reasoningEffort: 'high',
          workspace: {mode: 'managed_worktree', baseCommit: '0123456789abcdef', workspaceRoot: '/tmp/worker-output', owner: {projectCwd: rootDir, sessionId: runtime.appContext.transcriptContext.getCurrentSessionId()}}}
      };
      const answer = {...start, text: 'WORKER-RESULT\x1b]9;attack\x07', event: {kind: 'assistant'}};
      runtime.appContext.transcriptContext.appendRecords([start, answer]);
      runtime.appContext.subagentRunContext.acceptRecords([start, answer]);
      runtime.appContext.subagentRunContext.updateActivity({runId: 'worker-run', agentName: 'worker', phase: 'streaming', task: '审查任务', draft: 'LIVE-DRAFT'});
      const transcript = runtime.appContext.transcriptContext;
      const getCompleteRecords = transcript.getCompleteRecords.bind(transcript);
      let historyReads = 0;
      transcript.getCompleteRecords = () => { historyReads += 1; return getCompleteRecords(); };

      runtime.input.openSubagentView();
      const resolver = runtime.input.resolver;
      const view = ports.subagentView;
      assert.equal(components.renderer.currentOwner(), 'view');
      assert.equal(resolver.resolve().id, 'user-question');
      assert.equal(resolver.getSurface('view').message, '窗口审批期间的问题');
      assert.equal(view.getView().selectedRun.runId, 'worker-run');
      runtime.renderResizeRecovery();
      let frame = writes.at(-1);
      assert.match(frame, /WORKER-RESULT/u);
      assert.match(frame, /worker-output/u);
      assert.equal((frame.match(/LIVE-DRAFT/gu) ?? []).length, 1);
      assert.doesNotMatch(frame, /\x1b\]9;(?:attack|bad)/u);
      assert.doesNotMatch(frame, /\x07/u);
      assert.equal(historyReads, 1);

      resolver.resolve().handleEvent({type: 'escape'});
      assert.equal(resolver.resolve().id, 'tool-approval');
      assert.equal(components.renderer.currentOwner(), 'view');
      runtime.renderResizeRecovery();
      frame = writes.at(-1);
      assert.match(frame, /WORKER-RESULT/u);
      resolver.resolve().handleEvent({type: 'escape'});
      await turn;
      assert.strictEqual(resolver.resolve(), view);
      assert.equal(resolver.getSurface('view'), null);
      assert.equal(resolver.getActivePopover(), null);
      runtime.renderResizeRecovery();
      assert.match(writes.at(-1), /subagent 会话/u);
      assert.equal(historyReads, 1);

      // 通过真实提交路径进入 /btw，必须关闭窗口并清掉缓存，而非仅靠 owner 遮住它。
      runtime.appContext.composerContext.setText('/btw');
      await runtime.input.submitComposer();
      assert.equal(view.isActive(), false);
      assert.equal(view.getView(), null);
      assert.equal(ports.btwConversation.isActive(), true);
      assert.equal(components.renderer.currentOwner(), 'btw');

      // Fork 和恢复复用原始工作区事实，不将历史 run 改认到新的会话。
      const originalSession = transcript.getCurrentSessionId();
      await resolver.resolve().handleEvent({type: 'escape'});
      runtime.appContext.composerContext.setText('/fork');
      await runtime.input.submitComposer();
      assert.notEqual(transcript.getCurrentSessionId(), originalSession);
      runtime.input.openSubagentView();
      assert.deepEqual(view.getView().selectedRun.start.event.workspace, start.event.workspace);
      runtime.input.openSubagentView();
      ports.switchSession(originalSession);
      assert.equal(transcript.getCurrentSessionId(), originalSession);
      runtime.input.openSubagentView();
      assert.deepEqual(view.getView().selectedRun.start.event.workspace, start.event.workspace);
    } finally {
      runtime?.beginShutdown();
      if (turn) await turn.catch(() => {});
      fs.rmSync(rootDir, {recursive: true, force: true});
    }
  });
}

test('多个会话的子 Agent 窗口选择、缓存和关闭互不影响', () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-subagent-tabs-'));
  const runtimes = [];
  const ports = [];
  try {
    for (const name of ['first', 'second']) {
      const {runtime} = createHarness(rootDir, {ui(received) {
        ports.push(received);
        return createInlineUiComponents({output: {write: () => true}}, received);
      }});
      runtimes.push(runtime);
      runtime.appContext.transcriptContext.appendRecord({
        role: 'subagent', runId: name, parentToolCallId: name, agentName: 'worker', text: name,
        event: {kind: 'start', task: name}
      });
      runtime.input.openSubagentView();
    }
    assert.notStrictEqual(ports[0].subagentView, ports[1].subagentView);
    assert.equal(ports[0].subagentView.getView().selectedRun.runId, 'first');
    assert.equal(ports[1].subagentView.getView().selectedRun.runId, 'second');
    runtimes[0].input.resolver.resolve().handleEvent({type: 'escape'});
    assert.equal(ports[0].subagentView.getView(), null);
    assert.equal(ports[1].subagentView.getView().selectedRun.runId, 'second');
  } finally {
    for (const runtime of runtimes) runtime.beginShutdown();
    fs.rmSync(rootDir, {recursive: true, force: true});
  }
});
