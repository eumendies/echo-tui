const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = process.cwd();
const mode = process.argv[2] || 'inline';
// fullscreen 需要双端 TTY；终端本身由下方 stub 接管，这里只影响有效模式判定。
if (mode === 'fullscreen') {
  Object.defineProperty(process.stdin, 'isTTY', {value: true, configurable: true});
  Object.defineProperty(process.stdout, 'isTTY', {value: true, configurable: true});
}

// 终端交还与前台更新的先后顺序即这个序列。
const events = [];
let terminalCleanedUp = false;
const terminalModule = require(path.join(root, 'dist/src/terminal/tty'));
terminalModule.setupTerminal = () => ({
  cleanup() {
    terminalCleanedUp = true;
    events.push('terminal-cleanup');
  },
  getSize() {
    return {columns: 80, rows: 24};
  },
  setMouseTracking() {},
  requestCursorPosition() { return false; },
  writeSequence() { return false; }
});

const {createEmptyFooterFrame} = require('./inline-empty-frame');
const snapshots = [];
let footerCleared = false;
const renderers = [];
function capture(options) {
  snapshots.push({
    surfaceKind: options.commandSurface?.kind || null,
    surfaceTitle: options.commandSurface?.title || null
  });
  return createEmptyFooterFrame();
}
function createRenderer(kind) {
  return () => {
    renderers.push(kind);
    return {
      syncMainTranscript() {},
      disposeHistory() {},
      clearFooter() {
        footerCleared = true;
      },
      render: capture,
      renderDestructive: capture,
      renderInitial: capture,
      renderRecords: capture,
      scrollViewport() {
        return null;
      },
      scrollViewportToBottom() {
        return null;
      },
      selection: {
        beginSelection() {},
        updateSelection() { return null; },
        endSelection() { return null; },
        clearSelection() {},
        hasSelection() { return false; }
      }
    };
  };
}
require(path.join(root, 'dist/src/render/app-renderer')).createAppRenderer = createRenderer('inline');
require(path.join(root, 'dist/src/render-fullscreen/app-renderer')).createFullscreenAppRenderer = createRenderer('fullscreen');

const {createApp} = require(path.join(root, 'dist/src/app/main'));
const {disabledObservation} = require(path.join(root, 'dist/src/observation/observation'));
const {UserConfigContext} = require(path.join(root, 'dist/src/config/user-config-context'));
const {INPUT_EVENTS} = require(path.join(root, 'dist/src/input/event-types'));

const appliedUpdates = [];
const exitCodes = [];
const stdoutWrites = [];
const originalExit = process.exit;
const originalStdoutWrite = process.stdout.write.bind(process.stdout);
process.stdout.write = (chunk) => {
  stdoutWrites.push(String(chunk));
  return true;
};
process.exit = (code) => {
  exitCodes.push(code);
};

// 有效模式来自用户配置：启动后就固定，运行中不再读取。
const configPath = path.join(os.homedir(), '.echo', 'config.json');
fs.mkdirSync(path.dirname(configPath), {recursive: true});
fs.writeFileSync(configPath, JSON.stringify({ui: {renderMode: mode}}));

const app = createApp(
  () => new Promise(() => {}),
  {bootstrap: async () => {}, close: async () => {}, getDiagnostics: () => [], listTools: () => [], reload: async () => {}},
  {emit() {}, updateConfig() {}},
  disabledObservation,
  {appendEvent: () => null, listDailyUsage: () => []},
  new UserConfigContext(),
  {
    checkUpdate: async () => ({status: 'available', currentVersion: '1.2.5', latestVersion: '1.4.5'}),
    applyUpdate: async (latestVersion) => {
      events.push('update-apply');
      appliedUpdates.push(latestVersion);
      return 0;
    }
  }
);

async function wait(ms) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(predicate, message) {
  for (let attempt = 0; attempt < 400; attempt += 1) {
    if (predicate()) {
      return;
    }

    await wait(5);
  }

  throw new Error(message);
}

(async () => {
  const stdinDataListenersBefore = process.stdin.listenerCount('data');
  const resizeListenersBefore = process.stdout.listenerCount('resize');

  app.start();
  const stdinListenersAttachedAtStart = process.stdin.listenerCount('data') > stdinDataListenersBefore;
  const resizeListenerAttachedAtStart = process.stdout.listenerCount('resize') > resizeListenersBefore;

  await waitFor(() => snapshots.some((snapshot) => snapshot.surfaceTitle === '更新可用'), 'update request did not appear');

  // 默认焦点在「稍后提醒」，先上移到「立即更新」再确认。
  app.handleEvent({type: INPUT_EVENTS.MOVE_UP});
  app.handleEvent({type: INPUT_EVENTS.SUBMIT});
  await waitFor(() => exitCodes.length > 0, 'update flow did not exit');

  const stdinDataListenersAfterUpdate = process.stdin.listenerCount('data');
  const stdinPausedAfterUpdate = process.stdin.isPaused();
  const resizeListenersAfterUpdate = process.stdout.listenerCount('resize');

  process.stdout.write = originalStdoutWrite;
  originalStdoutWrite(JSON.stringify({
    appliedUpdates,
    autoUpdateOutput: stdoutWrites.join(''),
    backend: renderers[0] || null,
    events,
    exitCodes,
    footerCleared,
    resizeListenerAttachedAtStart,
    resizeListenersAfterUpdate,
    resizeListenersBefore,
    stdinDataListenersAfterUpdate,
    stdinDataListenersBefore,
    stdinListenersAttachedAtStart,
    stdinPausedAfterUpdate,
    terminalCleanedUp,
    // 只统计纯换行分块：fullscreen 收尾不写宿主屏幕，inline 补一行。
    trailingNewlineWrites: stdoutWrites.filter((chunk) => chunk === '\n').length
  }), () => originalExit(0));
})().catch((error) => {
  process.stderr.write(error.stack || String(error));
  originalExit(1);
});
