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
const { displayWidth, stripAnsi } = requireDist('src/render/layout');

// 捕获真实运行时供关闭后的迟到通知验证，运行时本身及其装配不替换。
const sessionModule = requireDist('src/app/session-runtime');
const createSessionRuntime = sessionModule.createSessionRuntime;
const runtimes = [];
sessionModule.createSessionRuntime = (...args) => {
  const runtime = createSessionRuntime(...args);
  runtimes.push(runtime);
  return runtime;
};
const uiModule = requireDist('src/app/fullscreen/ui');
const createFullscreenUiComponents = uiModule.createFullscreenUiComponents;
const noticeControllers = [];
uiModule.createFullscreenUiComponents = (...args) => {
  const ui = createFullscreenUiComponents(...args);
  noticeControllers.push(ui.notices.sink);
  return ui;
};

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
const runAgent = (session, callbacks) => new Promise((resolve) => {
  turns.push({session, callbacks, resolve});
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

/** 读取真实 journal，验证跨标签瞬时反馈没有污染任何会话记录。 */
function readJournals(dir) {
  return fs.readdirSync(dir, {withFileTypes: true}).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return readJournals(full);
    return entry.name.endsWith('.jsonl') ? [fs.readFileSync(full, 'utf8')] : [];
  }).join('\n');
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

  // 活动标签的关闭按钮在槽位末尾：按当前标签栏换算出它的列，有草稿时先确认。
  const clickClose = () => {
    const bar = tabBar();
    click(1, displayWidth(bar.slice(0, bar.indexOf('×'))) + 1);
  };
  clickClose();
  await delay(30);
  const confirmVisible = screenText().includes('有未发送草稿') && screenText().includes('取消');

  // Esc 只取消确认，不落到 composer 触发中断。
  app.handleEvent({ type: INPUT_EVENTS.ESCAPE });
  await delay(30);
  const confirmDismissed = !screenText().includes('有未发送草稿');
  const stillOnSecond = screenText().includes('beta');

  // 关闭两个标签后仍应有一个空标签：应用不退出，焦点由新建的标签接管。
  const closeActive = async () => {
    clickClose();
    await delay(30);
    // 卡片贴在关闭按钮下方向左展开，按钮位置随卡片宽度变化：按显示列换算「关闭」所在列再点。
    const [buttonsRow, buttonsText] = [...screenRows().entries()]
      .find(([, text]) => text.includes('取消') && text.includes('关闭')) ?? [];
    click(buttonsRow, displayWidth(buttonsText.slice(0, buttonsText.indexOf('关闭'))) + 1);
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
  // 切走前产生的通知属于来源标签，不随标签切换转移。
  turns[0].callbacks.onProviderRetry({message: '前台原通知'});
  await delay(30);
  const foregroundNotice = screenText().includes('前台原通知');
  // 回到第一个标签：这一轮从此在后台运行。
  click(1, 10);
  await delay(50);

  // 第一个标签自己也跑一轮：两个标签同时占用各自的响应锁。
  type('delta');
  app.handleEvent({ type: INPUT_EVENTS.SUBMIT });
  await delay(30);
  const concurrentTurns = turns.length;
  const sourceRuntime = runtimes.at(-1);
  type('保留草稿');
  turns[0].callbacks.onProviderRetry({message: '后台重试通知'});
  await delay(30);
  const backgroundRetryScreen = screenText();
  const retryVisibleOnActive = backgroundRetryScreen.includes('「gamma」· 后台重试通知');
  const draftPreservedOnRetry = backgroundRetryScreen.includes('保留草稿');
  // 来源原有通知仍冻结；后台新通知不留在来源槽位，也不重复出现。
  click(1, 35);
  await delay(30);
  const sourceScreen = screenText();
  const oldNoticePreserved = sourceScreen.includes('前台原通知');
  const retryAbsentOnSource = !sourceScreen.includes('后台重试通知');
  click(1, 10);
  await delay(30);
  const retryPreservedOnTarget = screenText().includes('「gamma」· 后台重试通知');

  // 通用通知也经过同一边界，保留等级和说明，而不是仅特判 provider 重试。
  sourceRuntime.notifyNotice({level: 'error', text: '后台动作失败', detail: '原因详情'});
  await delay(30);
  const generalNoticeScreen = screenText();
  const generalNoticeVisible = generalNoticeScreen.includes('「gamma」· 后台动作失败') && generalNoticeScreen.includes('原因详情');
  const generalNoticeSnapshot = noticeControllers.map((controller) => controller.getView()?.snapshot).find((snapshot) => snapshot?.text.includes('后台动作失败'));

  // 使用真实后台任务管理器：非活动来源只给活动标签提示一次，不能在来源留下第二份。
  const manager = turns[0].session.backgroundTaskManager;
  const sessionId = sourceRuntime.appContext.transcriptContext.getCurrentSessionId();
  const task = await manager.start({command: 'true', cwd: process.cwd(), sessionId, shell: '/bin/bash', timeoutMs: null});
  if (!task.ok) throw new Error(`后台任务未启动：${task.message}`);
  // 可追溯错误走记录通道，即使来源在后台也只能写入来源会话。
  sourceRuntime.notifyBackgroundTaskRuntimeError('来源后台故障记录', sessionId);
  for (let attempt = 0; attempt < 100 && !screenText().includes('后台任务已完成'); attempt += 1) await delay(10);
  const backgroundTaskNotice = screenText().includes('后台任务已完成 · 「gamma」');
  click(1, 35);
  await delay(30);
  const backgroundTaskNotDuplicated = screenText().includes('前台原通知') && !screenText().includes('后台任务已完成');
  click(1, 10);
  await delay(30);

  // BTW 使用独立的 side turn，但瞬时通知仍应从所属标签走相同跨标签边界。
  click(1, 35);
  type('/btw 旁路问题');
  app.handleEvent({type: INPUT_EVENTS.SUBMIT});
  await delay(50);
  const btwStarted = turns.length === 3;
  click(1, 10);
  await delay(30);
  turns[2].callbacks.onProviderRetry({message: '旁路后台重试'});
  await delay(30);
  const btwRetryScreen = screenText();
  const btwRetryVisible = btwRetryScreen.includes('「gamma」· 旁路后台重试');
  const newerNoticeReplacedPrevious = !btwRetryScreen.includes('后台任务已完成');
  turns[2].callbacks.onComplete('btw-done');
  turns[2].resolve('btw-done');
  await delay(30);

  const approval = turns[0].callbacks.onToolApprovalRequest(
    {callId: 'call-approval-1', toolName: 'apply_patch', argumentsText: 'patch'}
  );
  let approvalSettled = false;
  Promise.resolve(approval).then(() => { approvalSettled = true; });
  await delay(160);
  const waitingNotice = [...screenRows().values()].find((text) => text.includes('等待你的确认')) || '';

  // 标签栏属于应用级：审批期间仍能切去后台标签查看面板，再切回而不决议审批。
  click(1, 35);
  await delay(50);
  const approvalVisibleOnReturn = screenText().includes('PERMISSION');
  click(1, 10);
  await delay(50);
  const approvalPreservedAfterSwitch = !approvalSettled;

  const question = turns[0].callbacks.onUserQuestionRequest(
    { callId: 'call-question-1', toolName: 'ask_user_questions', argumentsText: '{}' },
    { questions: [{ question: '继续?', options: [{ label: '确定' }] }] }
  );
  question.catch(() => {});
  await delay(160);

  // 活动标签自己的收尾不产生跨标签通知：用户正看着这一轮。
  turns[1].callbacks.onComplete('a-done');
  turns[1].resolve('a-done');
  await delay(160);
  const activeTabNotice = [...screenRows().values()].find((text) => text.includes('「delta」')) || '';

  turns[0].callbacks.onComplete('done');
  turns[0].resolve('done');
  await delay(160);
  const completedNotice = [...screenRows().values()].find((text) => text.includes('已完成')) || '';
  turns[0].callbacks.onProviderRetry({message: '失效的迟到通知'});
  await delay(30);
  const lateRetryIgnored = !screenText().includes('失效的迟到通知') && screenText().includes('已完成');
  const stillOnFirstTab = tabBar().includes('gamma') && !screenText().includes('▌ gamma');
  const transcriptContainsCrossTabNotice = /等待你的确认|已完成 · 「gamma」|后台任务已完成|前台原通知|后台重试通知|后台动作失败|旁路后台重试|失效的迟到通知/u.test(readJournals(os.homedir()));
  const sourceJournal = fs.readFileSync(sourceRuntime.appContext.transcriptContext.getCurrentSessionJournalPath(), 'utf8');
  const targetRuntime = runtimes.find((runtime) => runtime !== sourceRuntime && runtime.appContext.transcriptContext.getCurrentSessionJournalPath());
  const targetJournal = fs.readFileSync(targetRuntime.appContext.transcriptContext.getCurrentSessionJournalPath(), 'utf8');
  const errorStayedInSource = sourceJournal.includes('来源后台故障记录') && !targetJournal.includes('来源后台故障记录');

  // 真正关闭来源标签后，即使旧调用方继续发通知也不能污染当前标签。
  click(1, 35);
  await delay(30);
  app.handleEvent({type: INPUT_EVENTS.ESCAPE}); // 退出 BTW；不会中断已经结束的主回合。
  await delay(20);
  click(1, 50);
  await delay(30);
  const closedSource = !tabBar().includes('gamma');
  sourceRuntime.notifyNotice({level: 'error', text: '关闭后的迟到通知'});
  await delay(30);
  const closedSourceNoticeIgnored = !screenText().includes('关闭后的迟到通知');

  app.exit();
  await delay(20);
  const cleanup = { cleanups: terminal.cleanups, mouseMode: terminal.mouseMode };

  process.stdout.write = originalWrite;
  originalWrite(JSON.stringify({
    afterCreate,
    activeTabNotice,
    backgroundTaskNotice,
    backgroundTaskNotDuplicated,
    approvalPreservedAfterSwitch,
    approvalVisibleOnReturn,
    alphaHiddenOnSecond,
    alphaVisible,
    betaHiddenOnFirst,
    betaRestored,
    betaVisible,
    btwRetryVisible,
    btwStarted,
    closedSource,
    closedSourceNoticeIgnored,
    confirmDismissed,
    confirmVisible,
    concurrentTurns,
    cleanup,
    draftPreservedOnRetry,
    foregroundNotice,
    generalNoticeSnapshot,
    generalNoticeVisible,
    errorStayedInSource,
    lateRetryIgnored,
    newerNoticeReplacedPrevious,
    oldNoticePreserved,
    retryAbsentOnSource,
    retryPreservedOnTarget,
    retryVisibleOnActive,
    afterFirstClose,
    afterLastClose,
    journalsAfterCreate,
    mouseMode,
    completedNotice,
    singleTab,
    stillOnFirstTab,
    stillOnSecond,
    transcriptContainsCrossTabNotice,
    waitingNotice
  }), () => originalExit(0));
})().catch((error) => {
  process.stderr.write(error.stack || String(error));
  originalExit(1);
});
