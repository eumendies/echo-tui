/**
 * main 级场景：fullscreen 的指针命中与 Esc 语义。
 *
 * 只替换终端与 renderer，浮层、选区、视口与输入仲裁都走真实装配，因此断言的是
 * 「视口新帧立即用于命中」「边缘自动滚动随选区起停」「通知被接管时隐藏」这三条接线。
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = process.cwd();
const requireDist = (relative) => require(path.join(root, 'dist', relative));

Object.defineProperty(process.stdin, 'isTTY', {value: true, configurable: true});
Object.defineProperty(process.stdout, 'isTTY', {value: true, configurable: true});

const terminal = {
  cleanup() {},
  getSize() { return {columns: 80, rows: 24}; },
  requestCursorPosition() { return false; },
  writeSequence() { return false; },
  setMouseTracking() {}
};
requireDist('src/terminal/tty').setupTerminal = () => terminal;

const COMBO = {row: 5, column: 3};
const SCROLL_BOTTOM_COLUMN = 55;
const SESSION_TITLE_COLUMN = 5;
const FOOTER_TOP_ROW = 20;

let version = 0;
const scrolls = [];
const scrollSteps = [];
let scrollToBottomCount = 0;
let popoverOptions = null;
const popoverSeen = [];
const selection = {active: false, cleared: 0, ended: 0, edge: null};

function buildFrame(kind) {
  version += 1;
  const regions = [
    // 会话窗口：拖选与滚轮各自一个 owner。
    {kind: 'click', space: 'screen', owner: 'transcript-selection', target: {kind: 'transcript', action: 'select'}, rowStart: 1, rowEnd: 10, columnStart: 1, columnEnd: 80},
    {kind: 'wheel', space: 'screen', owner: 'viewport', target: {pane: 'transcript'}, rowStart: 1, rowEnd: 10, columnStart: 1, columnEnd: 80},
    // footer 状态行的会话标题：一直可点。
    {kind: 'click', space: 'footer', owner: 'composer', target: {kind: 'composer', control: 'session'}, rowStart: 0, rowEnd: 0, columnStart: 1, columnEnd: 20, hover: 'highlight'}
  ];

  // 「回到底部」控件只出现在滚动产生的新帧里：命中必须使用最新帧。
  if (kind === 'scroll') {
    regions.push({kind: 'click', space: 'footer', owner: 'composer', target: {kind: 'composer', control: 'scroll_bottom'}, rowStart: 0, rowEnd: 0, columnStart: 50, columnEnd: 70, hover: 'highlight'});
  }

  return {version, footerCursorRow: 0, footerCursorColumn: 0, footerTopStable: false, footerTopRow: FOOTER_TOP_ROW, regions};
}

function record() {
  popoverSeen.push(popoverOptions?.getActivePopover?.() || null);
}

requireDist('src/render-fullscreen/app-renderer').createFullscreenAppRenderer = (_output, options) => {
  popoverOptions = options;
  return {
    syncMainTranscript() {},
    disposeHistory() {},
    clearFooter() {},
    renderInitial() { record(); return buildFrame('initial'); },
    render() { record(); return buildFrame('render'); },
    renderRecords() { record(); return buildFrame('records'); },
    renderDestructive() { record(); return buildFrame('destructive'); },
    scrollViewport(direction, step) {
      scrolls.push(direction);
      scrollSteps.push(step);
      return buildFrame('scroll');
    },
    scrollViewportToBottom() {
      scrollToBottomCount += 1;
      return buildFrame('bottom');
    },
    selection: {
      beginSelection() { selection.active = true; },
      updateSelection() { return selection.edge; },
      endSelection() { selection.ended += 1; selection.active = false; return null; },
      clearSelection() { selection.cleared += 1; selection.active = false; },
      hasSelection() { return selection.active; }
    }
  };
};

const {createApp} = requireDist('src/app/main');
const {disabledObservation} = requireDist('src/observation/observation');
const {UserConfigContext} = requireDist('src/config/user-config-context');
const {INPUT_EVENTS} = requireDist('src/input/event-types');

const configPath = path.join(os.homedir(), '.echo', 'config.json');
fs.mkdirSync(path.dirname(configPath), {recursive: true});
fs.writeFileSync(configPath, JSON.stringify({ui: {mouseControls: true, renderMode: 'fullscreen'}}));

const turns = [];
function runAgent(session, callbacks) {
  return new Promise((resolve) => {
    turns.push({
      abortSignal: session.abortSignal,
      callbacks,
      finish(text) {
        callbacks.onComplete(text);
        resolve(text);
      }
    });
  });
}

const app = createApp(
  runAgent,
  {bootstrap: async () => {}, close: async () => {}, getDiagnostics: () => [], getPrompt: async () => ({messages: []}), listPrompts: () => [], listTools: () => [], reload: async () => {}},
  {emit() {}, updateConfig() {}},
  disabledObservation,
  {appendEvent: () => null, listDailyUsage: () => [], listModelUsage: () => []},
  new UserConfigContext()
);

const originalWrite = process.stdout.write.bind(process.stdout);
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(predicate, message) {
  for (let attempt = 0; attempt < 400; attempt += 1) {
    if (predicate()) return;
    await delay(5);
  }
  throw new Error(message);
}

function mouse(phase, row, column) {
  app.handleEvent({type: INPUT_EVENTS.MOUSE, phase, row, column, button: 'left', shift: false, alt: false, ctrl: false});
}

function wheel(row, column, direction) {
  app.handleEvent({type: INPUT_EVENTS.MOUSE_WHEEL, row, column, direction});
}

function noticeText() {
  return popoverSeen.map((popover) => popover?.snapshot?.text).filter(Boolean).at(-1) || null;
}

(async () => {
  app.start();
  await delay(50);
  app.handleEvent({type: INPUT_EVENTS.TEXT, value: 'hello'});
  app.handleEvent({type: INPUT_EVENTS.SUBMIT});
  await waitFor(() => turns.length === 1, 'assistant turn did not start');

  // 视口滚动前的「回到底部」位置还没有该控件区域：这一下必须无效。
  mouse('down', FOOTER_TOP_ROW, SCROLL_BOTTOM_COLUMN);
  const scrollToBottomBeforeScroll = scrollToBottomCount;

  // 滚轮改变视口：新帧随共享发布路径进入路由，下一次点击按新帧命中。
  wheel(COMBO.row, COMBO.column, 'up');
  const scrollsAfterWheel = scrolls.length;
  mouse('down', FOOTER_TOP_ROW, SCROLL_BOTTOM_COLUMN);
  const scrollToBottomAfterScroll = scrollToBottomCount;

  // 拖出窗口顶部：边界自动滚动单行起表。
  selection.edge = 'up';
  mouse('down', COMBO.row, COMBO.column);
  mouse('move', 1, COMBO.column);
  await delay(130);
  const autoscrollBeforeEscape = scrolls.length;
  const autoscrollSteps = scrollSteps.filter((step) => step === 1).length;

  // Esc 只清选区并停表：不产生新的滚动，也不中断正在执行的 turn。
  app.handleEvent({type: INPUT_EVENTS.ESCAPE});
  const selectionCleared = selection.cleared;
  const turnInterruptedAfterEscape = turns[0].abortSignal.aborted;
  await delay(130);
  const autoscrollAfterEscape = scrolls.length - autoscrollBeforeEscape;
  mouse('up', 1, COMBO.column);

  // 运行中点击会话标题只发提示，不打开浮层。
  mouse('down', FOOTER_TOP_ROW, SESSION_TITLE_COLUMN);
  await waitFor(() => noticeText() !== null, 'busy session click did not notify');
  const noticeDuringTurn = noticeText();

  // 提问 modal 接管输入：瞬时通知隐藏，命中旧区域的点击也不能打开会话浮层。
  const question = turns[0].callbacks.onUserQuestionRequest(
    {callId: 'call-question-1', toolName: 'ask_user_questions', argumentsText: '{}'},
    {questions: [{question: '继续?', options: [{label: '确定'}]}]}
  );
  await waitFor(
    () => popoverOptions?.getActivePopover?.() === null && popoverSeen.length > 0 && popoverSeen.at(-1) === null,
    'notice did not hide behind the question surface'
  );
  mouse('down', FOOTER_TOP_ROW, SESSION_TITLE_COLUMN);

  // 关闭提问后通知按剩余时长重新出现。
  app.handleEvent({type: INPUT_EVENTS.ESCAPE});
  await question.catch(() => {});
  await waitFor(() => noticeText() === noticeDuringTurn, 'notice did not reappear after the question closed');

  turns[0].finish('done');
  originalWrite(JSON.stringify({
    autoscrollAfterEscape,
    autoscrollBeforeEscape,
    autoscrollSteps,
    noticeDuringTurn,
    noticeReappeared: noticeText() === noticeDuringTurn,
    scrollToBottomAfterScroll,
    scrollToBottomBeforeScroll,
    scrollsAfterWheel,
    selectionCleared,
    turnInterruptedAfterEscape
  }), () => process.exit(0));
})().catch((error) => {
  process.stderr.write(error.stack || String(error));
  process.exit(1);
});
