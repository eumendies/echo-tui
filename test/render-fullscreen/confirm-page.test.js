const test = require('node:test');
const assert = require('node:assert/strict');

const {createTuiTheme} = require('../../src/config/theme-config');
const {displayWidth, safeRenderWidth, stripAnsi} = require('../../src/render/layout');
const {renderPageSurface} = require('../../src/render-fullscreen/surfaces');

const theme = createTuiTheme({});
const CONFIRM = {
  kind: 'confirm',
  title: '/resume 删除会话',
  bodyLines: ['将永久删除：主题预览与对比度', '更新时间：2026-05-11 10:02', '删除后不可恢复。'],
  confirmLabel: '删除',
  cancelLabel: '返回'
};

function render(surface = CONFIRM, options = {}) {
  const layout = renderPageSurface(surface, {width: 80, rows: 20, theme, view: {focusedPane: 'list', scroll: {}}, ...options});
  assert.notEqual(layout, null);
  return layout;
}

test('confirm surfaces render as a full page with title, body and hints', () => {
  const layout = render();
  const text = layout.lines.map(stripAnsi);

  assert.equal(layout.lines.length, 20);
  assert.equal(layout.showCursor, false);
  // 没有页眉：首行即页面标题。
  assert.match(text[0], /^ {3}\/resume 删除会话$/);
  assert.match(text[1], /^ {3}─+$/);
  assert.match(text.join('\n'), /将永久删除：主题预览与对比度/);
  assert.match(text.join('\n'), /删除后不可恢复。/);
  assert.match(text[19], /Enter 删除/);
  assert.match(text[19], /Esc 返回/);
  for (const line of layout.lines) {
    assert.ok(displayWidth(line) <= safeRenderWidth(80));
  }
});

test('hints never advertise browse actions on a confirm page', () => {
  const hints = stripAnsi(render().lines[19]);

  assert.equal(hints.includes('PgUp'), false);
  assert.equal(hints.includes('→'), false);
  assert.equal(hints.includes('选择'), false);
});

test('tiny terminals degrade to a single resize hint', () => {
  const layout = render(CONFIRM, {width: 24, rows: 10});

  assert.match(stripAnsi(layout.lines[0]), /Resize terminal · Esc/);
});
