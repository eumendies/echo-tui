const assert = require('node:assert/strict');
const test = require('node:test');

const {TranscriptSelectionController} = require('../../src/render-fullscreen/transcript/selection-controller');

const BACKGROUND = '48;5;23';
const BACKGROUND_SGR = `\x1b[${BACKGROUND}m`;

function line(key, text = key, row = 0) {
  return {source: {kind: 'decoration', key}, row, text};
}

function frame(lines, overrides = {}) {
  return {lines, columns: 40, rows: lines.length, topRow: 1, ...overrides};
}

function createController(lines = [line('cc'), line('dd'), line('ee')], overrides = {}) {
  const controller = new TranscriptSelectionController();
  controller.syncGeometry(frame(lines, overrides));
  return controller;
}

test('a click only positions the anchor and copies nothing', () => {
  const controller = createController();

  controller.beginSelection(2, 3);
  assert.equal(controller.hasSelection(), false);
  assert.equal(controller.endSelection(2, 3), null);
});

/** 验证无选区或单击收尾都不产生复制内容，且单击结束后不会随滚动扩展。 */
test('finishing an empty selection returns null and stops following scroll', () => {
  const controller = createController();

  assert.equal(controller.finishSelection(), null);
  controller.beginSelection(2, 1);
  assert.equal(controller.finishSelection(), null);

  controller.syncGeometry(frame([line('bb'), line('cc'), line('dd')]));
  controller.resyncDragged();

  assert.equal(controller.hasSelection(), false);
  assert.equal(controller.finishSelection(), null);
});

/** 验证无释放坐标收尾后仍保留高亮，但不再跟随视口滚动。 */
test('finishing a selection retains its text and highlight without following scroll', () => {
  const controller = createController();
  controller.beginSelection(2, 1);
  controller.updateSelection(2, 2);

  assert.equal(controller.finishSelection(), 'dd');
  assert.equal(controller.hasSelection(), true);

  controller.syncGeometry(frame([line('bb'), line('cc'), line('dd')]));
  controller.resyncDragged();

  const lines = controller.highlight(['bb', 'cc', 'dd'], BACKGROUND);
  assert.equal(lines[1], 'cc');
  assert.ok(lines[2].includes(BACKGROUND_SGR));
  assert.equal(controller.finishSelection(), 'dd');
});

/** 验证正常释放先应用不同于最近拖动位置的行列坐标。 */
test('ending a selection updates the head using the release coordinates', () => {
  const controller = createController();
  controller.beginSelection(1, 1);
  controller.updateSelection(1, 2);

  assert.equal(controller.endSelection(3, 1), 'cc\ndd\ne');
});

test('updating before any press reports no edge and changes nothing', () => {
  const controller = createController();

  assert.equal(controller.updateSelection(1, 1), null);
  assert.equal(controller.hasSelection(), false);
});

test('pressing inside the streaming tail clears the selection instead of starting one', () => {
  const controller = createController([line('aa')], {rows: 2});
  controller.beginSelection(1, 1);
  assert.equal(controller.endSelection(1, 2), 'aa');

  controller.beginSelection(2, 3);

  assert.equal(controller.hasSelection(), false);
  assert.equal(controller.endSelection(2, 3), null);
});

test('dragging up to the first row reports an upward edge', () => {
  const controller = createController();

  controller.beginSelection(3, 4);
  assert.equal(controller.updateSelection(2, 4), null);
  assert.equal(controller.updateSelection(1, 4), 'up');
});

test('dragging inside the first row never counts as leaving the window upward', () => {
  const controller = createController();

  // 首行即屏幕首行：从首行按下再横向拖动只是普通选字。
  controller.beginSelection(1, 3);
  assert.equal(controller.updateSelection(1, 20), null);

  // 先到过更下方再回到首行，才说明用户确实在向上拖。
  controller.updateSelection(3, 20);
  assert.equal(controller.updateSelection(1, 20), 'up');
});

test('dragging past the last window row reports a downward edge', () => {
  const controller = createController();

  controller.beginSelection(1, 2);
  assert.equal(controller.updateSelection(3, 2), null);
  assert.equal(controller.updateSelection(4, 2), 'down');
});

test('crossing a window edge selects whole lines instead of the pointer column', () => {
  const controller = createController();

  // 拖到窗口上方之外：首行从第 1 列整行选中。
  controller.beginSelection(3, 2);
  controller.updateSelection(0, 2);
  assert.equal(controller.endSelection(0, 2), 'cc\ndd\nee');

  // 拖到窗口下方之外：末行一直选到行尾。
  controller.beginSelection(1, 2);
  controller.updateSelection(9, 2);
  assert.equal(controller.endSelection(9, 2), 'c\ndd\nee');
});

test('scrolling while the pointer is outside re-clamps the head to the new boundary', () => {
  const controller = createController();
  controller.beginSelection(3, 1);
  controller.updateSelection(0, 1);

  // 视口上移一行，选区头必须跟着贴到新首行。
  controller.syncGeometry(frame([line('bb'), line('cc'), line('dd')]));
  controller.resyncDragged();

  const lines = controller.highlight(['bb', 'cc', 'dd'], BACKGROUND);
  assert.ok(lines[0].includes(BACKGROUND_SGR));
  assert.ok(lines[2].includes(BACKGROUND_SGR));
});

/** 验证自动滚动重算的终点不会在无释放坐标收尾时被后续帧几何覆盖。 */
test('finishing preserves the head recalculated by autoscroll', () => {
  const controller = createController([line('bb'), line('cc'), line('dd')]);
  controller.beginSelection(1, 2);
  assert.equal(controller.updateSelection(4, 2), 'down');

  controller.syncGeometry(frame([line('cc'), line('dd'), line('ee')]));
  assert.equal(controller.highlight(['cc', 'dd', 'ee'], BACKGROUND)[2], 'ee');
  controller.resyncDragged();
  assert.ok(controller.highlight(['cc', 'dd', 'ee'], BACKGROUND)[2].includes(BACKGROUND_SGR));

  // 后续帧只同步几何而不重算拖拽；收尾不得用旧指针按新几何再次换算。
  controller.syncGeometry(frame([line('bb'), line('cc'), line('dd')]));
  assert.equal(controller.finishSelection(), 'b\ncc\ndd\nee');
});

test('highlight paints committed rows only and leaves the streaming tail untouched', () => {
  const controller = createController([line('cc'), line('dd')], {rows: 3});
  controller.beginSelection(1, 1);
  assert.equal(controller.updateSelection(3, 5), null);

  const lines = controller.highlight(['cc', 'dd', 'pending'], BACKGROUND);

  assert.ok(lines[0].includes(BACKGROUND_SGR));
  assert.ok(lines[1].includes(BACKGROUND_SGR));
  assert.equal(lines[2], 'pending');
  assert.equal(controller.finishSelection(), 'cc\ndd');
});

test('clearSelection drops both the range and the drag state', () => {
  const controller = createController();
  controller.beginSelection(1, 1);
  controller.updateSelection(3, 4);

  assert.equal(controller.isDragging(), true);
  controller.clearSelection();

  assert.equal(controller.isDragging(), false);
  assert.equal(controller.finishSelection(), null);
  assert.equal(controller.hasSelection(), false);
  // 拖拽状态也被丢弃：之后的滚动不会再拽动已经不存在的选区。
  controller.resyncDragged();
  assert.equal(controller.hasSelection(), false);
});

test('同文行按来源和段内行号高亮，离屏再重读不依赖对象引用', () => {
  const controller = createController([line('a', '同文', 2)], {topRow: 2});
  controller.beginSelection(2, 1);
  assert.equal(controller.endSelection(2, 3), '同文');
  controller.syncGeometry(frame([]));
  controller.syncGeometry(frame([line('b', '同文', 2)]));
  assert.deepEqual(controller.highlight(['同文'], BACKGROUND), ['同文']);
  controller.syncGeometry(frame([line('a', '同文', 1), line('a', '同文', 2)]));
  const lines = controller.highlight(['同文', '同文'], BACKGROUND);
  assert.equal(lines[0], '同文');
  assert.ok(lines[1].includes(BACKGROUND_SGR));
  assert.equal(controller.finishSelection(), '同文');
});

test('向上跨多屏后反向缩选，只复制仍在区间内的纯文本和完整字素', () => {
  const controller = createController([line('d', '第四'), line('e', '末行')], {topRow: 2});
  controller.beginSelection(3, 2);
  assert.equal(controller.updateSelection(2, 4), 'up');
  for (const lines of [
    [line('c', '\x1b[32m第三\x1b[0m  '), line('d', '第四')],
    [line('b', '第二'), line('c', '第三  ')],
    [line('a', '第一'), line('b', '第二')]
  ]) {
    controller.syncGeometry(frame(lines, {topRow: 2}));
    controller.resyncDragged();
  }
  controller.syncGeometry(frame([line('b', '第二'), line('c', '第三  ')], {topRow: 2}));
  controller.resyncDragged();
  controller.updateSelection(3, 3);
  const retained = [];
  controller.remap(p => {
    retained.push(p.source.key);
    return p;
  });
  assert.deepEqual(retained.sort(), ['c', 'd', 'e']);
  assert.equal(controller.finishSelection(), '三\n第四\n末');
  assert.equal(controller.isDragging(), false);
});

test('向下扩选后回到锚点另一侧，保留原始锚点列并丢弃旧终点', () => {
  const controller = createController();
  controller.beginSelection(2, 1);
  controller.updateSelection(4, 2);
  controller.syncGeometry(frame([line('ee'), line('ff'), line('gg')]));
  controller.resyncDragged();
  controller.syncGeometry(frame([line('cc'), line('dd'), line('ee')]));
  controller.resyncDragged();
  assert.equal(controller.updateSelection(1, 2), 'up');
  assert.equal(controller.highlight(['cc', 'dd', 'ee'], BACKGROUND)[2], 'ee');
  assert.equal(controller.finishSelection(), 'cc\nd');
});

test('新窗口与选区之间有未知缺口时不拼接同文行', () => {
  const controller = createController();
  controller.beginSelection(1, 1);
  controller.updateSelection(4, 1);
  controller.syncGeometry(frame([line('other', 'ee'), line('ff')]));
  controller.resyncDragged();
  assert.equal(controller.isDragging(), false);
  assert.equal(controller.finishSelection(), null);
});

test('选区首尾相同仍逐行核验插入、隐藏、同文替换及原位改写', () => {
  for (const middle of [
    [line('insert'), line('dd')], [], [line('replacement', 'dd')], [line('dd', 'changed')]
  ]) {
    const controller = createController();
    controller.beginSelection(1, 1);
    assert.equal(controller.endSelection(3, 2), 'cc\ndd\nee');
    const lines = [line('cc'), ...middle, line('ee')];
    controller.syncGeometry(frame(lines));
    assert.equal(controller.hasSelection(), false);
    assert.equal(controller.finishSelection(), null);
    const text = lines.map(row => row.text);
    assert.deepEqual(controller.highlight(text, BACKGROUND), text);
  }
});

test('部分重叠时也检查首个命中之前的选区内部', () => {
  const controller = createController();
  controller.beginSelection(3, 2);
  controller.updateSelection(1, 1);
  controller.syncGeometry(frame([line('replacement', 'dd'), line('ee')]));
  assert.equal(controller.isDragging(), false);
  assert.equal(controller.finishSelection(), null);
});

test('正式交接迁移全部选中行，继续拖选仍核验原文', () => {
  const controller = createController();
  controller.beginSelection(3, 2);
  controller.updateSelection(1, 1);
  controller.remap(p => ({source: {kind: 'decoration', key: 'final'}, row: ['cc', 'dd', 'ee'].indexOf(p.source.key) + 1}));
  controller.syncGeometry(frame([line('final', 'bb'), line('final', 'cc', 1), line('final', 'dd', 2)]));
  controller.resyncDragged();
  assert.equal(controller.finishSelection(), 'bb\ncc\ndd\nee');
  controller.syncGeometry(frame([line('final', 'changed', 2)]));
  assert.equal(controller.finishSelection(), null);
});

test('离屏中间行失效或多行映射到同一位置，整段取消', () => {
  for (const replacement of [undefined, {source: {kind: 'decoration', key: 'cc'}, row: 0}]) {
    const controller = createController();
    controller.beginSelection(1, 1);
    controller.updateSelection(3, 2);
    controller.syncGeometry(frame([line('ee')]));
    controller.remap(p => p.source.key === 'dd' ? replacement : p);
    assert.equal(controller.isDragging(), false);
    assert.equal(controller.finishSelection(), null);
  }
});

test('单行窗口仅在同一来源的行号紧邻时允许无重叠扩选', () => {
  for (const row of [1, 2, 4]) {
    const controller = createController([line('body', 'start')]);
    controller.beginSelection(1, 2);
    controller.updateSelection(2, 1);
    controller.syncGeometry(frame([line('body', 'next', row)]));
    controller.resyncDragged();
    assert.equal(controller.finishSelection(), row === 1 ? 'tart\nnext' : null);
  }
});
