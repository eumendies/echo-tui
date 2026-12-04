'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
const {stripVTControlCharacters: strip} = require('node:util');
const {createSessionTabsDemo} = require('../../../scripts/demos/session-tabs');
const {createMouseFilter} = require('../../../scripts/demos/resume-popover-input');

function setup({width = 100, height = 18, ...options} = {}) {
  const demo = createSessionTabsDemo(options);
  const frame = () => demo.frame(width, height);
  const key = (name, text) => demo.handleKey({name}, width, height, text);
  const click = (target, inList = false) => {
    const hit = frame().hits.find((entry) => entry.target === target && (!inList || entry.row > 0));
    assert.ok(hit, `missing mouse target: ${target}`);
    demo.handleMouse({button: 'click', row: hit.row, column: hit.start}, width, height);
  };
  return {demo, frame, key, click, resize(w, h = height) { width = w; height = h; }};
}

const banner = (frame) => strip(frame.lines[0]);
const screen = (frame) => frame.lines.map(strip).join('\n');
const composer = (frame) => strip(frame.lines[frame.footerTop + 1]);
const columns = (text) => Array.from(strip(text), (ch) => /[\u2e80-\ua4cf\uff01-\uff60]/u.test(ch) ? 2 : 1).reduce((sum, n) => sum + n, 0);
// 活动标签有自己的 RGB 档位底色，它不是扫光；扫光格只在运行中标签上。
const ACTIVE_TAB_BACKGROUND = '61;89;92';
const litColumns = (line) => Array.from(line.matchAll(/\x1b\[[\d;]*?48;2;(\d+);(\d+);(\d+)[\d;]*m([^\x1b]+)\x1b\[0m/g), (match) => {
  if (`${match[1]};${match[2]};${match[3]}` === ACTIVE_TAB_BACKGROUND) return [];
  const start = columns(line.slice(0, match.index));
  return Array.from({length: columns(match[4])}, (_, i) => start + i);
}).flat();
const tabBoxes = ({hits, targets}) => targets.filter(Number.isInteger).map((id) => {
  const owned = hits.filter(({row, target}) => row === 0 && target === id);
  const close = hits.find(({target, start}) => target === 'close' && start === owned.at(-1).end);
  return {id, start: owned[0].start, end: close?.end ?? owned.at(-1).end};
});

test('默认单行顶部标签；键盘切换恢复各自的草稿、光标和状态行', () => {
  const {frame, key, click} = setup({scenario: 'overflow'});
  assert.match(banner(frame()), /重构状态面板.*× +排查测试 +文档整理.*\+.*⋯/);
  assert.doesNotMatch(banner(frame()), /[│|◐◓◑◒]/);
  for (const [id, title] of [[1, '重构状态面板'], [2, '排查测试'], [3, '文档整理']]) {
    const start = frame().hits.find(({target}) => target === id).start;
    assert.equal(columns(banner(frame()).split(title)[0]), start + 1);
  }
  assert.match(frame().lines[0], /48;2;61;89;92;1m 重构状态面板/);
  key('x', '甲');
  key('left');
  const editing = frame();
  assert.equal(composer(editing), ' › 接着看宽甲屏的布局');
  key('f6');
  assert.equal(frame().caret, undefined);
  key('right');
  key('return');
  assert.match(screen(frame()), /帮我看下为什么/);
  assert.doesNotMatch(composer(frame()), /甲/);
  key('b', '乙');
  click(1);
  assert.equal(composer(frame()), composer(editing));
  assert.deepEqual(frame().caret, editing.caret);
  assert.match(strip(frame().lines.at(-1)), /ctx 41%/);
  click(2);
  assert.equal(composer(frame()), ' › 乙');
});

test('标签等宽贴合；关闭位仅在选中时显示，切换不会移动相邻标签与控件', () => {
  const {demo, frame, click, resize} = setup();
  const controls = () => frame().hits.filter(({target}) => target === 'new' || target === 'list');
  const close = () => frame().hits.find(({target}) => target === 'close');
  for (const width of [54, 75, 100, 160]) {
    resize(width);
    const boxes = tabBoxes(frame());
    assert.ok(boxes.length >= 2);
    const tabWidth = boxes[0].end - boxes[0].start;
    boxes.forEach(({start, end}, index) => {
      assert.equal(end - start, tabWidth);
      if (index) assert.equal(start, boxes[index - 1].end);
    });
    const buttons = controls();
    click(1);
    assert.equal(close().start, boxes[0].end - 3);
    const spare = boxes[1].end - 3;
    demo.handleMouse({button: 'click', row: 0, column: spare}, width, 18);
    assert.equal(close().start, spare);
    assert.deepEqual(tabBoxes(frame()), boxes);
    assert.deepEqual(controls(), buttons);
    assert.equal((banner(frame()).match(/×/g) ?? []).length, 1);
  }
});

test('从更多列表选择隐藏标签后，可见窗口不会随邻近标签切换而移动', () => {
  const {frame, click, key} = setup({scenario: 'overflow'});
  click('list');
  key('end');
  key('return');
  const boxes = tabBoxes(frame());
  assert.equal(boxes.at(-1).id, 9);
  assert.notEqual(boxes[0].id, 1);
  click(boxes[0].id);
  assert.deepEqual(tabBoxes(frame()), boxes);
  click(9);
  assert.deepEqual(tabBoxes(frame()), boxes);
});

test('从列表点击分屏按钮保留左栏焦点，点击右栏恢复草稿和光标，发送仅影响右栏', () => {
  const {demo, frame, click, key} = setup();
  const mouse = (button, row, column) => demo.handleMouse({button, row, column}, 100, 18);
  click(3);
  key('x', '右栏草稿甲');
  key('left');
  key('x', '乙');
  click(1);
  key('x', '左');
  click('list');
  const action = frame().hits.find(({action, target}) => action === 'split' && target === 3);
  assert.ok(action);
  mouse('click', action.row, action.start);
  const left = frame();
  assert.deepEqual(left.panes.map(({id}) => id), [1, 3]);
  assert.equal(left.panes[0].end - left.panes[0].start, left.panes[1].end - left.panes[1].start);
  assert.match(strip(left.lines[1]), /› 重构状态面板.*│.*文档整理/);
  assert.match(composer(left), /发往「重构状态面板」.*接着看宽左屏的布局/);
  mouse('wheel-down', left.transcriptTop, left.panes[1].start + 1);
  const scrolled = frame();
  assert.deepEqual(scrolled.panes[0].transcript, left.panes[0].transcript);
  assert.equal(scrolled.panes[1].transcript.top, 3);
  assert.deepEqual(scrolled.caret, left.caret);
  assert.equal(composer(scrolled), composer(left));
  mouse('click', 1, scrolled.panes[1].start + 1);
  assert.match(strip(frame().lines[1]), /│.*› 文档整理/);
  assert.match(composer(frame()), /发往「文档整理」.*右栏草稿乙甲/);
  key('x', '丙');
  assert.match(composer(frame()), /右栏草稿乙丙甲/);
  key('return');
  assert.ok(frame().panes[1].transcript.rows.some(({text}) => text.includes('右栏草稿乙丙甲')));
  assert.deepEqual(frame().panes[0].transcript, left.panes[0].transcript);
  key('f7');
  assert.equal(composer(frame()), composer(left));
  assert.deepEqual(frame().caret, left.caret);
});

test('后台回复能更新右栏且不抢焦点；选择右栏才清除顶部未读色', () => {
  const {demo, frame, key, click} = setup();
  click('list');
  key('down');
  key('s');
  const before = frame();
  for (let i = 0; i < 5; i++) assert.ok(demo.tick());
  const completed = frame();
  assert.deepEqual(completed.panes[0].transcript, before.panes[0].transcript);
  assert.match(screen(completed), /应该看到完整的回复/);
  assert.match(completed.lines[0], /38;2;96;210;165;48;5;234m 排查测试/);
  assert.deepEqual(completed.caret, before.caret);
  assert.equal(composer(completed), composer(before));
  click(2);
  assert.deepEqual(frame().panes.map(({id}) => id), [1, 2]);
  assert.match(composer(frame()), /发往「排查测试」/);
  click(1);
  assert.match(frame().lines[0], /38;2;130;150;168;48;5;234m 排查测试/);
});

test('窄屏回退保持配对与滚动锚点；退出分屏保留焦点及双方草稿', () => {
  const {demo, frame, click, key, resize} = setup();
  click('list');
  key('down');
  key('down');
  key('s');
  key('f7');
  key('x', '等待审核');
  key('left');
  key('pagedown');
  const before = frame();
  resize(79);
  assert.deepEqual(frame().panes.map(({id}) => id), [3]);
  assert.match(strip(frame().lines[frame().footerTop]), /已折叠/);
  assert.equal(composer(frame()), composer(before));
  key('f7');
  assert.deepEqual(frame().panes.map(({id}) => id), [1]);
  key('f7');
  resize(100);
  assert.deepEqual(frame().lines, before.lines);
  assert.deepEqual(frame().caret, before.caret);
  const exit = frame().hits.find(({target}) => target === 'exit-split');
  demo.handleMouse({button: 'click', row: exit.row, column: exit.start}, 100, 18);
  assert.deepEqual(frame().panes.map(({id}) => id), [3]);
  assert.match(composer(frame()), /等待审核/);
  click(1);
  assert.match(composer(frame()), /接着看宽屏的布局/);
  click(3);
  key('x', '甲');
  assert.match(composer(frame()), /等待审甲核/);
});

test('分屏列表浮层只覆盖自身矩形；替换当前栏和关闭标签不影响另一栏', () => {
  const {demo, frame, click, key} = setup({width: 140, scenario: 'overflow'});
  click('list');
  key('end');
  key('s');
  const split = frame();
  assert.deepEqual(split.panes.map(({id}) => id), [1, 9]);
  click('list');
  const overlay = frame();
  const {start, end, top, bottom} = overlay.listBounds;
  const cellChars = (line) => Array.from(strip(line), (ch) => ch + (columns(ch) === 2 ? '\0' : '')).join('');
  for (let row = top; row < bottom; row++) {
    const before = cellChars(split.lines[row]).padEnd(139);
    const after = cellChars(overlay.lines[row]).padEnd(139);
    const left = before[start] === '\0' ? start - 1 : start;
    const right = before[end] === '\0' ? end + 1 : end;
    assert.equal(after.slice(0, left), before.slice(0, left));
    assert.equal(after.slice(right), before.slice(right));
  }
  assert.deepEqual(overlay.panes.map(({transcript}) => transcript), split.panes.map(({transcript}) => transcript));
  demo.handleMouse({button: 'click', row: 1, column: split.panes[1].start + 1}, 140, 18);
  assert.deepEqual(frame().lines, split.lines);
  key('f7');
  click(3);
  assert.deepEqual(frame().panes.map(({id}) => id), [1, 3]);
  key('x', '不应无提示关闭');
  click('close');
  assert.match(screen(frame()), /有未发送草稿/);
  key('escape');
  assert.deepEqual(frame().panes.map(({id}) => id), [1, 3]);
  click('close');
  key('right');
  key('return');
  assert.deepEqual(frame().panes.map(({id}) => id), [1]);
  assert.ok(!frame().targets.includes(3));
  click('list');
  key('down');
  key('s');
  assert.equal(frame().panes.length, 2);
  key('f8');
  assert.deepEqual(frame().panes.map(({id}) => id), [1]);
});

test('细粒度扫光从中央向两侧移动，后台完成后只用标题颜色提示未读', () => {
  const {demo, frame, click} = setup();
  const before = frame();
  assert.ok(demo.tick());
  const tab = before.hits.filter(({target}) => target === 2);
  const left = tab[0].start;
  const right = tab.at(-1).end - 1;
  const begin = litColumns(before.lines[0]);
  assert.ok(begin.includes(Math.round((left + right) / 2)));
  assert.ok(begin[0] > left && begin.at(-1) < right);
  const swept = new Set();
  let maxShades = 0;
  for (let i = 1; i <= 40; i++) {
    assert.ok(demo.animate());
    const view = frame();
    const lit = litColumns(view.lines[0]);
    if (i === 19) {
      assert.equal(lit[0], left);
      assert.equal(lit.at(-1), right);
      assert.ok(!lit.includes(Math.round((left + right) / 2)));
    }
    if (i >= 30 && i < 40) assert.deepEqual(lit, []);
    if (i === 40) assert.deepEqual(lit, begin);
    if (i < 30) {
      swept.add(view.lines[0]);
      const shades = new Set(Array.from(view.lines[0].matchAll(/48;2;(\d+);(\d+);(\d+)[\d;]*m/g),
        (m) => `${m[1]};${m[2]};${m[3]}`).filter((shade) => shade !== ACTIVE_TAB_BACKGROUND));
      maxShades = Math.max(maxShades, shades.size);
    }
    assert.equal(banner(view), banner(before));
    assert.deepEqual(view.lines.slice(1), before.lines.slice(1));
    assert.deepEqual(view.hits, before.hits);
    assert.deepEqual(view.caret, before.caret);
  }
  assert.ok(swept.size >= 25, '不应只在少数固定档位跳变');
  assert.ok(maxShades >= 4, '扫过边缘时同一帧内应有多级渐变');
  for (let i = 0; i < 4; i++) assert.ok(demo.tick());
  assert.equal(demo.tick(), false);
  assert.equal(demo.animate(), false);
  assert.match(frame().lines[0], /38;2;96;210;165;48;5;234m 排查测试/);
  assert.equal(banner(frame()), banner(before));
  assert.deepEqual(litColumns(frame().lines[0]), []);
  assert.deepEqual(frame().caret, before.caret);
  demo.handleMouse({button: 'move', row: 0, column: left}, 100, 18);
  assert.match(frame().lines[0], /38;2;96;210;165;48;2;52;66;76m 排查测试/);
  demo.handleMouse({button: 'move', row: 1, column: left}, 100, 18);
  click('list');
  const entry = frame().hits.find(({row, target}) => row > 0 && target === 2);
  assert.match(frame().lines[entry.row], /38;2;96;210;165;48;5;236m排查测试/);
  assert.doesNotMatch(screen(frame()), /●/);
  click(2);
  assert.match(frame().lines[0], /38;2;0;200;220;48;2;61;89;92;1m 排查测试/);
  assert.match(screen(frame()), /应该看到完整的回复/);
  click(1);
  assert.match(frame().lines[0], /38;2;130;150;168;48;5;234m 排查测试/);
});

test('悬停只高亮指针下的标签，不切换会话，也不盖掉进行中的扫光', () => {
  const {demo, frame} = setup();
  const before = frame();
  const hit = (id) => before.hits.find(({target}) => target === id);
  const move = (row, column) => demo.handleMouse({button: 'move', row, column}, 100, 18);
  assert.ok(move(0, hit(3).start));
  const hovered = frame();
  assert.match(hovered.lines[0], /48;2;52;66;76m 文档整理/);
  assert.match(hovered.lines[0], /48;2;61;89;92;1m 重构状态面板/);
  assert.equal(banner(hovered), banner(before));
  assert.deepEqual(hovered.lines.slice(1), before.lines.slice(1));
  assert.deepEqual(hovered.caret, before.caret);
  assert.ok(move(0, hit(2).start));
  const runningHover = frame().lines[0];
  assert.match(runningHover, /48;2;52;66;76m/);
  assert.doesNotMatch(runningHover, /48;2;52;66;76m 文档整理/);
  assert.ok(demo.animate());
  assert.notEqual(frame().lines[0], runningHover);
  assert.ok(move(1, hit(2).start));
  assert.doesNotMatch(frame().lines[0], /48;2;52;66;76m/);
  assert.equal(move(2, hit(2).start), false);
});

test('仅开启 motion 的样例收到 SGR 悬停事件；点击和滚轮不受影响', () => {
  const capture = (options) => {
    const keys = [], events = [];
    const parser = createMouseFilter((data) => keys.push(data), (event) => events.push(event), options);
    parser.feed('a\x1b[<35;');
    parser.feed('15;1M\x1b[<0;10;1M\x1b[<65;5;5M');
    parser.stop();
    return {keys, events};
  };
  const current = capture({motion: true});
  assert.deepEqual(current.keys, ['a']);
  assert.deepEqual(current.events, [{button: 'move', row: 0, column: 14}, {button: 'click', row: 0, column: 9}, {button: 'wheel-down', row: 4, column: 4}]);
  assert.deepEqual(capture(), {keys: ['a'], events: current.events.slice(1)});
});

test('会话切换和宽窄屏缩放不改变历史消息锚点；可以回到底部', () => {
  const {demo, frame, key, click, resize} = setup({height: 14});
  click(3);
  assert.match(screen(frame()), /整理一下这周的界面改动/);
  demo.handleMouse({button: 'wheel-down', row: frame().transcriptTop, column: 5}, 100, 14);
  const visible = frame().lines[frame().transcriptTop];
  assert.match(strip(visible), /保留当前任务/);
  click(1);
  click(3);
  assert.equal(frame().lines[frame().transcriptTop], visible);
  resize(32);
  assert.match(screen(frame()), /历史消息/);
  resize(100);
  assert.equal(frame().lines[frame().transcriptTop], visible);
  key('end');
  assert.doesNotMatch(screen(frame()), /历史消息 · End/);
  assert.match(screen(frame()), /文档目录已列好/);
});

test('窄屏溢出列表支持键盘、滚轮和点击，且不挪动对话或输入行', () => {
  const {demo, frame, key, click} = setup({width: 30, height: 11, scenario: 'overflow'});
  const before = frame();
  assert.match(banner(before), /重构状态面板.*×.*\+.*⋯/);
  assert.doesNotMatch(banner(before), /排查测试|文档整理/);
  key('f6');
  key('down');
  assert.equal(frame().footerTop, before.footerTop);
  assert.equal(frame().transcriptTop, before.transcriptTop);
  assert.deepEqual(frame().transcript, before.transcript);
  assert.match(screen(frame()), /会话标签/);
  assert.equal(frame().listCapacity, 2);
  key('end');
  assert.match(screen(frame()), /9\/9/);
  assert.match(screen(frame()), /梳理状态栏文案/);
  key('escape');
  key('f6');
  assert.deepEqual(frame().caret, before.caret);
  click('list');
  const firstItem = frame().hits.find(({row}) => row > 0);
  demo.handleMouse({button: 'wheel-down', row: firstItem.row, column: firstItem.start}, 30, 11);
  assert.match(screen(frame()), /4\/9/);
  assert.deepEqual(frame().transcript, before.transcript);
  click(4, true);
  assert.match(banner(frame()), /迁移布局说/);
  assert.match(screen(frame()), /独立的样例对话/);
});

test('更多浮层四周留白，留白不会选中条目；极矮时优先留下列表与对话', () => {
  const {demo, frame, click, resize} = setup();
  click('list');
  const view = frame();
  const {top, bottom, start, end} = view.listBounds;
  const first = view.hits.find(({row}) => row > 0);
  assert.equal(first.row, top + 2);
  assert.equal(first.start, start + 2);
  assert.equal(first.end, end - 2);
  assert.match(view.lines[top + 1], /会话标签/);
  for (const row of [top, bottom - 1]) {
    assert.ok(view.lines[row].includes(`\x1b[48;5;236m${' '.repeat(end - start)}\x1b[0m`));
  }
  assert.ok(litColumns(view.lines[first.row + 1]).length > 0);
  for (let i = 0; i < 14; i++) assert.ok(demo.animate());
  assert.notDeepEqual(litColumns(frame().lines[first.row + 1]), litColumns(view.lines[first.row + 1]));
  demo.handleMouse({button: 'click', row: first.row + 1, column: start}, 100, 18);
  assert.deepEqual(frame().listBounds, view.listBounds);
  demo.handleMouse({button: 'click', row: bottom, column: start}, 100, 18);
  assert.equal(frame().listBounds, undefined);

  resize(30, 9);
  click('list');
  const short = frame();
  assert.equal(short.listCapacity, 2);
  assert.equal(short.footerTop - short.listBounds.bottom, 2);
  assert.match(short.lines[short.listBounds.top], /会话标签/);
});

test('更多浮层只覆盖自己的矩形，关闭后对话与草稿原位恢复', () => {
  const {demo, frame, click, key} = setup({width: 135, height: 14});
  click('new');
  key(undefined, 'abcdefghijklmnopqrstuvwxyz'.repeat(5));
  key('return');
  key(undefined, '保留这句草稿');
  const before = frame();

  click('list');
  const open = frame();
  const {top, bottom, start, end} = open.listBounds;
  assert.equal(open.transcriptTop, before.transcriptTop);
  assert.deepEqual(open.transcript, before.transcript);
  const underlying = strip(before.lines[top]);
  const composite = strip(open.lines[top]);
  assert.ok(underlying.length > end);
  assert.equal(composite.slice(0, start), underlying.slice(0, start));
  assert.equal(composite.slice(start, end), ' '.repeat(end - start));
  assert.equal(composite.slice(end), underlying.slice(end));
  assert.deepEqual(open.lines.slice(bottom, -1), before.lines.slice(bottom, -1));

  demo.handleKey({name: 'escape', sequence: '\x1b', meta: true}, 135, 14);
  assert.deepEqual(frame().lines, before.lines);
  assert.deepEqual(frame().caret, before.caret);
});

test('关闭有草稿或仍在回复的标签需要确认；可新建并模拟发送', () => {
  const {demo, frame, click, key} = setup();
  const before = frame();
  click('close');
  assert.match(screen(frame()), /有未发送草稿/);
  assert.equal(frame().caret, undefined);
  click(2);
  assert.match(screen(frame()), /关闭「重构状态面板」/);
  key('return');
  assert.deepEqual(frame().caret, before.caret);
  assert.equal(composer(frame()), composer(before));
  click(2);
  click('close');
  assert.match(screen(frame()), /会停止生成/);
  key('right');
  key('return');
  assert.doesNotMatch(banner(frame()), /排查测试/);
  assert.equal(demo.tick(), false);
  click('new');
  assert.match(screen(frame()), /新会话 · 输入消息开始/);
  key(undefined, '新的草稿');
  key('return');
  assert.match(banner(frame()), /新的草稿/);
  assert.ok(litColumns(frame().lines[0]).length > 0);
  assert.match(screen(frame()), /生成中 · Esc 停止/);
  key('escape');
  assert.match(screen(frame()), /已停止模拟回复/);
  click(1);
  assert.equal(composer(frame()), composer(before));
});

test('关闭最后一个标签后始终留下一个新的空会话', () => {
  const {frame, click} = setup();
  click('close');
  click('confirm-close');
  click('close');
  click('confirm-close');
  click('close');
  assert.match(banner(frame()), /新会话.*×.*\+.*⋯/);
  assert.match(screen(frame()), /新会话 · 输入消息开始/);
});

test('长草稿水平跟随光标，所有布局不占安全末列', () => {
  const {frame, key} = setup({width: 30});
  key('end');
  key(undefined, '很长的中文草稿'.repeat(8));
  assert.match(composer(frame()), /‹/);
  key('home');
  assert.match(composer(frame()), /›$/);
  assert.equal(frame().caret.column, 4);

  for (const width of [1, 20, 24, 30, 39, 64, 77, 100, 200]) for (const height of [1, 8, 9, 12, 24, 40]) {
    const {key: type, frame: draw} = setup({width, height, scenario: 'overflow'});
    type('end');
    type(undefined, '很长的中文草稿'.repeat(8));
    for (const action of ['', 'f6', 'down', 'escape', 'delete']) {
      if (action) type(action);
      const view = draw();
      assert.equal(view.lines.length, height);
      assert.ok(view.lines.every((line) => columns(line) < width), `${width}x${height} ${action}`);
      if (view.caret) assert.ok(view.caret.column < width && view.caret.row < height);
    }
  }
});
