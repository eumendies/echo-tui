const assert = require('node:assert/strict');
const test = require('node:test');

const {ToolApprovalPrompt} = require('../../src/app/ui-controller/tool-approval-prompt');
const {SurfaceViewStore} = require('../../src/app/command/surface-view-store');
const {createViewCommandPort} = require('../../src/app/command/view-command-port');
const {createTuiTheme} = require('../../src/config/theme-config');
const {PERMISSION_READER_CHROME_ROWS} = require('../../src/render/footer/choice-surface/reader');
const {renderPermissionReaderPage} = require('../../src/render-fullscreen/footer/choice-surface/permission');
const {stripAnsi} = require('../../src/render/layout');
const {INPUT_EVENTS} = require('../../src/input/event-types');

const call = {
  callId: 'call-reader',
  toolName: 'run_bash_command',
  argumentsText: JSON.stringify({command: 'rm -rf dist'})
};
const display = {preview: 'rm -rf dist'};

/** 只实现审批阅读模式实际调用的四个视图端口方法，并记录调用顺序。 */
function createViewPort(overrides = {}) {
  const calls = [];
  return {
    calls,
    scrollContent(_surface, delta) {
      calls.push(['scroll', delta]);
      return overrides.scrollContent?.(delta) ?? true;
    },
    scrollContentByPage(_surface, direction) {
      calls.push(['page', direction]);
      return overrides.scrollContentByPage?.(direction) ?? true;
    },
    scrollContentToEdge(_surface, edge) {
      calls.push(['edge', edge]);
      return true;
    },
    resetContentScroll() {
      calls.push(['reset']);
      return true;
    }
  };
}

function createPrompt(viewPort = createViewPort()) {
  return {
    prompt: new ToolApprovalPrompt(() => {}, undefined, viewPort),
    viewPort
  };
}

test('reader toggles with i and returns without resolving', async () => {
  const {prompt, viewPort} = createPrompt();
  const decision = prompt.request(call, display);

  assert.equal(prompt.getView().messageExpanded, undefined);
  assert.equal(prompt.handleEvent({type: INPUT_EVENTS.TEXT, value: 'i'}), true);
  assert.equal(prompt.getView().messageExpanded, true);
  assert.deepEqual(viewPort.calls[0], ['edge', 'start']);

  assert.equal(prompt.handleEvent({type: INPUT_EVENTS.ESCAPE}), true);
  assert.equal(prompt.getView().messageExpanded, undefined);
  assert.equal(prompt.isActive(), true);
  assert.deepEqual(viewPort.calls.at(-1), ['reset']);

  prompt.handleEvent({type: INPUT_EVENTS.ESCAPE});
  assert.deepEqual(await decision, {kind: 'deny'});
});

test('reader consumes decision keys but only scrolls', async () => {
  const {prompt, viewPort} = createPrompt();
  const decision = prompt.request(call, display);
  prompt.handleEvent({type: INPUT_EVENTS.TEXT, value: 'i'});

  prompt.handleEvent({type: INPUT_EVENTS.MOVE_DOWN});
  prompt.handleEvent({type: INPUT_EVENTS.MOVE_UP});
  prompt.handleEvent({type: INPUT_EVENTS.PAGE_DOWN});
  prompt.handleEvent({type: INPUT_EVENTS.PAGE_UP});
  prompt.handleEvent({type: INPUT_EVENTS.SUBMIT});

  assert.deepEqual(viewPort.calls.slice(1), [['scroll', 1], ['scroll', -1], ['page', 1], ['page', -1]]);
  assert.equal(prompt.isActive(), true);

  prompt.handleEvent({type: INPUT_EVENTS.ESCAPE});
  prompt.handleEvent({type: INPUT_EVENTS.SUBMIT});
  assert.deepEqual(await decision, {kind: 'allow_once'});
});

test('feedback focus keeps i as text input', () => {
  const {prompt} = createPrompt();
  prompt.request(call, display);
  const feedbackIndex = prompt.getView().options.findIndex((option) => option.inlineInput);
  prompt.handlePointer({kind: 'command', target: {kind: 'choice_option', index: feedbackIndex, inlineInput: true}}, 'hover');

  prompt.handleEvent({type: INPUT_EVENTS.TEXT, value: 'i'});

  assert.equal(prompt.getView().messageExpanded, undefined);
  assert.equal(prompt.getView().options[feedbackIndex].inlineInput.text, 'i');
});

test('wheel scrolls only the open reader and reports support', () => {
  const {prompt, viewPort} = createPrompt();
  prompt.request(call, display);

  assert.equal(prompt.canHandleWheel(), false);
  assert.equal(prompt.handleWheel({pane: 'secondary'}, 'down'), false);

  prompt.handleEvent({type: INPUT_EVENTS.TEXT, value: 'i'});
  assert.equal(prompt.canHandleWheel(), true);
  assert.equal(prompt.handleWheel({pane: 'secondary'}, 'down'), true);
  assert.equal(prompt.handleWheel({pane: 'secondary'}, 'up'), true);
});

test('resolving the request drops reader state and position', async () => {
  const {prompt, viewPort} = createPrompt();
  const first = prompt.request(call, display);
  prompt.handleEvent({type: INPUT_EVENTS.TEXT, value: 'i'});
  prompt.handleEvent({type: INPUT_EVENTS.ESCAPE});
  prompt.handleEvent({type: INPUT_EVENTS.SUBMIT});
  assert.deepEqual(await first, {kind: 'allow_once'});
  assert.equal(viewPort.calls.at(-1)[0], 'reset');

  const second = prompt.request(call, display);
  assert.equal(prompt.getView().messageExpanded, undefined);
  prompt.cancelAllPending();
  await second;
});

test('reader scrolls through the real view port and clamps at the last page', () => {
  const theme = createTuiTheme({});
  const store = new SurfaceViewStore();
  const port = createViewCommandPort({
    appContext: {renderContext: {terminal: {getSize() { return {columns: 80, rows: 24}; }}, theme}},
    // 与 fullscreen 装配同源：阅读页正文窗口 = 终端行数 - 固定外壳行。
    surfaceBodyHeight: (rows) => Math.max(1, Math.floor(rows) - PERMISSION_READER_CHROME_ROWS),
    surfacePresentation: () => 'page',
    store
  });
  const longCall = {
    callId: 'call-long',
    toolName: 'run_bash_command',
    argumentsText: JSON.stringify({command: Array.from({length: 60}, (_value, index) => `echo step-${index}`).join('\n')})
  };
  const prompt = new ToolApprovalPrompt(() => {}, undefined, port);
  prompt.request(longCall, {preview: JSON.parse(longCall.argumentsText).command});
  prompt.handleEvent({type: INPUT_EVENTS.TEXT, value: 'i'});

  const surface = prompt.getView();
  const page = renderPermissionReaderPage(surface, {width: 80, rows: 24, theme, scroll: store.scrollOf('preview')});
  const bodyHeight = 24 - PERMISSION_READER_CHROME_ROWS;
  assert.equal(bodyHeight, 20);
  assert.match(stripAnsi(page.lines.at(-1)), /1–20\/60/u);

  prompt.handleEvent({type: INPUT_EVENTS.MOVE_DOWN});
  assert.equal(store.scrollOf('preview'), 1);
  prompt.handleEvent({type: INPUT_EVENTS.MOVE_UP});
  assert.equal(store.scrollOf('preview'), 0);

  prompt.handleEvent({type: INPUT_EVENTS.PAGE_DOWN});
  assert.equal(store.scrollOf('preview'), bodyHeight);
  prompt.handleEvent({type: INPUT_EVENTS.PAGE_DOWN});
  // 60 行正文、20 行窗口：第二页到底，末行起点 = 60 - 20。
  assert.equal(store.scrollOf('preview'), 60 - bodyHeight);
  prompt.handleEvent({type: INPUT_EVENTS.PAGE_DOWN});
  assert.equal(store.scrollOf('preview'), 60 - bodyHeight);

  const tail = renderPermissionReaderPage(surface, {width: 80, rows: 24, theme, scroll: store.scrollOf('preview')});
  const tailLines = tail.lines.map(stripAnsi);
  assert.match(tailLines.at(-1), /41–60\/60/u);
  assert.match(tailLines[21], /echo step-59/u);
});
