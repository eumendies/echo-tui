const test = require('node:test');
const assert = require('node:assert/strict');

const { INPUT_EVENTS } = require('../../src/input/event-types');
const { withModal } = require('../../src/app/active-input-resolver');

const SURFACE = { kind: 'info', title: '审批', lines: ['允许？'], dismissal: 'enter-or-esc' };

function createPrompt(overrides = {}) {
  const handled = [];
  return {
    handled,
    hasActiveRequest: () => true,
    getSurface: () => SURFACE,
    handleEvent: (event) => {
      handled.push(event.type);
      return false;
    },
    ...overrides
  };
}

test('the consumer active probe follows hasActiveRequest instead of a cached flag', () => {
  let active = true;
  const consumer = withModal('tool-approval', createPrompt({ hasActiveRequest: () => active }));

  assert.equal(consumer.id, 'tool-approval');
  assert.equal(consumer.isActive(), true);
  active = false;
  assert.equal(consumer.isActive(), false);
});

test('surface and keyboard events pass through unchanged', () => {
  const prompt = createPrompt();
  const consumer = withModal('user-question', prompt);

  assert.equal(consumer.getSurface('main'), SURFACE);
  assert.equal(consumer.handleEvent({ type: INPUT_EVENTS.SUBMIT }), false);
  assert.deepEqual(prompt.handled, [INPUT_EVENTS.SUBMIT]);
});

test('a prompt without a surface forwards null instead of inventing one', () => {
  const consumer = withModal('auto-update', createPrompt({ getSurface: () => null }));

  assert.equal(consumer.getSurface('btw'), null);
});

test('pointer and wheel capabilities come only from caller extras', () => {
  const prompt = createPrompt();
  const handleWheel = () => true;
  const consumer = withModal('file-picker', prompt, { isModal: true, handleWheel });

  assert.equal(consumer.isModal, true);
  assert.equal(consumer.handleWheel, handleWheel);
  // 工厂不替面板推断点击能力：没有 extras 就没有 handlePointer。
  assert.equal(consumer.handlePointer, undefined);
  assert.equal(consumer.canHandlePointer, undefined);
});

