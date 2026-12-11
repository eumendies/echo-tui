const test = require('node:test');
const assert = require('node:assert/strict');

const {
  VIEWPORT_SCROLL_STEP,
  applyAppendDelta,
  clampViewport,
  createTranscriptViewport,
  isFollowing,
  resetViewport,
  scrollViewport
} = require('../../src/render-fullscreen/transcript/viewport');
const { appendLines, createLineBuffer, getBufferLineCount, getBufferWindowWithIndex } = require('../../src/render-fullscreen/transcript/line-buffer');

test('viewport starts in follow mode and resets back to it', () => {
  const viewport = createTranscriptViewport();
  assert.equal(viewport.offset, 0);
  assert.equal(isFollowing(viewport), true);

  scrollViewport(viewport, 'up', 100, 20);
  assert.equal(viewport.offset, VIEWPORT_SCROLL_STEP);
  assert.equal(isFollowing(viewport), false);

  resetViewport(viewport);
  assert.equal(isFollowing(viewport), true);
});

test('viewport clamps to the scrollable range and reports no-op at the edges', () => {
  const viewport = createTranscriptViewport();

  // 内容不足一屏时不允许回看。
  assert.equal(scrollViewport(viewport, 'up', 5, 20), false);
  assert.equal(viewport.offset, 0);

  viewport.offset = 100;
  clampViewport(viewport, 30, 20);
  assert.equal(viewport.offset, 10);
  assert.equal(scrollViewport(viewport, 'up', 30, 20), false);

  viewport.offset = 0;
  assert.equal(scrollViewport(viewport, 'down', 30, 20), false);
});

test('viewport scrolls by step and restores follow when reaching the bottom', () => {
  const viewport = createTranscriptViewport();
  scrollViewport(viewport, 'up', 100, 20, 5);
  scrollViewport(viewport, 'up', 100, 20, 5);
  assert.equal(viewport.offset, 10);

  scrollViewport(viewport, 'down', 100, 20, 5);
  scrollViewport(viewport, 'down', 100, 20, 5);
  assert.equal(viewport.offset, 0);
  assert.equal(isFollowing(viewport), true);
});

test('append delta keeps the viewed content stable when the buffer is saturated', () => {
  const buffer = createLineBuffer(6);
  appendLines(buffer, ['1', '2', '3', '4', '5', '6']);
  const viewport = createTranscriptViewport();
  viewport.offset = 2;

  const before = getBufferWindowWithIndex(buffer, 2, viewport.offset).lines;
  const { added } = appendLines(buffer, ['7']);
  applyAppendDelta(viewport, added, getBufferLineCount(buffer), 2);

  // 头部丢弃 1 行、尾部新增 1 行：净变化为 0，但窗口必须仍停在原来的内容上。
  assert.deepEqual(getBufferWindowWithIndex(buffer, 2, viewport.offset).lines, before);
});

test('append delta does not disturb follow mode', () => {
  const viewport = createTranscriptViewport();
  applyAppendDelta(viewport, 5, 100, 10);
  assert.equal(viewport.offset, 0);
});
