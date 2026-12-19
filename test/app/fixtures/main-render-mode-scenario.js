/**
 * main 级场景：有效渲染模式决定整套 UI 装配。
 *
 * 只替换进程边界（终端、renderer、模式专属控制器、指针注册表），其余仍走真实组合根，
 * 因此断言的是「同一模式同时决定 renderer、终端模式、surface 预算、命令实现与收尾显示」。
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = process.cwd();
const requireDist = (relative) => require(path.join(root, 'dist', relative));
const mode = process.argv[2];
const ttyMode = process.argv[3] || 'tty';

// 有效模式由「配置 + 双端 TTY」共同决定：逐个模拟四种组合，非 TTY 一侧保留宿主管道状态。
function setTty(target, value) {
  Object.defineProperty(target, 'isTTY', {value, configurable: true});
}
if (ttyMode === 'tty') {
  setTty(process.stdin, true);
  setTty(process.stdout, true);
} else if (ttyMode === 'stdin-nontty') {
  setTty(process.stdin, false);
  setTty(process.stdout, true);
} else if (ttyMode === 'stdout-nontty') {
  setTty(process.stdin, true);
  setTty(process.stdout, false);
}

const terminal = {
  cleanups: 0,
  cleanup() { this.cleanups += 1; },
  getSize() { return {columns: 100, rows: 24}; },
  setMouseTracking() {},
  requestCursorPosition() { return false; },
  writeSequence() { return false; }
};
let setupOptions = null;
requireDist('src/terminal/tty').setupTerminal = (_input, _output, options) => {
  setupOptions = options;
  return terminal;
};

const renderers = [];
let lastSurfaceTitle = null;
let lastSuggestionLabels = [];

const {createEmptyFooterFrame} = require('./inline-empty-frame');
function recordRenderState(options) {
  if (!options) return;
  if (options.commandSurface) lastSurfaceTitle = options.commandSurface.title || null;
  lastSuggestionLabels = (options.slashSuggestions?.options || []).map((option) => option.label);
}

function createRendererStub(kind) {
  return () => {
    renderers.push(kind);
    return {
      syncMainTranscript() {},
      disposeHistory() {},
      clearFooter() {},
      renderInitial() { return createEmptyFooterFrame(); },
      render(options) {
        recordRenderState(options);
        return createEmptyFooterFrame();
      },
      renderRecords(options) {
        recordRenderState(options);
        return createEmptyFooterFrame();
      },
      renderDestructive(options) {
        recordRenderState(options);
        return createEmptyFooterFrame();
      },
      scrollViewport() { return null; },
      scrollViewportToBottom() { return null; },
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
requireDist('src/render/app-renderer').createAppRenderer = createRendererStub('inline');
requireDist('src/render-fullscreen/app-renderer').createFullscreenAppRenderer = createRendererStub('fullscreen');

// fullscreen 专属控制器：只记录是否被创建，行为仍由真实实现提供。
const controllers = [];
const controllerIds = [];
function recordController(modulePath, name) {
  const module = requireDist(modulePath);
  const Original = module[name];
  module[name] = class extends Original {
    constructor(options) {
      super(options);
      controllers.push(name);
      controllerIds.push(this.id);
    }
  };
}
recordController('src/app/fullscreen/ui-controller/notice-popover-controller', 'NoticePopoverController');
recordController('src/app/fullscreen/ui-controller/status-line-popover-controller', 'StatusLinePopoverController');
recordController('src/app/fullscreen/ui-controller/context-popover-controller', 'ContextPopoverController');
recordController('src/app/fullscreen/ui-controller/session-picker-controller', 'SessionPickerController');
recordController('src/app/fullscreen/ui-controller/dir-picker-controller', 'DirPickerController');

const pointerOwners = [];
const registryModule = requireDist('src/app/pointer/handler-registry');
const RealRegistry = registryModule.PointerHandlerRegistry;
registryModule.PointerHandlerRegistry = class extends RealRegistry {
  register(handler) {
    pointerOwners.push(handler.id);
    return super.register(handler);
  }
};

// 命令端口的 surface 策略就是滚动上界与绘制预算的来源，直接读取它的装配入参。
const viewPortModule = requireDist('src/app/command/view-command-port');
const createRealViewPort = viewPortModule.createViewCommandPort;
let surfacePolicy = null;
viewPortModule.createViewCommandPort = (options) => {
  surfacePolicy = {bodyHeight: options.surfaceBodyHeight, presentation: options.surfacePresentation};
  return createRealViewPort(options);
};

const {createApp} = requireDist('src/app/main');
const {disabledObservation} = requireDist('src/observation/observation');
const {UserConfigContext} = requireDist('src/config/user-config-context');
const {INPUT_EVENTS} = requireDist('src/input/event-types');

const configPath = path.join(os.homedir(), '.echo', 'config.json');
fs.mkdirSync(path.dirname(configPath), {recursive: true});
fs.writeFileSync(configPath, JSON.stringify({ui: {renderMode: mode}}), 'utf8');

const writes = [];
const originalExit = process.exit;
const originalWrite = process.stdout.write.bind(process.stdout);
process.exit = () => {};
process.stdout.write = (chunk) => {
  writes.push(String(chunk));
  return true;
};

const dailyUsage = [{
  cacheCreationInputTokens: 0,
  cacheReadInputTokens: 0,
  eventCount: 1,
  hitRate: 0,
  inputTokens: 12,
  localDay: '2026-11-26',
  outputTokens: 8,
  totalTokens: 20,
  uncachedInputTokens: 12
}];

const userConfigContext = new UserConfigContext();
const app = createApp(
  async () => {},
  {bootstrap: async () => {}, close: async () => {}, getDiagnostics: () => [], getPrompt: async () => ({messages: []}), listPrompts: () => [], listTools: () => [], reload: async () => {}},
  {emit() {}, updateConfig() {}},
  disabledObservation,
  {appendEvent: () => null, listDailyUsage: () => dailyUsage, listModelUsage: () => []},
  userConfigContext
);

(async () => {
  app.start();
  await new Promise((resolve) => setTimeout(resolve, 20));
  // 同一份命令表既产出建议也执行命令：只换后端时 `/usage` 会落到不同实现。
  app.handleEvent({type: INPUT_EVENTS.TEXT, value: '/usage'});
  const suggestionLabels = [...lastSuggestionLabels];
  app.handleEvent({type: INPUT_EVENTS.SUBMIT});
  const usageSurfaceTitle = lastSurfaceTitle;

  // 有效模式在启动时判定一次：改配置只影响下次启动，不重建外壳。
  userConfigContext.saveAppSettingsDraft({
    ...userConfigContext.capture().getAppSettings(),
    renderMode: mode === 'fullscreen' ? 'inline' : 'fullscreen'
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  const shellCountAfterModeSwitch = renderers.length;
  const backendAfterModeSwitch = renderers[0] || null;

  // 预算函数按两个终端行数求值：等价于 resize 前后命令端口推导出的滚动上界。
  const pageSurface = {kind: 'usage'};
  const footerSurface = {kind: 'info', title: '底部 surface', lines: ['detail']};
  const policy = surfacePolicy && {
    bodyHeight: {
      page24: surfacePolicy.bodyHeight(24, pageSurface),
      page36: surfacePolicy.bodyHeight(36, pageSurface),
      surface24: surfacePolicy.bodyHeight(24, footerSurface),
      surface36: surfacePolicy.bodyHeight(36, footerSurface)
    },
    presentation: {
      page: surfacePolicy.presentation(pageSurface),
      surface: surfacePolicy.presentation(footerSurface)
    }
  };

  app.exit();
  await new Promise((resolve) => setImmediate(resolve));

  process.stdout.write = originalWrite;
  originalWrite(JSON.stringify({
    backend: renderers[0] || null,
    backendAfterModeSwitch,
    controllers,
    controllerIds,
    newlineWrites: writes.filter((chunk) => chunk === '\n').length,
    pointerOwners,
    policy,
    shellCountAfterModeSwitch,
    setupFullscreen: Boolean(setupOptions && setupOptions.fullscreen),
    suggestionLabels,
    terminalCleanups: terminal.cleanups,
    usageSurfaceTitle
  }), () => originalExit(0));
})().catch((error) => {
  process.stderr.write(error.stack || String(error));
  originalExit(1);
});
