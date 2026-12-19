/** fullscreen 真实装配：跨标签配置广播、活动审批旧帧与基础鼠标交互。 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const requireDist = (name) => require(path.join(process.cwd(), 'dist', name));

Object.defineProperty(process.stdin, 'isTTY', {value: true, configurable: true});
Object.defineProperty(process.stdout, 'isTTY', {value: true, configurable: true});
requireDist('src/terminal/tty').setupTerminal = () => ({
  cleanup() {}, getSize: () => ({columns: 100, rows: 30}), setMouseTracking() {}, requestCursorPosition: () => false, writeSequence: () => false
});

const configPath = path.join(os.homedir(), '.echo', 'config.json');
fs.mkdirSync(path.dirname(configPath), {recursive: true});
fs.writeFileSync(configPath, JSON.stringify({
  ui: {renderMode: 'fullscreen', mouseControls: true, historyRenderLineLimit: 1000},
  updates: {checkOnStartup: false}
}));

// 观察真实指针帧和配置广播结果，不改变它们的运行行为。
const {PointerRouter} = requireDist('src/app/pointer/pointer-router');
const updateFrame = PointerRouter.prototype.update;
let frame;
let publishedFrames = 0;
PointerRouter.prototype.update = function update(snapshot) {
  frame = snapshot;
  publishedFrames += 1;
  return updateFrame.call(this, snapshot);
};
const sessionModule = requireDist('src/app/session-runtime');
const createSessionRuntime = sessionModule.createSessionRuntime;
const changes = [];
let sessionCount = 0;
let activeSession;
sessionModule.createSessionRuntime = (...args) => {
  const runtime = createSessionRuntime(...args);
  const index = sessionCount++;
  const attachPointerHandlers = runtime.attachPointerHandlers;
  runtime.attachPointerHandlers = () => {
    activeSession = index;
    return attachPointerHandlers();
  };
  const applyConfigChange = runtime.applyConfigChange;
  runtime.applyConfigChange = (change) => {
    const result = applyConfigChange(change);
    changes.push({index, result});
    return result;
  };
  return runtime;
};

const {createApp} = requireDist('src/app/main');
const {disabledObservation} = requireDist('src/observation/observation');
const {UserConfigContext} = requireDist('src/config/user-config-context');
const {INPUT_EVENTS} = requireDist('src/input/event-types');
const userConfigContext = new UserConfigContext();
const turns = [];
const runAgent = (_session, callbacks) => new Promise((resolve) => turns.push({callbacks, resolve}));
const output = process.stdout.write.bind(process.stdout);
const exit = process.exit;
process.stdout.write = () => true;
process.exit = () => {};
const app = createApp(
  runAgent,
  {bootstrap: async () => {}, close: async () => {}, getDiagnostics: () => [], listPrompts: () => [], listTools: () => [], reload: async () => {}},
  {emit() {}, updateConfig() {}}, disabledObservation,
  {appendEvent: () => null, listDailyUsage: () => [], listModelUsage: () => []},
  userConfigContext
);

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(predicate, message) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (predicate()) return;
    await delay(5);
  }
  throw new Error(message);
}
function click(region, source = frame) {
  const row = region.space === 'footer' ? source.footerTopRow + region.rowStart : region.rowStart;
  app.handleEvent({type: INPUT_EVENTS.MOUSE, phase: 'down', row, column: region.columnStart, button: 'left', shift: false, alt: false, ctrl: false});
}
function submit(text) {
  app.handleEvent({type: INPUT_EVENTS.TEXT, value: text});
  // 故意不等待提交结果：审批所在的主回合要保持运行，直到下面显式结算。
  void app.handleEvent({type: INPUT_EVENTS.SUBMIT});
}

(async () => {
  app.start();
  await waitFor(() => frame?.regions.some((region) => region.target?.kind === 'tab' && region.target.action === 'new'), '标签栏未绘制');
  click(frame.regions.find((region) => region.target?.kind === 'tab' && region.target.action === 'new'));
  await waitFor(() => sessionCount === 2, '第二个标签未创建');
  click(frame.regions.find((region) => region.target?.kind === 'tab' && region.target.action === 'activate'));
  submit('主回合');
  await waitFor(() => turns.length === 1, '主回合未开始');
  submit('/btw ');
  const approval = turns[0].callbacks.onToolApprovalRequest({callId: 'approval', toolName: 'apply_patch', argumentsText: 'patch'});
  let decision;
  Promise.resolve(approval).then((result) => { decision = result; });
  await waitFor(() => frame?.regions.some((region) => region.owner === 'tool-approval' && region.target?.target?.kind === 'choice_option'), '审批区域未出现');
  const before = frame;
  const oldOption = before.regions.find((region) => region.owner === 'tool-approval' && region.target?.target?.kind === 'choice_option' && region.target.target.index === 0);
  if (!oldOption) throw new Error('未找到允许一次选项');
  const oldVersion = before.version;

  // 仅变更 inline 预算，活动与后台标签都不应发起重绘。
  userConfigContext.updateRoot((root) => {
    root.ui.historyRenderLineLimit = 0;
  });
  const budgetVersion = frame.version;

  userConfigContext.updateRoot((root) => {
    root.ui.mouseControls = false;
  });
  const after = frame;
  const afterVersion = after.version;
  const footerRegionsRemoved = !after.regions.some((region) => region.owner === 'tool-approval');
  const tabAndViewportRemain = after.regions.some((region) => region.owner === 'tab-bar')
    && after.regions.some((region) => region.owner === 'transcript-selection')
    && after.regions.some((region) => region.owner === 'viewport');
  click(oldOption, before);
  await new Promise((resolve) => setImmediate(resolve));
  const decisionAfterStaleClick = decision?.kind || 'pending';

  // 标签条带不受鼠标设置约束：审批保持挂起，切到另一个标签再回来。
  const tabs = frame.regions.filter((region) => region.target?.kind === 'tab' && region.target.action === 'activate');
  click(tabs[1]);
  const switchedAway = activeSession === 1;
  click(frame.regions.find((region) => region.target?.kind === 'tab' && region.target.action === 'activate'));
  const switchedBack = activeSession === 0 && decision === undefined;

  app.handleEvent({type: INPUT_EVENTS.ESCAPE});
  await waitFor(() => decision !== undefined, '审批未按 Esc 结束');
  const finalDecision = decision.kind;
  app.handleEvent({type: INPUT_EVENTS.ESCAPE}); // 关闭 BTW，恢复主会话。
  turns[0].callbacks.onComplete('done');
  turns[0].resolve('done');
  await delay(20);
  const framesBeforeRecovery = publishedFrames;
  userConfigContext.updateRoot((root) => {
    root.ui.mouseControls = true;
    root.ui.showReasoningSummary = false;
  });
  const activeRecoveryFrames = publishedFrames - framesBeforeRecovery;
  app.exit();
  await delay(10);
  process.stdout.write = output;
  output(JSON.stringify({sessionCount, changes, oldVersion, budgetVersion, afterVersion, footerRegionsRemoved, tabAndViewportRemain, decisionAfterStaleClick, switchedAway, switchedBack, finalDecision, activeRecoveryFrames}), () => exit(0));
})().catch((error) => {
  process.stdout.write = output;
  process.stderr.write(error.stack || String(error));
  exit(1);
});
