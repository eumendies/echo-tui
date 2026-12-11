/**
 * main 级场景：MCP 整体初始化失败后，新建标签仍可提交、可切模式。
 *
 * `bootstrap()` 整体拒绝（配置读取失败这类）与单个 server 失败不同：前者没有诊断，
 * 只有一条失败事实。阶段必须表达「已结束」，否则新标签会停在初始化中，
 * Enter 提交与 Tab 切模式都被静默拦住。本场景只替换终端与 MCP 边界，其余走真实装配。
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
  cleanup() { this.cleanups += 1; },
  getSize() { return { columns: COLUMNS, rows: ROWS }; },
  setMouseTracking() {},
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
const { stripAnsi } = requireDist('src/render/layout');

const writes = [];
const originalWrite = process.stdout.write.bind(process.stdout);
const originalExit = process.exit;
process.exit = () => {};
process.stdout.write = (chunk) => {
  writes.push(String(chunk));
  return true;
};

// 只记录轮次是否真的开始：提交被拦住时这里保持为空。
const turns = [];
const runAgent = (_session, callbacks) => new Promise((resolve) => {
  turns.push({ callbacks, resolve });
});

const app = createApp(
  runAgent,
  {
    // 整体拒绝：不是单个 server 的诊断，而是配置层直接失败。
    bootstrap: async () => { throw new Error('mcp config unreadable'); },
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
    rows.set(Number(row), stripAnsi(text).trimEnd());
  }

  return rows;
}

const screenText = () => [...screenRows().values()].join('\n');
const tabBar = () => screenRows().get(1) || '';
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const click = (row, column) => app.handleEvent({
  type: INPUT_EVENTS.MOUSE, phase: 'down', row, column, button: 'left', shift: false, alt: false, ctrl: false
});
const type = (value) => app.handleEvent({ type: INPUT_EVENTS.TEXT, value });

(async () => {
  app.start();
  await delay(80);

  // 失败事实落在启动标签上：失败提示接管 footer。
  const failureShown = screenText().includes('MCP initialization');
  const startupTab = tabBar();

  // 新建标签：它必须继承「已结束（失败）」这条事实，提示同样可见。
  click(1, 30);
  await delay(50);
  const newTabFailureShown = screenText().includes('MCP initialization');
  const newTabCreated = tabBar() !== startupTab;

  // Esc 只关掉失败提示，不触发中断；footer 交还后状态行才露出真实的 bootstrap 阶段。
  app.handleEvent({ type: INPUT_EVENTS.ESCAPE });
  await delay(30);
  const newTabInitializing = screenText().includes('initializing MCP');

  app.handleEvent({ type: INPUT_EVENTS.TAB });
  await delay(30);
  const modeSwitched = screenText().includes('PLAN');

  // Enter 提交：初始化中会被静默吞掉，一轮都不会开始。
  type('after-failure');
  app.handleEvent({ type: INPUT_EVENTS.SUBMIT });
  await delay(80);
  const turnStarted = turns.length;

  app.exit();
  await delay(30);

  process.stdout.write = originalWrite;
  originalWrite(JSON.stringify({
    failureShown,
    modeSwitched,
    newTabCreated,
    newTabFailureShown,
    newTabInitializing,
    turnStarted
  }), () => originalExit(0));
})().catch((error) => {
  process.stderr.write(error.stack || String(error));
  originalExit(1);
});
