/**
 * inline 纯界面路径的逐字节基线。
 *
 * 只驱动不依赖模型与计时的路径：banner 之后的每一帧都由固定宽度、固定工作目录与固定
 * 输入决定，因此可以直接比对接管的字节序列，用于确认外壳与渲染契约拆分没有改动
 * inline 的终端输出。工作目录由调用方给出，使 banner 之外的状态行项目名保持稳定。
 */
const fs = require('node:fs');
const path = require('node:path');

const root = process.cwd();
process.chdir(process.argv[2]);

const terminal = {
  cleanup() {},
  getSize() { return {columns: 80, rows: 24}; },
  requestCursorPosition() { return false; },
  writeSequence() { return false; },
  setMouseTracking() {}
};
require(path.join(root, 'dist/src/terminal/tty')).setupTerminal = () => terminal;

const writes = [];
const originalExit = process.exit;
const originalWrite = process.stdout.write.bind(process.stdout);
process.exit = () => {};
process.stdout.write = (chunk) => {
  writes.push(String(chunk));
  return true;
};

const {createApp} = require(path.join(root, 'dist/src/app/main'));
const {disabledObservation} = require(path.join(root, 'dist/src/observation/observation'));
const {UserConfigContext} = require(path.join(root, 'dist/src/config/user-config-context'));
const {INPUT_EVENTS} = require(path.join(root, 'dist/src/input/event-types'));

const configPath = path.join(process.env.HOME, '.echo', 'config.json');
fs.mkdirSync(path.dirname(configPath), {recursive: true});
fs.writeFileSync(configPath, '{}', 'utf8');

const app = createApp(
  async () => {},
  {bootstrap: async () => {}, close: async () => {}, getDiagnostics: () => [], getPrompt: async () => ({messages: []}), listPrompts: () => [], listTools: () => [], reload: async () => {}},
  {emit() {}, updateConfig() {}},
  disabledObservation,
  {appendEvent: () => null, listDailyUsage: () => [], listModelUsage: () => []},
  new UserConfigContext(),
  // 更新检查属于启动期外部依赖，这里固定为"无需提示"，保证计时器不会引入额外写入。
  {checkUpdate: async () => ({status: 'none', reason: 'config-disabled'})}
);

const settle = () => new Promise((resolve) => setImmediate(resolve));

(async () => {
  app.start();
  await settle();
  app.handleEvent({type: INPUT_EVENTS.TEXT, value: '/help'});
  await settle();
  app.handleEvent({type: INPUT_EVENTS.SUBMIT});
  await settle();
  app.handleEvent({type: INPUT_EVENTS.ESCAPE});
  await settle();
  app.exit();
  await new Promise((resolve) => setTimeout(resolve, 0));

  process.stdout.write = originalWrite;
  // banner 含工作目录、Node 版本与应用版本，不属于本次基线；其后的每一帧都是确定的。
  originalWrite(JSON.stringify({writes: writes.slice(1)}), () => originalExit(0));
})().catch((error) => {
  process.stderr.write(error.stack || String(error));
  originalExit(1);
});
