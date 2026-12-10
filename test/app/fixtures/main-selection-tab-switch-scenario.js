/**
 * 真实 fullscreen 外壳跨标签拖选：只替换终端和剪贴板副作用。
 * 观察装配产物和实际 handler 的派发/注销，不替换绘制器、输入仲裁或指针路由。
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const requireDist = (relative) => require(path.join(process.cwd(), 'dist', relative));
const ALPHA = 'ALPHA_DRAG_SELECTION_TEXT';
const BETA = 'BETA_DRAG_SELECTION_TEXT';

Object.defineProperty(process.stdin, 'isTTY', {value: true, configurable: true});
Object.defineProperty(process.stdout, 'isTTY', {value: true, configurable: true});

const terminal = {
  cleanups: 0,
  mouseMode: 'off',
  modeChanges: [],
  cleanup() { this.cleanups += 1; },
  getSize() { return {columns: 80, rows: 24}; },
  setMouseTracking(mode) {
    if (this.mouseMode !== mode) this.modeChanges.push(mode);
    this.mouseMode = mode;
  },
  requestCursorPosition() { return false; },
  writeSequence() { return false; }
};
requireDist('src/terminal/tty').setupTerminal = () => terminal;

const copies = [];
requireDist('src/app/clipboard').writeClipboardText = async (text) => {
  copies.push(text);
  return {ok: true};
};

const configPath = path.join(os.homedir(), '.echo', 'config.json');
fs.mkdirSync(path.dirname(configPath), {recursive: true});
fs.writeFileSync(configPath, JSON.stringify({
  ui: {renderMode: 'fullscreen', mouseInteractionEnabled: true},
  updates: {checkOnStartup: false}
}));

// 直接保留真实 renderer，非破坏性读取 hasSelection，不能靠 clearSelection 提前干扰拖拽。
const rendererModule = requireDist('src/render-fullscreen/app-renderer');
const createRenderer = rendererModule.createFullscreenAppRenderer;
const renderers = [];
rendererModule.createFullscreenAppRenderer = (...args) => {
  const renderer = createRenderer(...args);
  renderers.push(renderer);
  return renderer;
};

// 记录真实 handler 的归属、派发阶段及注销瞬间的选区，仍由原 handler 与注册表执行操作。
let registeringUi = null;
const selectionEvents = [];
const detachEvents = [];
const {PointerHandlerRegistry} = requireDist('src/app/pointer/handler-registry');
const register = PointerHandlerRegistry.prototype.register;
PointerHandlerRegistry.prototype.register = function registerObserved(handler) {
  const index = registeringUi;
  if (index === null || handler.id !== 'transcript-selection') return register.call(this, handler);

  const handleSelection = handler.handleSelection;
  handler.handleSelection = (...args) => {
    const [phase] = args;
    selectionEvents.push({index, phase});
    return handleSelection.apply(handler, args);
  };
  const unregister = register.call(this, handler);
  return () => {
    detachEvents.push({index, hasSelection: renderers[index].selection.hasSelection()});
    unregister();
  };
};

const uiModule = requireDist('src/app/fullscreen/ui');
const createUi = uiModule.createFullscreenUiComponents;
const uis = [];
uiModule.createFullscreenUiComponents = (...args) => {
  const ui = createUi(...args);
  const index = uis.push(ui) - 1;
  const registerHandlers = ui.interaction.registerPointerHandlers;
  ui.interaction.registerPointerHandlers = (sink) => {
    registeringUi = index;
    try {
      return registerHandlers.call(ui.interaction, sink);
    } finally {
      registeringUi = null;
    }
  };
  return ui;
};

const {createApp} = requireDist('src/app/main');
const {disabledObservation} = requireDist('src/observation/observation');
const {UserConfigContext} = requireDist('src/config/user-config-context');
const {INPUT_EVENTS} = requireDist('src/input/event-types');
const {displayWidth, stripAnsi} = requireDist('src/render/layout');

const originalWrite = process.stdout.write;
const originalExit = process.exit;
const rows = new Map();
process.stdout.write = (chunk) => {
  // 真实整帧差分按绝对行更新；只重放终端输出以定位两条可选记录。
  for (const [, row, text] of String(chunk).matchAll(/\x1b\[(\d+);1H\x1b\[0m(.*?)\x1b\[K/gu)) {
    rows.set(Number(row), stripAnsi(text));
  }
  return true;
};
let resolveExit;
const exited = new Promise((resolve) => { resolveExit = resolve; });
let exitCode = null;
process.exit = (code) => { exitCode = code; resolveExit(); };

let app;

/** 按屏幕显示列定位真实 transcript 行，避开标题可能重复记录文本的标签栏。 */
function recordPoint(marker) {
  for (const [row, text] of rows) {
    const offset = text.indexOf(marker);
    if (row > 1 && offset >= 0) return {row, column: displayWidth(text.slice(0, offset)) + 1};
  }
  throw new Error(`屏幕中没有可选记录：${marker}`);
}

/** 从 stdin 协议入口发送 SGR 按下、拖动、无按钮移动和释放。 */
async function mouse(code, point, final = 'M') {
  await app.handleChunk(`\x1b[<${code};${point.column};${point.row}${final}`);
}

async function submit(marker) {
  await app.handleEvent({type: INPUT_EVENTS.TEXT, value: marker});
  await app.handleEvent({type: INPUT_EVENTS.SUBMIT});
}

/** 在原标签建立非空选区后不释放，按真实快捷键切走并发送迟到报告。 */
async function switchDuringDrag(source, target, sourceText, targetText, shortcut, lateUpFirst) {
  const point = recordPoint(sourceText);
  await mouse(0, point);
  await mouse(32, {...point, column: point.column + 8});
  const sourceSelectedBeforeSwitch = renderers[source].selection.hasSelection();
  const detachStart = detachEvents.length;
  await app.handleChunk(shortcut);
  const detached = detachEvents.slice(detachStart).find((event) => event.index === source);
  const targetPoint = recordPoint(targetText);
  const sourceSelectedAfterSwitch = renderers[source].selection.hasSelection();
  const targetSelectedBeforeLateEvents = renderers[target].selection.hasSelection();
  const eventsStart = selectionEvents.length;
  const copiesBefore = copies.length;

  if (lateUpFirst) await mouse(0, targetPoint, 'm');
  await mouse(35, {...targetPoint, column: targetPoint.column + 10});
  if (!lateUpFirst) {
    await mouse(32, {...targetPoint, column: targetPoint.column + 12});
    await mouse(0, {...targetPoint, column: targetPoint.column + 12}, 'm');
  }

  // 在迟到报告全部送达后才调用会有副作用的清理探针，不能让探针代替待测的捕获取消。
  const targetSelectedAfterLateEvents = renderers[target].selection.hasSelection();
  const lateTargetPhases = selectionEvents.slice(eventsStart).filter((event) => event.index === target).map((event) => event.phase);
  const lateCopies = copies.slice(copiesBefore);
  const sourceStillHadSelection = uis[source].interaction.clearSelection();
  const targetHadSelection = uis[target].interaction.clearSelection();

  return {
    sourceSelectedBeforeSwitch,
    sourceSelectedWhenDetached: detached?.hasSelection ?? null,
    sourceSelectedAfterSwitch,
    targetSelectedBeforeLateEvents,
    targetSelectedAfterLateEvents,
    lateTargetPhases,
    lateCopies,
    sourceStillHadSelection,
    targetHadSelection
  };
}

async function run() {
  let result;
  try {
    app = createApp(
      async (_session, callbacks) => { callbacks.onComplete('ANSWER'); return 'ANSWER'; },
      {bootstrap: async () => {}, close: async () => {}, getDiagnostics: () => [], getPrompt: async () => ({messages: []}), listPrompts: () => [], listTools: () => [], reload: async () => {}},
      {emit() {}, updateConfig() {}},
      disabledObservation,
      {appendEvent: () => null, listDailyUsage: () => [], listModelUsage: () => []},
      new UserConfigContext()
    );
    app.start();
    // 等待同步 bootstrap 完成，确保两条输入会进入真实会话而非初始化门控。
    await new Promise((resolve) => setImmediate(resolve));
    await submit(ALPHA);

    // 普通帧更新不能取消同标签拖拽；后续移动和释放必须复制真实记录片段。
    const point = recordPoint(ALPHA);
    await mouse(0, point);
    await mouse(32, {...point, column: point.column + 4});
    const selectedBeforeRedraw = renderers[0].selection.hasSelection();
    app.render();
    const selectedAfterRedraw = renderers[0].selection.hasSelection();
    uis[0].notices.sink.show({level: 'info', text: '拖选中的瞬时通知'});
    const selectedAfterNotice = renderers[0].selection.hasSelection();
    await mouse(32, {...point, column: point.column + 11});
    await mouse(0, {...point, column: point.column + 11}, 'm');
    const sameTabCopy = copies.slice();
    const sameTabSelectionCleared = uis[0].interaction.clearSelection();

    // 经过真实输入解析、指针路由和 UI：无释放后 hover 不能改写最后一次有效拖动范围。
    const recoveryCopiesStart = copies.length;
    const recoveryModesStart = terminal.modeChanges.length;
    await mouse(0, point);
    await mouse(32, {...point, column: point.column + 4});
    await mouse(35, {...point, column: point.column + 20});
    await mouse(35, {...point, column: point.column + 22});
    await mouse(0, {...point, column: point.column + 22}, 'm');
    const recoveryCopies = copies.slice(recoveryCopiesStart);
    const recoveryModes = terminal.modeChanges.slice(recoveryModesStart);
    const recoverySelectionCleared = uis[0].interaction.clearSelection();

    // 只有锚点时，远处的无按键移动既不能制造选区，也不能触发复制。
    const emptyCopiesStart = copies.length;
    await mouse(0, point);
    await mouse(35, {...point, column: point.column + 20});
    await mouse(0, {...point, column: point.column + 20}, 'm');
    const emptyRecoveryCopies = copies.slice(emptyCopiesStart);
    const emptyRecoverySelectionCleared = uis[0].interaction.clearSelection();

    // 恢复后一个新的正常手势仍能完成，且不额外触发追踪重初始化。
    const subsequentCopiesStart = copies.length;
    const subsequentModesStart = terminal.modeChanges.length;
    await mouse(0, point);
    await mouse(32, {...point, column: point.column + 4});
    await mouse(0, {...point, column: point.column + 4}, 'm');
    const subsequentCopies = copies.slice(subsequentCopiesStart);
    const subsequentModes = terminal.modeChanges.slice(subsequentModesStart);
    uis[0].interaction.clearSelection();

    // Ctrl+T 创建并激活 B，各自记录不同文本以确认后续快捷键真的切换了目标。
    await app.handleChunk('\x14');
    await submit(BETA);
    await app.handleChunk('\x10');
    recordPoint(ALPHA);

    const alphaToBeta = await switchDuringDrag(0, 1, ALPHA, BETA, '\x0e', false);
    const betaToAlpha = await switchDuringDrag(1, 0, BETA, ALPHA, '\x10', true);

    result = {
      uiCount: uis.length,
      selectedBeforeRedraw,
      selectedAfterRedraw,
      selectedAfterNotice,
      sameTabCopy,
      sameTabSelectionCleared,
      recoveryCopies,
      recoveryModes,
      recoverySelectionCleared,
      emptyRecoveryCopies,
      emptyRecoverySelectionCleared,
      subsequentCopies,
      subsequentModes,
      alphaToBeta,
      betaToAlpha
    };
  } finally {
    if (app) {
      app.exit();
      await exited;
    }
    process.stdout.write = originalWrite;
    process.exit = originalExit;
  }

  result.cleanup = {cleanups: terminal.cleanups, mouseMode: terminal.mouseMode, exitCode};
  return result;
}

run().then((result) => {
  process.stdout.write(JSON.stringify(result));
}).catch((error) => {
  process.stderr.write(error.stack || String(error));
  process.exitCode = 1;
});
