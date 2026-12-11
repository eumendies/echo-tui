/**
 * main 级场景：标签悬停预览。
 *
 * 只替换终端边界；标签注册表、指针路由、输入仲裁与整帧绘制都走真实装配，
 * 因此断言的是「悬停真的把另一个标签的会话画在了屏幕上」，而不是某个渲染函数的返回值。
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = process.cwd();
const requireDist = (relative) => require(path.join(root, 'dist', relative));

const COLUMNS = 60;
const ROWS = 12;

Object.defineProperty(process.stdin, 'isTTY', { value: true, configurable: true });
Object.defineProperty(process.stdout, 'isTTY', { value: true, configurable: true });

const terminal = {
  cleanups: 0,
  mouseMode: 'off',
  cleanup() { this.cleanups += 1; },
  getSize() { return { columns: COLUMNS, rows: ROWS }; },
  setMouseTracking(mode) { this.mouseMode = mode; },
  requestCursorPosition() { return false; },
  writeSequence() { return false; }
};
requireDist('src/terminal/tty').setupTerminal = () => terminal;

const configPath = path.join(os.homedir(), '.echo', 'config.json');
fs.mkdirSync(path.dirname(configPath), { recursive: true });
fs.writeFileSync(configPath, JSON.stringify({ ui: { renderMode: 'fullscreen' } }), 'utf8');

const { createApp } = requireDist('src/app/main');
const { disabledObservation } = requireDist('src/observation/observation');
const { UserConfigContext } = requireDist('src/config/user-config-context');
const { INPUT_EVENTS } = requireDist('src/input/event-types');

const writes = [];
const originalWrite = process.stdout.write.bind(process.stdout);
const originalExit = process.exit;
process.exit = () => {};
process.stdout.write = (chunk) => {
  writes.push(String(chunk));
  return true;
};

// 可手动收尾的 agent：场景需要在标签之间安排「谁已经产出记录」。
const turns = [];
const runAgent = (_session, callbacks) => new Promise((resolve) => {
  turns.push({ callbacks, resolve });
});

const app = createApp(
  runAgent,
  {
    bootstrap: async () => {},
    close: async () => {},
    getDiagnostics: () => [],
    getPrompt: async () => ({ messages: [] }),
    listPrompts: () => [],
    listTools: () => [],
    reload: async () => {}
  },
  { emit() {}, updateConfig() {} },
  disabledObservation,
  { appendEvent: () => null, listDailyUsage: () => [], listModelUsage: () => [] },
  new UserConfigContext()
);

/** 按绝对定位重放写入：整帧绘制只重写变化行，因此累积映射等价于屏幕内容。 */
function screenRows() {
  const rows = new Map();

  for (const [, row, text] of writes.join('').matchAll(/\x1b\[(\d+);1H\x1b\[0m(.*?)\x1b\[K/gu)) {
    rows.set(Number(row), requireDist('src/render/layout').stripAnsi(text).trimEnd());
  }

  return rows;
}

const screenText = () => [...screenRows().values()].join('\n');
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const click = (column) => app.handleEvent({
  type: INPUT_EVENTS.MOUSE, phase: 'down', row: 1, column, button: 'left', shift: false, alt: false, ctrl: false
});
const hover = (row, column) => app.handleEvent({
  type: INPUT_EVENTS.MOUSE, phase: 'move', row, column, button: 'none', shift: false, alt: false, ctrl: false
});
const type = (value) => app.handleEvent({ type: INPUT_EVENTS.TEXT, value });

async function completeTurn(text) {
  const turn = turns[turns.length - 1];
  turn.callbacks.onComplete(text);
  turn.resolve(text);
  await delay(40);
}

/** 预览所在的行：出现回复文本的那一行在标签栏（第 1 行）之下。 */
function previewRow() {
  for (const [row, text] of screenRows()) {
    if (row > 1 && text.includes('alpha-a1')) return row;
  }

  return 0;
}

(async () => {
  app.start();
  await delay(60);

  // 第一个标签：一轮完整的会话，留下用户与助手记录。
  type('alpha-q1');
  app.handleEvent({ type: INPUT_EVENTS.SUBMIT });
  await delay(30);
  await completeTurn('alpha-a1');

  // 第二个标签成为活动标签，屏幕主体换成它的会话。
  click(29);
  await delay(40);
  type('beta-q1');
  app.handleEvent({ type: INPUT_EVENTS.SUBMIT });
  await delay(30);
  await completeTurn('beta-a1');
  const betaOnScreen = screenText().includes('beta-a1');
  const alphaOffScreen = !screenText().includes('alpha-a1');

  // 悬停第一个标签：预览把另一个标签的会话画在标签栏下方，活动标签保持不变。
  hover(1, 10);
  await delay(60);
  const previewVisible = screenText().includes('alpha-a1');
  const previewBelowTabBar = previewRow() > 1;
  const tabBarKeepsActive = screenRows().get(1).includes('beta-q1');

  // 指针离开标签栏：预览消失，原来的会话完整回来。
  hover(6, 5);
  await delay(60);
  const clearedOnLeave = !screenText().includes('alpha-a1') && screenText().includes('beta-a1');

  // 悬停活动标签不预览自己。
  hover(1, 30);
  await delay(60);
  const activeTabHasNoPreview = !screenText().includes('alpha-a1');

  // 再悬停目标标签：重新取快照。期间目标标签在后台新增的记录会进入新快照。
  hover(1, 10);
  await delay(60);
  const previewRestored = screenText().includes('alpha-a1');

  const mouseMode = terminal.mouseMode;
  app.exit();
  await delay(20);
  const cleanups = terminal.cleanups;

  process.stdout.write = originalWrite;
  originalWrite(JSON.stringify({
    activeTabHasNoPreview,
    alphaOffScreen,
    betaOnScreen,
    cleanups,
    mouseMode,
    previewBelowTabBar,
    previewRestored,
    previewVisible,
    clearedOnLeave,
    tabBarKeepsActive
  }), () => originalExit(0));
})().catch((error) => {
  process.stderr.write(error.stack || String(error));
  originalExit(1);
});
