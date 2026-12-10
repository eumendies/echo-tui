/** fullscreen 实际外壳：验证所有标签共享更新控制器和全局空闲门控。 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const requireDist = (name) => require(path.join(process.cwd(), 'dist', name));

Object.defineProperty(process.stdin, 'isTTY', {value: true, configurable: true});
Object.defineProperty(process.stdout, 'isTTY', {value: true, configurable: true});
requireDist('src/terminal/tty').setupTerminal = () => ({
  cleanup() {}, getSize: () => ({columns: 60, rows: 12}), setMouseTracking() {}, requestCursorPosition: () => false, writeSequence: () => false
});

const configPath = path.join(os.homedir(), '.echo', 'config.json');
fs.mkdirSync(path.dirname(configPath), {recursive: true});
fs.writeFileSync(configPath, JSON.stringify({ui: {renderMode: 'fullscreen'}}));

const updateModule = requireDist('src/app/ui-controller/auto-update-controller');
const Original = updateModule.AutoUpdateController;
const instances = [];
updateModule.AutoUpdateController = class extends Original {
  constructor(options) {
    super(options);
    instances.push(this);
  }
};
const {createApp} = requireDist('src/app/main');
const {disabledObservation} = requireDist('src/observation/observation');
const {UserConfigContext} = requireDist('src/config/user-config-context');
const {INPUT_EVENTS} = requireDist('src/input/event-types');
const originalWrite = process.stdout.write.bind(process.stdout);
const originalExit = process.exit;
process.stdout.write = () => true;
process.exit = () => {};
let releaseCheck;
const check = new Promise((resolve) => { releaseCheck = resolve; });
const app = createApp(
  async () => {},
  {bootstrap: async () => {}, close: async () => {}, getDiagnostics: () => [], listPrompts: () => [], listTools: () => [], reload: async () => {}},
  {emit() {}, updateConfig() {}}, disabledObservation,
  {appendEvent: () => null, listDailyUsage: () => [], listModelUsage: () => []},
  new UserConfigContext(), {checkUpdate: () => check, applyUpdate: async () => 0}
);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const click = (column) => app.handleEvent({type: INPUT_EVENTS.MOUSE, phase: 'down', row: 1, column, button: 'left', shift: false, alt: false, ctrl: false});

(async () => {
  app.start();
  await wait(80);
  click(30); // 第二个标签。
  await wait(50);
  app.handleEvent({type: INPUT_EVENTS.TEXT, value: 'x'});
  click(10); // 草稿留在后台标签。
  releaseCheck({status: 'available', currentVersion: '1.2.5', latestVersion: '1.4.5'});
  await wait(1400);
  const blockedByBackground = !instances[0].isActive();

  click(35);
  app.handleEvent({type: INPUT_EVENTS.BACKSPACE});
  click(10);
  await wait(1400);
  const shownWhenIdle = instances[0].isActive() && instances[0].getView()?.title === '更新可用';
  click(35);
  await wait(80);
  const retainedAfterSwitch = instances[0].isActive() && instances[0].getView()?.title === '更新可用';
  const instanceCount = instances.length;
  app.exit();
  await wait(30);
  process.stdout.write = originalWrite;
  originalWrite(JSON.stringify({blockedByBackground, shownWhenIdle, retainedAfterSwitch, instanceCount}), () => originalExit(0));
})().catch((error) => {
  process.stderr.write(error.stack || String(error));
  originalExit(1);
});
