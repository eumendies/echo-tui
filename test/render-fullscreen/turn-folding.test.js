const test = require('node:test');
const assert = require('node:assert/strict');
const {createTuiTheme} = require('../../src/config/theme-config');
const {stripAnsi} = require('../../src/render/layout');
const {appendLines, createLineBuffer, takeConversationTailWithIndex} = require('../../src/render-fullscreen/transcript/line-buffer');
const {TurnFoldingController} = require('../../src/render-fullscreen/transcript/turn-folding');

const state = {theme: createTuiTheme({}), width: 80, mainTranscript: {}, mainTurnActive: false, mouseInteractionEnabled: true};

function example() {
  const buffer = createLineBuffer(8);
  const folding = new TurnFoldingController(buffer);
  for (const [role, lines] of [['user', ['提问']], ['reasoning_summary', ['推理', '步骤一', '步骤二', '']], ['assistant', ['回答']]]) {
    folding.trackBlock({role, text: lines.join('\n')}, lines.length);
    folding.sync({...state, mainTurnActive: true}, false, appendLines(buffer, lines));
  }
  return {buffer, folding};
}

test('运行和回看期间不替换原行，普通帧和追加不重建已发布的投影', () => {
  const {buffer, folding} = example();
  assert.equal(folding.sync({...state, mainTurnActive: true}, false), 0);
  assert.equal(folding.sync(state, true), 0);
  assert.equal(folding.visibleLines, buffer.lines);
  assert.equal(folding.sync(state, false), null);
  const visible = folding.visibleLines;
  assert.deepEqual(visible.map(stripAnsi), ['提问', '▸ 运行过程', '', '回答']);
  assert.equal(folding.sync(state, false), 0);
  assert.equal(folding.sync(state, false, appendLines(buffer, ['追加'])), 0);
  assert.equal(folding.visibleLines, visible);
  assert.equal(visible.at(-1), '追加');
  assert.equal(folding.sync({...state, mouseInteractionEnabled: false}, false), null);
  assert.equal(folding.visibleLines, buffer.lines);
});

test('裁剪按可见行平移选区：部分裁掉隐藏内容时保留标题，全部裁掉时去掉两个控件行', () => {
  const {buffer, folding} = example();
  folding.sync(state, false);
  const delta = appendLines(buffer, ['一', '二', '三', '四', '五']);
  assert.equal(delta.trimmed, 3);
  assert.equal(folding.sync(state, true, delta), -1);
  assert.deepEqual(folding.visibleLines.slice(0, 3).map(stripAnsi), ['▸ 运行过程', '', '回答']);
  assert.equal(folding.sync(state, true, appendLines(buffer, ['六', '七'])), -2);
  assert.equal(folding.visibleLines, buffer.lines);
  assert.equal(folding.visibleLines[0], '回答');
});

test('只接受本帧露出的入口，返回标题与点击行，切换后立即作废旧键', () => {
  const {folding} = example();
  folding.sync(state, false);
  const controls = (height, overlay) => folding.renderFoldControls(
    takeConversationTailWithIndex(folding.visibleLines, [], height), 2, state, overlay);
  const [title] = controls(4);
  const key = title.target.key;
  assert.deepEqual(controls(4, {topRow: 1, columnStart: 1, lines: [' '.repeat(20)]}), []);
  assert.equal(folding.toggle(key, state), null);
  assert.deepEqual(controls(4, {takesFocus: true}), []);
  assert.equal(folding.toggle(key, state), null);
  assert.equal(controls(4)[0].target.key, key);
  assert.deepEqual(folding.toggle(key, state), {titleRow: 1, row: 1});
  assert.equal(folding.toggle(key, state), null);
  const [end] = controls(3);
  assert.deepEqual(folding.toggle(end.target.key, state), {titleRow: 1, row: 0});
  assert.equal(folding.toggle(end.target.key, state), null);
});
