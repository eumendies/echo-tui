const test = require('node:test');
const assert = require('node:assert/strict');

const { createTuiTheme } = require('../../src/config/theme-config');
const { displayWidth, safeRenderWidth, stripAnsi } = require('../../src/render/layout');
const { renderScrollBottomSlot, SCROLL_BOTTOM_REGION_KEY } = require('../../src/render-fullscreen/footer/scroll-bottom-slot');

const theme = createTuiTheme({});

function render(options = {}, width = 80) {
  return renderScrollBottomSlot(width, { scrollBack: true, hovered: false, mouseInteractionEnabled: true, theme, ...options });
}

test('follow mode keeps the shared blank spacer and produces no slot content', () => {
  assert.equal(render({ scrollBack: false }), null);
});

test('scroll-back mode centers the control and exposes only the visible text span', () => {
  const slot = render();
  const plain = stripAnsi(slot.line);
  const labelWidth = displayWidth(plain.trim());
  const leading = slot.region.columnStart - 1;
  const trailing = safeRenderWidth(80) - slot.region.columnEnd;

  assert.equal(plain.trim(), '回到底部');
  assert.ok(displayWidth(plain) <= safeRenderWidth(80));
  // 居中：左右留白差值不超过 1 列。
  assert.ok(Math.abs(leading - trailing) <= 1);
  // 胶囊背景包含文本两侧各一格，因此区间宽度比文本多 2 列，且右端就是整行末尾。
  assert.equal(slot.region.columnEnd - slot.region.columnStart + 1, labelWidth + 2);
  assert.equal(slot.region.columnEnd, displayWidth(plain));
  assert.equal(slot.region.rowStart, 0);
  assert.equal(slot.region.rowEnd, 0);
  assert.equal(slot.region.owner, 'composer');
  assert.deepEqual(slot.region.target, { kind: 'composer', control: 'scroll_bottom' });
  assert.equal(slot.region.hover, 'highlight');
});

test('narrow terminals clamp the control to one line and keep the hit range on the visible text', () => {
  const width = 6;
  const slot = render({}, width);
  const plain = stripAnsi(slot.line);

  assert.equal(plain.includes('\n'), false);
  assert.ok(displayWidth(plain) <= safeRenderWidth(width));
  assert.ok(slot.region.columnStart >= 1);
  assert.ok(slot.region.columnEnd <= displayWidth(plain));
  assert.ok(displayWidth(plain.trim()) >= 1);
});

test('hover changes only styling and keeps text and hit range unchanged', () => {
  const normal = render({ hovered: false });
  const hovered = render({ hovered: true });

  assert.notEqual(normal.line, hovered.line);
  assert.equal(stripAnsi(normal.line), stripAnsi(hovered.line));
  assert.deepEqual(normal.region, hovered.region);
});

test('mouse interaction off keeps the label visible without a hit region', () => {
  const slot = render({ mouseInteractionEnabled: false });

  assert.equal(stripAnsi(slot.line).trim(), '回到底部');
  assert.equal(slot.region, null);
});

test('the slot shares the region key derivation with the router', () => {
  assert.equal(SCROLL_BOTTOM_REGION_KEY, 'composer:composer:scroll_bottom');
});
