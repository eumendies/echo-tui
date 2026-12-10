const assert = require('node:assert/strict');
const test = require('node:test');

const {FOOTER_TOP_PADDING_LINES, calculateCommandSurfaceMaxLines} = require('../../../src/render/footer');
const {isPermissionReaderSurface, permissionReaderBodyHeight} = require('../../../src/render/footer/choice-surface/reader');
const coordinatorModule = require('../../../src/app/inline/render-coordinator');
const {createInlineUiComponents} = require('../../../src/app/inline/ui');

const PAGE_SURFACE = {kind: 'usage'};
const FOOTER_SURFACE = {kind: 'info'};
const READER_SURFACE = {kind: 'choice', variant: 'permission-surface', messageExpanded: true, title: '审批'};

/** 组装一份可辨识的端口集合：装配只保存引用，因此可以用同一个对象断言是否被原样转发。 */
function createPorts() {
  return {
    appContext: {tag: 'appContext'},
    btwConversation: {tag: 'btwConversation'},
    getActiveInput: () => ({tag: 'activeInput'}),
    getToolApproval: () => null,
    isStopped: () => false,
    notify: () => {},
    observation: {tag: 'observation'},
    pointerRouter: {tag: 'pointerRouter'},
    startNewSession: () => {},
    subagentView: {tag: 'subagentView'},
    switchSession: () => {},
    terminal: {tag: 'terminal'},
    viewStore: {tag: 'viewStore'}
  };
}

/**
 * 用桩替换 inline 协调器：本文件断言的是装配结果（能力、预算、接线），
 * 绘制时机与帧发布已由 同目录的 `render-coordinator.test.js` 覆盖。
 *
 * 替换只在构造期间生效。共享进程下所有测试文件是被 `require` 进来的，
 * 留下模块级替换会让同一进程内的其他测试文件也看到桩。
 */
function createHarness() {
  const calls = {clearFooter: 0, records: 0, renders: 0, resizeRecoveries: 0};
  const received = [];
  const real = coordinatorModule.createInlineRenderCoordinator;
  coordinatorModule.createInlineRenderCoordinator = (coordinatorOptions) => {
    received.push(coordinatorOptions);
    return {
      clearFooter() { calls.clearFooter += 1; },
      currentOwner: () => 'main',
      handleResize() {},
      render() { calls.renders += 1; },
      renderFullSnapshot() {},
      renderInitial() {},
      renderRecords() { calls.records += 1; },
      renderResizeRecovery() { calls.resizeRecoveries += 1; },
      renderTimedActivity() {}
    };
  };

  const ports = createPorts();
  let ui;
  try {
    ui = createInlineUiComponents({output: {write: () => true}}, ports);
  } finally {
    coordinatorModule.createInlineRenderCoordinator = real;
  }

  return {calls, coordinatorOptions: received[0], ports, ui};
}

test('inline 装配只提供 inline 能力，缺失的 fullscreen 能力不以空实现出现', () => {
  const {calls, ui} = createHarness();

  // 没有浮层、选区、会话视口与专属指针处理：这些能力在 inline 侧根本不存在，
  // 因此不是「返回 false 的空实现」，而是会话运行时看不到这些入口。
  assert.equal(ui.notices, undefined);
  assert.deepEqual(ui.interaction.inputConsumers, []);
  assert.equal(ui.registerPointerHandlers, undefined);
  assert.equal(ui.tickNotices, undefined);
  assert.equal(ui.clearSelection, undefined);
  assert.equal(ui.stopInteractions, undefined);
  // 默认命令表按引用沿用：inline 不做任何覆盖。
  const defaults = [{name: 'usage'}, {name: 'help'}];
  assert.equal(ui.surfaces.selectCommandHandlers(defaults), defaults);

  // 每个 command surface 都落在 footer 面板里，预算沿用 inline 的顶部预留语义。
  assert.equal(ui.surfaces.policy.presentation(PAGE_SURFACE), 'surface');
  assert.equal(ui.surfaces.policy.presentation(FOOTER_SURFACE), 'surface');
  assert.equal(ui.surfaces.policy.presentation(READER_SURFACE), 'surface');
  assert.equal(ui.surfaces.policy.bodyHeight(24, PAGE_SURFACE), calculateCommandSurfaceMaxLines(24, FOOTER_TOP_PADDING_LINES));
  assert.equal(ui.surfaces.policy.bodyHeight(36, FOOTER_SURFACE), calculateCommandSurfaceMaxLines(36, FOOTER_TOP_PADDING_LINES));
  // 阅读卡片占满 footer 预算后再让出正文外壳行。
  assert.equal(
    ui.surfaces.policy.bodyHeight(24, READER_SURFACE),
    permissionReaderBodyHeight(calculateCommandSurfaceMaxLines(24, FOOTER_TOP_PADDING_LINES))
  );
  assert.ok(isPermissionReaderSurface(READER_SURFACE));
  assert.equal(ui.surfaces.policy.scrollMetrics, undefined);

  // 绘制入口全部转发到本后端自己的协调器。
  ui.renderer.render();
  ui.renderer.renderRecords([], 'main');
  ui.renderer.renderResizeRecovery();
  ui.renderer.clearFooter();
  assert.deepEqual(calls, {renders: 1, records: 1, resizeRecoveries: 1, clearFooter: 1});
});

test('inline 装配把会话内部件原样交给自己的协调器', () => {
  const {coordinatorOptions, ports, ui} = createHarness();

  assert.equal(coordinatorOptions.appContext, ports.appContext);
  assert.equal(coordinatorOptions.btwConversation, ports.btwConversation);
  assert.equal(coordinatorOptions.observation, ports.observation);
  assert.equal(coordinatorOptions.pointerRouter, ports.pointerRouter);
  assert.equal(coordinatorOptions.subagentView, ports.subagentView);
  assert.equal(coordinatorOptions.terminal, ports.terminal);
  assert.equal(coordinatorOptions.viewStore, ports.viewStore);
  assert.equal(coordinatorOptions.getActiveInputResolver, ports.getActiveInput);
  assert.equal(coordinatorOptions.getToolApproval, ports.getToolApproval);
  assert.equal(coordinatorOptions.isStopped, ports.isStopped);
  // inline 没有视口与标签快照：协调器也就不会拿到这两个输入。
  assert.equal('viewport' in coordinatorOptions, false);
  assert.equal('tabFrame' in coordinatorOptions, false);

  // 绘制出口是真实的 inline renderer：没有整帧绘制器，也没有会话选区。
  assert.equal(typeof coordinatorOptions.renderer.render, 'function');
  assert.equal(typeof coordinatorOptions.renderer.renderDestructive, 'function');
  assert.equal(coordinatorOptions.renderer.selection, undefined);
  assert.equal(typeof ui.renderer.currentOwner(), 'string');
});
