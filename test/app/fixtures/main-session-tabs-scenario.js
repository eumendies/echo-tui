/**
 * main 级场景：多标签的创建、切换、草稿隔离与关闭确认。
 *
 * 只替换终端边界：fullscreen 绘制器、标签注册表、指针路由与输入仲裁都走真实装配，
 * 因此断言的是「点击标签栏真的换了视图与输入目标」，而不是某个控制器的返回值。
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
  requestCursorPosition() { return false; }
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

// 可手动收尾的 agent：场景需要让第二个标签在后台跑完一轮，再观察跨标签反馈。
const turns = [];
const runAgent = (_session, callbacks) => new Promise((resolve) => {
  turns.push({callbacks, resolve});
});

const app = createApp(
  runAgent,
  { bootstrap: async () => {}, close: async () => {}, getDiagnostics: () => [], getPrompt: async () => ({ messages: [] }), listPrompts: () => [], listTools: () => [], reload: async () => {} },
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

/** 统计已落盘的会话 journal：空白标签不应创建任何文件。 */
function countJournals(dir) {
  let total = 0;

  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += countJournals(full);
    else if (entry.name.endsWith('.jsonl')) total += 1;
  }

  return total;
}

(async () => {
  app.start();
  await delay(50);
  const singleTab = tabBar();

  // 60 列：一个 26 列槽位 + 新建入口（29..31）+ 溢出入口（32..34）。
  click(1, 30);
  await delay(30);
  const afterCreate = tabBar();
  // 标签栏可点区域足以开启移动追踪；退出清理会关掉鼠标模式，因此在这里取样。
  const mouseMode = terminal.mouseMode;
  const journalsAfterCreate = countJournals(os.homedir());

  type('beta');
  await delay(20);
  const betaVisible = screenText().includes('beta');

  // 点击第一个标签：焦点与输入目标一起切走，草稿留在各自的标签里。
  click(1, 10);
  await delay(30);
  const betaHiddenOnFirst = !screenText().includes('beta');

  type('alpha');
  await delay(20);
  const alphaVisible = screenText().includes('alpha');

  click(1, 35);
  await delay(30);
  const betaRestored = screenText().includes('beta');
  const alphaHiddenOnSecond = !screenText().includes('alpha');

  // 活动标签的关闭按钮在槽位末尾：有草稿时先确认。
  click(1, 50);
  await delay(30);
  const confirmVisible = screenText().includes('关闭「新会话 2」？') && screenText().includes('有未发送草稿');

  // Esc 只取消确认，不落到 composer 触发中断。
  app.handleEvent({ type: INPUT_EVENTS.ESCAPE });
  await delay(30);
  const confirmDismissed = !screenText().includes('关闭「');
  const stillOnSecond = screenText().includes('beta');

  // 关闭两个标签后仍应有一个空标签：应用不退出，焦点由新建的标签接管。
  const closeActive = async () => {
    click(1, 50);
    await delay(30);
    const buttonsRow = [...screenRows().entries()].find(([, text]) => text.includes('取消') && text.includes('关闭'))?.[0];
    click(buttonsRow, 10);
    await delay(30);
  };
  await closeActive();
  const afterFirstClose = tabBar();
  await closeActive();
  const afterLastClose = tabBar();

  // 非活动标签的一轮工作：等待确认与完成各应产生一条带标签标题的瞬时通知。
  click(1, 30);
  await delay(30);
  type('gamma');
  app.handleEvent({ type: INPUT_EVENTS.SUBMIT });
  await delay(30);
  // 回到第一个标签：这一轮从此在后台运行。
  click(1, 10);
  await delay(50);

  // 第一个标签自己也跑一轮：两个标签同时占用各自的响应锁。
  type('delta');
  app.handleEvent({ type: INPUT_EVENTS.SUBMIT });
  await delay(30);
  const concurrentTurns = turns.length;

  const question = turns[0].callbacks.onUserQuestionRequest(
    { callId: 'call-question-1', toolName: 'ask_user_questions', argumentsText: '{}' },
    { questions: [{ question: '继续?', options: [{ label: '确定' }] }] }
  );
  question.catch(() => {});
  await delay(160);
  const waitingNotice = [...screenRows().values()].find((text) => text.includes('等待你的确认')) || '';

  // 活动标签自己的收尾不产生跨标签通知：用户正看着这一轮。
  turns[1].callbacks.onComplete('a-done');
  turns[1].resolve('a-done');
  await delay(160);
  const activeTabNotice = [...screenRows().values()].find((text) => text.includes('「delta」')) || '';

  turns[0].callbacks.onComplete('done');
  turns[0].resolve('done');
  await delay(160);
  const completedNotice = [...screenRows().values()].find((text) => text.includes('已完成')) || '';
  const stillOnFirstTab = tabBar().includes('gamma') && !screenText().includes('› gamma');

  app.exit();
  await delay(20);
  const cleanup = { cleanups: terminal.cleanups, mouseMode: terminal.mouseMode };

  process.stdout.write = originalWrite;
  originalWrite(JSON.stringify({
    afterCreate,
    activeTabNotice,
    alphaHiddenOnSecond,
    alphaVisible,
    betaHiddenOnFirst,
    betaRestored,
    betaVisible,
    confirmDismissed,
    confirmVisible,
    concurrentTurns,
    cleanup,
    afterFirstClose,
    afterLastClose,
    journalsAfterCreate,
    mouseMode,
    completedNotice,
    singleTab,
    stillOnFirstTab,
    stillOnSecond,
    waitingNotice
  }), () => originalExit(0));
})().catch((error) => {
  process.stderr.write(error.stack || String(error));
  originalExit(1);
});
