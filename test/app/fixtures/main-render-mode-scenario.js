const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = process.cwd();
const mode = process.argv[2];
// 默认模拟交互式终端；传入 nontty 时保留宿主管道的非 TTY 状态。
if (process.argv[3] !== 'nontty') {
  Object.defineProperty(process.stdin, 'isTTY', {value: true, configurable: true});
  Object.defineProperty(process.stdout, 'isTTY', {value: true, configurable: true});
}

// 记录组合根传给终端层的模式，并区分实际选中的渲染后端。
let setupOptions = null;
const terminalModule = require(path.join(root, 'dist/src/terminal/tty'));
terminalModule.setupTerminal = (_input, _output, options) => {
  setupOptions = options;
  return {
    cleanup() {},
    getSize() { return {columns: 80, rows: 24}; },
    setMouseTracking() {},
    requestCursorPosition() { return false; }
  };
};

const used = [];
function rendererStub(kind) {
  return () => {
    used.push(kind);
    return {
      syncMainTranscript() {},
      clearFooter() {},
      render() {},
      renderRecords() {},
      renderDestructive() {},
      renderInitial() {}
    };
  };
}
require(path.join(root, 'dist/src/render/app-renderer')).createAppRenderer = rendererStub('inline');
require(path.join(root, 'dist/src/render-fullscreen/app-renderer')).createFullscreenAppRenderer = rendererStub('fullscreen');

const {createApp} = require(path.join(root, 'dist/src/app/main'));
const {disabledObservation} = require(path.join(root, 'dist/src/observation/observation'));
const {UserConfigContext} = require(path.join(root, 'dist/src/config/user-config-context'));

const configPath = path.join(os.homedir(), '.echo', 'config.json');
fs.mkdirSync(path.dirname(configPath), {recursive: true});
fs.writeFileSync(configPath, JSON.stringify({ui: {renderMode: mode}}), 'utf8');

const config = new UserConfigContext();
const originalExit = process.exit;
const originalWrite = process.stdout.write.bind(process.stdout);
process.exit = () => {};
process.stdout.write = () => true;

const app = createApp(
  async () => {},
  {bootstrap: async () => {}, close: async () => {}, getDiagnostics: () => [], listTools: () => [], reload: async () => {}},
  {emit() {}, updateConfig() {}},
  disabledObservation,
  {appendEvent: () => null, listDailyUsage: () => []},
  config
);

(async () => {
  app.start();
  app.exit();
  await new Promise((resolve) => setImmediate(resolve));

  process.stdout.write = originalWrite;
  originalWrite(JSON.stringify({
    backend: used[0] || null,
    setupFullscreen: Boolean(setupOptions?.fullscreen)
  }), () => originalExit(0));
})().catch((error) => {
  process.stderr.write(error.stack || String(error));
  originalExit(1);
});
