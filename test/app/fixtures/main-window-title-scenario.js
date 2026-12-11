/**
 * 终端标题接线场景：收集外壳投递给终端的零宽序列，验证启动与退出各写一次标题。
 *
 * 标题写入有 250ms 合并窗口，因此这里显式等待，再比对收集到的序列。
 */
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const root = process.cwd();
const sequences = [];
const terminal = {
  cleanup() {},
  getSize() {
    return {columns: 80, rows: 24};
  },
  requestCursorPosition() {
    return false;
  },
  setMouseTracking() {},
  writeSequence(sequence) {
    sequences.push(sequence);
    return true;
  }
};
require(path.join(root, 'dist/src/terminal/tty')).setupTerminal = () => terminal;

const {createApp} = require(path.join(root, 'dist/src/app/main'));
const {disabledObservation} = require(path.join(root, 'dist/src/observation/observation'));
const {UserConfigContext} = require(path.join(root, 'dist/src/config/user-config-context'));

// 渲染器直接写 stdout：先把输出接管，避免终端帧字节混进最终 JSON。
const writes = [];
const originalExit = process.exit;
const originalWrite = process.stdout.write.bind(process.stdout);
process.exit = () => {};
process.stdout.write = (chunk) => {
  writes.push(String(chunk));
  return true;
};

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
  {checkUpdate: async () => ({status: 'none', reason: 'config-disabled'})}
);

const settle = () => new Promise((resolve) => setImmediate(resolve));

(async () => {
  app.start();
  await settle();
  // 等过合并窗口，启动标题才会真正写出。
  await new Promise((resolve) => setTimeout(resolve, 300));
  const afterStart = sequences.slice();
  app.exit();
  await new Promise((resolve) => setTimeout(resolve, 150));

  process.stdout.write = originalWrite;
  originalWrite(JSON.stringify({afterStart, afterExit: sequences.slice()}), () => originalExit(0));
})().catch((error) => {
  process.stderr.write(error.stack || String(error));
  originalExit(1);
});
