/**
 * main 级场景：fullscreen 按落盘布局恢复标签。
 *
 * 只替换终端与 renderer，标签装配、恢复计划、懒加载与会话归属都走真实实现；
 * journal 与布局文件都由真实 store 落在临时 HOME 里，因此断言的是磁盘事实而不是桩。
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = process.cwd();
const requireDist = (name) => require(path.join(root, 'dist', name));

Object.defineProperty(process.stdin, 'isTTY', {value: true, configurable: true});
Object.defineProperty(process.stdout, 'isTTY', {value: true, configurable: true});
requireDist('src/terminal/tty').setupTerminal = () => ({
  cleanup() {}, getSize: () => ({columns: 100, rows: 30}), setMouseTracking() {}, requestCursorPosition: () => false, writeSequence: () => false
});

const configPath = path.join(os.homedir(), '.echo', 'config.json');
fs.mkdirSync(path.dirname(configPath), {recursive: true});
fs.writeFileSync(configPath, JSON.stringify({
  ui: {renderMode: 'fullscreen', mouseControls: false, historyRenderLineLimit: 1000},
  updates: {checkOnStartup: false}
}));

// 两个真实 journal：标题由首条用户消息派生，因此「快照标题 → 会话标题」的切换可见。
const {createTranscriptStore} = requireDist('src/persistence/transcript-store');
const {createTabLayoutStore} = requireDist('src/persistence/tab-layout-store');
const transcriptStore = createTranscriptStore();
function createSession(text, createdAt) {
  return transcriptStore.createSession(root, {
    op: 'append_records',
    records: [{role: 'user', text, createdAt}]
  }, createdAt).sessionId;
}
const firstSessionId = createSession('会话 A 正文', '2026-11-20T10:00:00.000Z');
const secondSessionId = createSession('会话 B 正文', '2026-11-26T10:00:00.000Z');
const tabLayoutStore = createTabLayoutStore(transcriptStore);
tabLayoutStore.write({
  cwd: root,
  activeIndex: 0,
  entries: [
    {cwd: root, sessionId: firstSessionId, title: '会话 A 正文'},
    {cwd: root, sessionId: secondSessionId, title: '快照标题 B'}
  ]
});

// 观察会话载入时机：懒加载的意义就在「启动只重放活动标签」。
const {AppContext} = requireDist('src/app/state/app-context');
const realLoadTranscriptSession = AppContext.prototype.loadTranscriptSession;
const loadCalls = [];
AppContext.prototype.loadTranscriptSession = function observeLoad(sessionId) {
  loadCalls.push(sessionId);
  return realLoadTranscriptSession.call(this, sessionId);
};

let version = 0;
const frames = [];
function capture(kind, state = {}) {
  version += 1;
  const items = Array.isArray(state.tabBar?.items) ? state.tabBar.items : [];
  frames.push({
    kind,
    titles: items.map((item) => item.title),
    active: items.findIndex((item) => item.active),
    recordCount: Array.isArray(state.records) ? state.records.length : null,
    surfaceKind: state.commandSurface?.kind || null,
    surfaceBody: Array.isArray(state.commandSurface?.bodyLines) ? state.commandSurface.bodyLines : []
  });
  return {version, footerCursorRow: 0, footerCursorColumn: 0, footerTopStable: false, regions: []};
}

// 与真实 renderer 同一条契约：不可见时返回 null，因此装配期的重绘不会出现在 frames 里。
requireDist('src/render-fullscreen/app-renderer').createFullscreenAppRenderer = (_output, options = {}) => {
  const shouldPaint = options.shouldPaint || (() => true);
  const paint = (kind, state) => (shouldPaint() ? capture(kind, state) : null);

  return {
    syncMainTranscript() {},
    disposeHistory() {},
    clearFooter() {},
    render(state) { return paint('render', state); },
    renderDestructive(state) { return paint('destructive', state); },
    renderInitial(state) { return paint('initial', state); },
    renderRecords(state) { return paint('records', state); },
    scrollViewport() { return null; },
    scrollViewportToBottom() { return null; }
  };
};

const {createApp} = requireDist('src/app/main');
const {disabledObservation} = requireDist('src/observation/observation');
const {UserConfigContext} = requireDist('src/config/user-config-context');
const {INPUT_EVENTS} = requireDist('src/input/event-types');

const output = process.stdout.write.bind(process.stdout);
const exit = process.exit;
process.stdout.write = () => true;
process.exit = () => {};
const app = createApp(
  () => new Promise(() => {}),
  {bootstrap: async () => {}, close: async () => {}, getDiagnostics: () => [], listPrompts: () => [], listTools: () => [], reload: async () => {}},
  {emit() {}, updateConfig() {}},
  disabledObservation,
  {appendEvent: () => null, listDailyUsage: () => [], listModelUsage: () => []},
  new UserConfigContext()
);

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(predicate, message) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (predicate()) return;
    await delay(5);
  }
  throw new Error(message);
}
function submit(text) {
  app.handleEvent({type: INPUT_EVENTS.TEXT, value: text});
  void app.handleEvent({type: INPUT_EVENTS.SUBMIT});
}
/** 最新一次带标签栏的帧：标签栏每帧都由外壳现取，任何绘制都会带上它。 */
function lastTabFrame() {
  return frames.filter((frame) => frame.titles.length > 0).at(-1) || {titles: [], active: -1};
}
function lastSurfaceBody() {
  return frames.map((frame) => frame.surfaceBody).filter((body) => body.length > 0).at(-1) || [];
}

(async () => {
  app.start();
  await waitFor(() => frames.length > 0, '首帧未绘制');
  // 首帧在 MCP bootstrap 置为 initializing 之前就画完了，此刻提交会被拦住；
  // 等 bootstrap 落地再输入，否则 `/resume` 只会留在 composer 里。
  await delay(80);

  const firstFrame = frames[0];
  const startTitles = lastTabFrame().titles;
  const startActive = lastTabFrame().active;
  const loadedOnStart = [...loadCalls];

  // 待加载标签持有的会话不能被删除：删除入口必须拒绝，journal 保持原样。
  submit('/resume');
  await waitFor(() => frames.some((frame) => frame.surfaceKind === 'resume'), '/resume 未打开');
  app.handleEvent({type: INPUT_EVENTS.TEXT, value: 'd'});
  await delay(20);
  app.handleEvent({type: INPUT_EVENTS.SUBMIT});
  await delay(40);
  const deleteRefusal = lastSurfaceBody();
  const journalKept = fs.existsSync(transcriptStore.getSessionFilePath(root, secondSessionId));

  // 回到列表再提交：恢复入口命中待加载会话，只切焦点并在那个标签完成载入。
  app.handleEvent({type: INPUT_EVENTS.ESCAPE});
  await delay(20);
  const loadsBeforeClaim = loadCalls.length;
  app.handleEvent({type: INPUT_EVENTS.SUBMIT});
  await waitFor(() => lastTabFrame().active === 1, '恢复入口未切到待加载标签');
  await delay(20);

  const claimFrame = frames.filter((frame) => frame.kind === 'destructive').at(-1) || {recordCount: 0};
  const result = {
    startActive,
    startTitles,
    loadedOnStart,
    firstFrameKind: firstFrame?.kind || null,
    firstFrameRecords: firstFrame?.recordCount ?? 0,
    deleteRefusal,
    journalKept,
    activeAfterClaim: lastTabFrame().active,
    titlesAfterClaim: lastTabFrame().titles,
    claimLoads: loadCalls.slice(loadsBeforeClaim),
    claimFrameRecords: claimFrame.recordCount,
    sessions: {first: firstSessionId, second: secondSessionId}
  };

  app.exit();
  await delay(20);
  process.stdout.write = output;
  output(JSON.stringify(result), () => exit(0));
})().catch((error) => {
  process.stdout.write = output;
  process.stderr.write(error.stack || String(error));
  exit(1);
});
