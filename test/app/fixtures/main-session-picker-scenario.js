/**
 * main 级场景：状态行会话标题段的指针门控与切换事务。
 *
 * 只验证组合根需要负责的部分——运行中点击只提示、空闲点击打开浮层、Enter 的提交顺序、
 * 加载失败保持原会话。浮层渲染与控制器语义分别由 overlay / controller 测试覆盖。
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = process.cwd();

// 子进程的 stdio 是管道，fullscreen 后端要求两个 isTTY 都为真；终端本身由下方 stub 接管。
Object.defineProperty(process.stdin, 'isTTY', {value: true, configurable: true});
Object.defineProperty(process.stdout, 'isTTY', {value: true, configurable: true});

const terminal = {
  cleanup() {},
  getSize() { return {columns: 100, rows: 24}; },
  requestCursorPosition() { return false; },
  writeSequence() { return false; },
  setMouseTracking() {}
};
require(path.join(root, 'dist/src/terminal/tty')).setupTerminal = () => terminal;

// 会话候选与加载结果都在这里替换：真实 journal 与端口细节属于端口测试的职责。
const loadedSessionIds = [];
let loadResult = true;
let currentSessionId = null;
let clearCalls = 0;
const {TranscriptContext} = require(path.join(root, 'dist/src/app/state/transcript-context'));
const {AppContext} = require(path.join(root, 'dist/src/app/state/app-context'));
const summary = (sessionId, title) => ({
  sessionId,
  title,
  createdAt: '2026-11-26T09:00:00.000Z',
  updatedAt: '2026-11-26T15:42:00.000Z',
  cwd: root,
  messageCount: 2,
  fingerprint: {size: 1, mtimeMs: 1}
});
TranscriptContext.prototype.listSessionSummaries = function listSessionSummaries() {
  currentSessionId = this.getCurrentSessionId();
  return [summary(currentSessionId || 'session-a', '当前对话'), summary('session-b', '上一条对话')];
};
AppContext.prototype.loadTranscriptSession = function loadTranscriptSession(sessionId) {
  loadedSessionIds.push(sessionId);
  return loadResult;
};
// 新建会话复用 `transcript.clear()`；这里只观察它是否恰好被提交一次，清理细节属于状态层测试。
const clearTranscriptRecords = AppContext.prototype.clearTranscriptRecords;
AppContext.prototype.clearTranscriptRecords = function clearAndCount() {
  clearCalls += 1;
  return clearTranscriptRecords.call(this);
};

const frames = [];
let version = 0;
let popoverOptions = null;
const SESSION_REGION = {
  kind: 'click',
  space: 'screen',
  owner: 'composer',
  target: {kind: 'composer', control: 'session'},
  rowStart: 20,
  rowEnd: 20,
  columnStart: 1,
  columnEnd: 40,
  hover: 'highlight'
};

function capture(options) {
  const popover = popoverOptions?.getActivePopover?.() ?? null;
  frames.push({
    pending: options.pending?.kind || null,
    popoverKind: popover?.snapshot?.kind || null,
    popoverRows: popover?.snapshot?.items?.map((item) => item.label) || null,
    popoverTitle: popover?.snapshot?.title || null,
    popoverText: popover?.snapshot?.text || null
  });
  version += 1;
  return {
    version,
    footerCursorRow: 0,
    footerCursorColumn: 0,
    footerTopStable: false,
    regions: options.commandSurface ? [] : [SESSION_REGION]
  };
}

require(path.join(root, 'dist/src/render-fullscreen/app-renderer')).createFullscreenAppRenderer = (_output, options) => {
  popoverOptions = options;

  return {
    syncMainTranscript() {},
    disposeHistory() {},
    clearFooter() {},
    render: capture,
    renderDestructive: capture,
    renderInitial: capture,
    renderRecords: capture,
    scrollViewport() { return null; },
    scrollViewportToBottom() { return null; }
  };
};

const {createApp} = require(path.join(root, 'dist/src/app/main'));
const {disabledObservation} = require(path.join(root, 'dist/src/observation/observation'));
const {UserConfigContext} = require(path.join(root, 'dist/src/config/user-config-context'));
const {INPUT_EVENTS} = require(path.join(root, 'dist/src/input/event-types'));

const configPath = path.join(os.homedir(), '.echo', 'config.json');
fs.mkdirSync(path.dirname(configPath), {recursive: true});
fs.writeFileSync(configPath, JSON.stringify({ui: {renderMode: 'fullscreen', mouseControls: true}}));

const turns = [];
function runAgent(_session, callbacks) {
  return new Promise((resolve) => {
    turns.push({
      finish(text) {
        callbacks.onComplete(text);
        resolve(text);
      }
    });
  });
}

const app = createApp(
  runAgent,
  {bootstrap: async () => {}, close: async () => {}, getDiagnostics: () => [], listTools: () => [], reload: async () => {}},
  {emit() {}, updateConfig() {}},
  disabledObservation,
  {appendEvent: () => null, listDailyUsage: () => []},
  new UserConfigContext()
);

function waitFor(predicate, message) {
  return new Promise((resolve, reject) => {
    let attempts = 0;
    const timer = setInterval(() => {
      if (predicate()) {
        clearInterval(timer);
        resolve();
      } else if (attempts++ >= 200) {
        clearInterval(timer);
        reject(new Error(message));
      }
    }, 5);
  });
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function clickSessionTitle() {
  app.handleEvent({type: INPUT_EVENTS.MOUSE, phase: 'down', row: 20, column: 5, button: 'left', shift: false, alt: false, ctrl: false});
}

function mark() {
  return frames.length;
}

(async () => {
  app.start();
  await delay(50);
  app.handleEvent({type: INPUT_EVENTS.TEXT, value: 'hello'});
  app.handleEvent({type: INPUT_EVENTS.SUBMIT});
  await waitFor(() => turns.length === 1, 'assistant turn did not start');

  // 运行中点击：不打开浮层，只留一条提示。
  let cursor = mark();
  clickSessionTitle();
  await delay(20);
  const duringTurn = frames.slice(cursor);

  turns[0].finish('done');
  await waitFor(() => frames.at(-1)?.pending === null, 'assistant turn did not settle');

  // 空闲点击：打开会话切换浮层。
  cursor = mark();
  clickSessionTitle();
  await delay(20);
  const idleClick = frames.slice(cursor);

  // Enter 提交：焦点默认落在「当前」会话，先下移一项再提交。
  app.handleEvent({type: INPUT_EVENTS.MOVE_DOWN});
  cursor = mark();
  app.handleEvent({type: INPUT_EVENTS.SUBMIT});
  await delay(20);
  const submitFrames = frames.slice(cursor);
  const submittedSessionId = loadedSessionIds.at(-1) || null;

  // 加载失败：保持原会话并提示。
  loadResult = false;
  clickSessionTitle();
  await delay(20);
  app.handleEvent({type: INPUT_EVENTS.MOVE_DOWN});
  cursor = mark();
  app.handleEvent({type: INPUT_EVENTS.SUBMIT});
  await delay(20);
  const failureFrames = frames.slice(cursor);

  // 新建会话：Home 跳到动作行，提交后清空当前视图且不加载任何历史会话。
  clickSessionTitle();
  await delay(20);
  app.handleEvent({type: INPUT_EVENTS.MOVE_HOME});
  cursor = mark();
  app.handleEvent({type: INPUT_EVENTS.SUBMIT});
  await delay(20);
  const newSessionFrames = frames.slice(cursor);

  process.stdout.write(JSON.stringify({
    duringTurn: {
      opened: duringTurn.some((frame) => frame.popoverKind === 'list-picker'),
      notice: duringTurn.map((frame) => frame.popoverText).filter(Boolean).at(-1) || null
    },
    idle: {
      opened: idleClick.some((frame) => frame.popoverKind === 'list-picker'),
      firstRow: idleClick.map((frame) => frame.popoverRows?.[0]).filter(Boolean).at(-1) || null,
      title: idleClick.map((frame) => frame.popoverTitle).filter(Boolean).at(-1) || null
    },
    submittedSessionId,
    submitClosed: !submitFrames.some((frame) => frame.popoverKind === 'list-picker'),
    failure: {
      loadedLast: loadedSessionIds.at(-1) || null,
      notice: failureFrames.map((frame) => frame.popoverText).filter(Boolean).at(-1) || null,
      closed: !failureFrames.some((frame) => frame.popoverKind === 'list-picker')
    },
    newSession: {
      clearCalls,
      closed: !newSessionFrames.some((frame) => frame.popoverKind === 'list-picker'),
      loadedLast: loadedSessionIds.at(-1) || null
    }
  }), () => process.exit(0));
})().catch((error) => {
  process.stderr.write(error.stack || String(error));
  process.exit(1);
});
