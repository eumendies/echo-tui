const test = require('node:test');
const assert = require('node:assert/strict');

const { INPUT_EVENTS } = require('../../../src/input/event-types');
const { PointerHandlerRegistry } = require('../../../src/app/pointer/handler-registry');
const { PointerRouter } = require('../../../src/app/pointer/pointer-router');

/** 指针路由只需要终端能力边界；这里固定尺寸并记录鼠标报告模式。 */
function createTerminal() {
  const terminal = {
    mode: 'off',
    cleanup() {},
    getSize: () => ({ columns: 80, rows: 24 }),
    requestCursorPosition: () => false,
    writeSequence: () => false,
    setMouseTracking(mode) { terminal.mode = mode; }
  };

  return terminal;
}

/** 只有标签栏区域的帧：行号是屏幕绝对坐标，由标签栏自身产出。 */
function createFrame() {
  return {
    version: 1,
    footerCursorRow: 0,
    footerCursorColumn: 0,
    footerTopStable: false,
    footerTopRow: 20,
    regions: [{
      kind: 'click',
      space: 'screen',
      owner: 'tab-bar',
      target: { kind: 'tab', action: 'activate', id: 'tab-2' },
      rowStart: 1,
      rowEnd: 1,
      columnStart: 2,
      columnEnd: 27,
      hover: 'highlight'
    }]
  };
}

test('标签栏点击不经过任何标签的输入仲裁，审批或提问挂起时仍可切换', () => {
  const registry = new PointerHandlerRegistry();
  const calls = [];
  const terminal = createTerminal();
  registry.register({
    id: 'tab-bar',
    handlePointer(target, phase) {
      calls.push(phase + ':' + target.action);
    }
  });
  const router = new PointerRouter({ registry, terminal });
  router.update(createFrame());

  router.handleEvent({ type: INPUT_EVENTS.MOUSE, phase: 'down', row: 1, column: 10, button: 'left', shift: false, alt: false, ctrl: false });
  router.handleEvent({ type: INPUT_EVENTS.MOUSE, phase: 'move', row: 1, column: 12, button: 'none', shift: false, alt: false, ctrl: false });

  // 点击派发 activate；hover 只记录高亮身份（highlight 语义），不改变活动标签。
  assert.deepEqual(calls, ['activate:activate']);
  assert.equal(router.hoveredRegionKey(), 'tab-bar:tab:activate:tab-2');
  // 标签栏存在可点区域，因此鼠标报告模式包含移动追踪。
  assert.equal(terminal.mode, 'move');
});
