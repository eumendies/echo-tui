const assert = require('node:assert/strict');
const test = require('node:test');

const {TranscriptSelectionController} = require('../../src/render-fullscreen/transcript/selection-controller');

const BACKGROUND = '48;5;23';
const BACKGROUND_SGR = `\x1b[${BACKGROUND}m`;
const BUFFER = ['aa', 'bb', 'cc', 'dd', 'ee'];

function createController(overrides = {}) {
  const controller = new TranscriptSelectionController();
  controller.syncGeometry({
    bufferLines: BUFFER,
    window: {lines: BUFFER.slice(2), firstIndex: 2, committedCount: 3},
    columns: 40,
    rows: 3,
    topRow: 1,
    ...overrides
  });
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

  controller.syncGeometry({
    bufferLines: BUFFER,
    window: {lines: BUFFER.slice(1, 4), firstIndex: 1, committedCount: 3},
    columns: 40,
    rows: 3,
    topRow: 1
  });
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

  controller.syncGeometry({
    bufferLines: BUFFER,
    window: {lines: BUFFER.slice(1, 4), firstIndex: 1, committedCount: 3},
    columns: 40,
    rows: 3,
    topRow: 1
  });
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
  const controller = createController({window: {lines: ['aa', 'pending'], firstIndex: 0, committedCount: 1}});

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

  // 视口上移一行：窗口从下标 1 开始，选区头必须跟着贴到新首行。
  controller.syncGeometry({
    bufferLines: BUFFER,
    window: {lines: BUFFER.slice(1, 4), firstIndex: 1, committedCount: 3},
    columns: 40,
    rows: 3,
    topRow: 1
  });
  controller.resyncDragged();

  const lines = controller.highlight(['bb', 'cc', 'dd'], BACKGROUND);
  assert.ok(lines[0].includes(BACKGROUND_SGR));
  assert.ok(lines[2].includes(BACKGROUND_SGR));
});

/** 验证自动滚动重算的终点不会在无释放坐标收尾时被后续帧几何覆盖。 */
test('finishing preserves the head recalculated by autoscroll', () => {
  const controller = createController({window: {lines: BUFFER.slice(1, 4), firstIndex: 1, committedCount: 3}});
  controller.beginSelection(1, 2);
  assert.equal(controller.updateSelection(4, 2), 'down');

  controller.syncGeometry({
    bufferLines: BUFFER,
    window: {lines: BUFFER.slice(2, 5), firstIndex: 2, committedCount: 3},
    columns: 40,
    rows: 3,
    topRow: 1
  });
  assert.equal(controller.highlight(['cc', 'dd', 'ee'], BACKGROUND)[2], 'ee');
  controller.resyncDragged();
  assert.ok(controller.highlight(['cc', 'dd', 'ee'], BACKGROUND)[2].includes(BACKGROUND_SGR));

  // 后续帧只同步几何而不重算拖拽；收尾不得用旧指针按新几何再次换算。
  controller.syncGeometry({
    bufferLines: BUFFER,
    window: {lines: BUFFER.slice(1, 4), firstIndex: 1, committedCount: 3},
    columns: 40,
    rows: 3,
    topRow: 1
  });
  assert.equal(controller.finishSelection(), 'b\ncc\ndd\nee');
});

/** 验证拖拽中的缓冲裁剪仍平移选区，收尾时复制平移后的文本。 */
test('finishing retains a selection shifted by buffer trimming during a drag', () => {
  const controller = createController();
  controller.beginSelection(1, 1);
  controller.updateSelection(3, 2);
  controller.shift(-2);
  controller.syncGeometry({
    bufferLines: BUFFER.slice(2),
    window: {lines: BUFFER.slice(2), firstIndex: 0, committedCount: 3},
    columns: 40,
    rows: 3,
    topRow: 1
  });

  assert.equal(controller.finishSelection(), 'cc\ndd\nee');
});

test('buffer trimming shifts the selection by the dropped line count', () => {
  const controller = createController();
  controller.beginSelection(3, 1);
  controller.endSelection(3, 2);
  controller.shift(-2);

  // 头部丢了 2 行：同一段文本现在落在下标 2，窗口只剩它一行时仍必须被选中。
  controller.syncGeometry({
    bufferLines: BUFFER.slice(2),
    window: {lines: ['ee'], firstIndex: 2, committedCount: 1},
    columns: 40,
    rows: 1,
    topRow: 1
  });

  assert.equal(controller.hasSelection(), true);
  assert.ok(controller.highlight(['ee'], BACKGROUND)[0].includes(BACKGROUND_SGR));
});

test('a selection trimmed away entirely is dropped', () => {
  const controller = createController();
  controller.beginSelection(1, 1);
  controller.endSelection(3, 2);

  controller.shift(-9);

  assert.equal(controller.hasSelection(), false);
  assert.deepEqual(controller.highlight(['cc', 'dd', 'ee'], BACKGROUND), ['cc', 'dd', 'ee']);
});

test('highlight paints committed rows only and leaves the streaming tail untouched', () => {
  const controller = createController({window: {lines: ['cc', 'dd', 'pending'], firstIndex: 2, committedCount: 2}});
  controller.beginSelection(1, 1);
  controller.updateSelection(2, 5);

  const lines = controller.highlight(['cc', 'dd', 'pending'], BACKGROUND);

  assert.ok(lines[0].includes(BACKGROUND_SGR));
  assert.ok(lines[1].includes(BACKGROUND_SGR));
  assert.equal(lines[2], 'pending');
});

test('clearSelection drops both the range and the drag state', () => {
  const controller = createController();
  controller.beginSelection(1, 1);
  controller.updateSelection(3, 4);

  controller.clearSelection();

  assert.equal(controller.hasSelection(), false);
  // 拖拽状态也被丢弃：之后的滚动不会再拽动已经不存在的选区。
  controller.resyncDragged();
  assert.equal(controller.hasSelection(), false);
});
