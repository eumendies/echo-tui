const test = require('node:test');
const assert = require('node:assert/strict');
const {setImmediate: tick} = require('node:timers/promises');
const {createFullscreenAppRenderer} = require('../../src/render-fullscreen/app-renderer');
const {createComposer} = require('../../src/input/composer');
const {createTuiTheme} = require('../../src/config/theme-config');
const {DEFAULT_RENDER_PREFERENCES} = require('../../src/config/app-settings-config');
const {renderBudgetedTranscriptLines, splitRenderedBlock} = require('../../src/render/transcript-renderer');
const {renderBanner} = require('../../src/render/blocks/banner-renderer');
const {stripAnsi} = require('../../src/render/layout');
const {createSubagentView} = require('../fixtures/subagent-view');

const message = i => ({role: 'user', text: `SIDE-${i}#`});
const messages = n => Array.from({length: n}, (_, i) => message(i));
function run(count, active = false, selectedIndex = 0) {
  const view = createSubagentView({selectedIndex, activeCount: active ? 3 : 0});
  const start = view.records[0];
  start.event.parallelSize = 2;
  view.records.splice(1, 0, ...Array.from({length: count}, (_, i) => ({
    ...start, text: `RUN-${i}#`, event: {kind: 'assistant'}
  })));
  return view;
}

function fixture(records, view, shouldPaint) {
  const state = {
    composer: createComposer('draft'), commandSurface: null, pending: null, working: null,
    statusLine: {projectName: 'echo', model: {label: 'model'}, mode: 'idle'},
    theme: createTuiTheme({}), renderPreferences: {...DEFAULT_RENDER_PREFERENCES, historyRenderLineLimit: 500},
    streamingOwner: view ? 'view' : 'btw', subagentView: view, mainTurnActive: false,
    mouseInteractionEnabled: true, rows: 32, width: 80
  };
  const bannerContext = {cwd: '/tmp/echo', nodeVersion: 'v20', appVersion: '1', terminalSize: {columns: 80, rows: 32},
    mode: 'current terminal', ...(!view && {variant: 'btw', parentActivity: 'MAIN idle'})};
  let frame;
  const painter = {
    paint(f) {
      frame = f;
      return {};
    }
  };
  const calls = [];
  const source = {
    generation: () => 0, syncSession() {}, reset() {}, count: () => 1,
    resident() { calls.push('resident'); }, position() { calls.push('position'); return -1; },
    mayHaveSubagentRecords() { calls.push('dependencies'); return false; },
    async read() { calls.push('read'); throw Error('独立视图不得补读日志'); }
  };
  const renderer = createFullscreenAppRenderer(undefined, {
    painter,
    shouldPaint,
    history: {
      source,
      refresh: () => renderer.render(state),
      unavailable() {
        calls.push('unavailable');
      },
      internalError: assert.fail
    }
  });
  const rebuild = () => renderer.renderDestructive({...state, bannerContext, records: state.subagentView?.records ?? records});
  rebuild();
  const expected = () => [...splitRenderedBlock(renderBanner(bannerContext, state.theme)),
    ...renderBudgetedTranscriptLines(state.subagentView?.records ?? records, state.width, state.theme,
      {...state.renderPreferences, historyRenderLineLimit: 0}, state.pending?.runId).lines];
  return {state, renderer, source, calls, rebuild, expected, frame: () => frame,
    text: () => frame.windowLines.map(stripAnsi).join('\n')};
}

for (const owner of ['btw', 'view']) {
  test(`${owner}：超过 2,000 行的窗口双向逐屏与未裁剪投影一致`, {timeout: 12000}, () => {
    const v = owner === 'btw' ? fixture([...messages(600), {role: 'assistant', text: 'A\n\nB\n'.repeat(120)}]) : fixture([], run(1100));
    const expected = v.expected();
    const height = v.frame().layout.windowRows;
    const last = expected.length - height;
    assert.ok(last > 2000);
    let cursor = last;
    for (const direction of ['up', 'down']) {
      const end = direction === 'up' ? 0 : last;
      for (let i = 0; ; i++) {
        assert.ok(i <= Math.ceil(last / (height - 1)));
        assert.deepEqual(v.frame().windowLines, expected.slice(cursor, cursor + height), `首行 ${cursor}`);
        assert.equal(v.frame().foldHitRegions.length, 0);
        if (cursor === end) break;
        const step = Math.min(height - 1, Math.abs(cursor - end));
        assert.ok(v.renderer.scrollViewport(direction, step));
        cursor += direction === 'up' ? -step : step;
      }
      assert.equal(v.renderer.scrollViewport(direction), null);
    }
    assert.deepEqual(v.calls, []);
  });

  test(`${owner}：回看改变输入高度保留首行，跨屏拖选可以复制`, () => {
    const v = owner === 'btw' ? fixture(messages(100)) : fixture([], run(100));
    const {renderer, state, frame} = v;
    renderer.scrollViewport('up', 80);
    const before = frame().windowLines;
    state.composer = createComposer('one\ntwo\nthree');
    renderer.render(state);
    assert.deepEqual(frame().windowLines, before.slice(0, frame().layout.windowRows));
    const top = frame().layout.tabBarLines.length + 1;
    const bottom = top + frame().layout.windowRows;
    renderer.selection.beginSelection(top, 1);
    assert.equal(renderer.selection.updateSelection(bottom, 79), 'down');
    for (let i = 0; i < 30; i++) assert.ok(renderer.scrollViewport('down', 1));
    const copied = renderer.selection.endSelection(bottom, 79);
    assert.ok((copied.match(/(?:SIDE|RUN)-\d+#/g) ?? []).length >= 10);
    assert.deepEqual(v.calls, []);
  });
}

function select(v, pattern) {
  const offset = v.text().split('\n').findIndex(line => pattern.test(line));
  assert.ok(offset >= 0);
  const row = v.frame().layout.tabBarLines.length + 1 + offset;
  v.renderer.selection.beginSelection(row, 1);
  const copied = v.renderer.selection.endSelection(row, 79);
  assert.match(copied, pattern);
  return copied;
}

test('BTW：父会话压缩不影响回看，自身释放前缀后保留可用位置、清除已失效选区', () => {
  const records = messages(800);
  const v = fixture(records);
  const {renderer, state} = v;
  renderer.scrollViewport('up', 3000);
  const first = renderer.window.lines[0].source.id.index;
  const before = v.frame().windowLines;
  const selected = select(v, /SIDE-/);
  renderer.syncMainTranscript({baseRecordIndex: 1234, records: [message(9999)]}, null);
  renderer.render(state);
  assert.deepEqual(renderer.window.lines.map(l => l.text), before);
  records.splice(0, 25);
  state.btwBaseRecordIndex = 25;
  renderer.render(state);
  assert.deepEqual(renderer.window.lines.map(l => l.text), before);
  assert.equal(renderer.selection.finishSelection(), selected);
  records.splice(0, first + 10 - 25);
  state.btwBaseRecordIndex = first + 10;
  renderer.render(state);
  assert.equal(renderer.selection.finishSelection(), null);
  assert.match(v.text(), new RegExp(`SIDE-${first + 10}#`));
  assert.ok([...renderer.pager.renderRecords.keys()].every(i => i >= first + 10));
  assert.equal(renderer.scrollViewport('up'), null);
  renderer.scrollViewportToBottom();
  assert.ok(renderer.pager.renderRecords.size <= 512);
  assert.match(v.text(), /SIDE-799#/);
  assert.deepEqual(v.calls, []);
});

test('BTW：压缩后只剩不可见记录时恢复跟随，不停在 banner', () => {
  for (const role of ['system', 'reasoning_summary']) {
    const records = [...messages(45), {role, text: 'hidden'}];
    const v = fixture(records);
    const {renderer, state} = v;
    state.renderPreferences.showReasoningSummary = false;
    v.rebuild();
    renderer.scrollViewport('up', 70);
    assert.equal(renderer.window.lines[0].source.kind, 'record');
    records.splice(0, 45);
    state.btwBaseRecordIndex = 45;
    renderer.render(state);
    assert.equal(renderer.window.following, true, role);
    const answer = {role: 'assistant', text: 'long\n'.repeat(80) + 'END-MARK'};
    records.push(answer);
    renderer.render(state, answer);
    assert.match(v.text(), /END-MARK/);
    assert.deepEqual(v.calls, []);
  }
});

test('BTW：流式撤回与正式交接只影响本会话，工具对不折叠，超大单批无需全量排版', () => {
  const records = [];
  const v = fixture(records);
  const {renderer, state} = v;
  const batch = messages(40001);
  for (const record of batch) records.push(record);
  renderer.renderRecords({...state, records: batch});
  assert.match(v.text(), /SIDE-40000#/);
  assert.ok(renderer.pager.renderRecords.size < 20);
  state.pending = {kind: 'streaming', text: 'withdrawn\n\npartial'};
  renderer.render(state);
  assert.match(v.text(), /withdrawn/);
  state.pending = null;
  renderer.render(state);
  assert.doesNotMatch(v.text(), /withdrawn|partial/);
  const tool = {toolName: 'example', toolCallId: 'inner'};
  const pair = [{...tool, role: 'tool_call', argumentsText: '{}', text: ''},
    {...tool, role: 'tool_result', ok: true, text: 'tool-output', details: {kind: 'generic'}}];
  records.push(...pair);
  renderer.renderRecords({...state, records: pair});
  state.pending = {kind: 'streaming', text: 'side-answer\n\nend'};
  renderer.render(state);
  const answer = {role: 'assistant', text: state.pending.text};
  records.push(answer);
  state.pending = null;
  renderer.render(state, answer);
  assert.equal(v.text().match(/side-answer/g).length, 1);
  assert.match(v.text(), /tool-output/);
  assert.equal(v.frame().foldHitRegions.length, 0);
  assert.deepEqual(v.calls, []);
});

test('子运行在鼠标按下后、首次移动前追加事件，仍能从原起点拖选', () => {
  const view = run(3, true);
  const v = fixture([], view);
  const {state, renderer} = v;
  state.pending = {kind: 'subagent', runId: view.selectedRun.runId, ...view.selectedRun.activity};
  renderer.render(state);
  const offset = v.text().split('\n').findIndex(line => line.includes('RUN-1#'));
  assert.ok(offset >= 0);
  const row = v.frame().layout.tabBarLines.length + 1 + offset;
  renderer.selection.beginSelection(row, 1);
  assert.equal(renderer.selection.isDragging(), true);
  assert.equal(renderer.selection.hasSelection(), false);
  view.records.push({...view.records[0], text: 'RUN-3#', event: {kind: 'assistant'}});
  renderer.render(state);
  assert.match(v.text().split('\n')[offset], /RUN-1#/);
  renderer.selection.updateSelection(row, 25);
  assert.match(renderer.selection.endSelection(row, 25), /RUN-1#/);
});

test('选中的并行运行追加工具对与终态时不打断回看，活动草稿只在跟随时出现', () => {
  const view = run(110, true);
  const v = fixture([], view);
  const {state, renderer} = v;
  const start = view.records[0];
  state.pending = {kind: 'subagent', runId: start.runId, ...view.selectedRun.activity, phase: 'streaming', draft: 'only-draft'};
  renderer.render(state);
  assert.match(v.text(), /only-draft/);
  renderer.scrollViewport('up', 60);
  assert.doesNotMatch(v.text(), /only-draft/);
  const before = v.frame().windowLines;
  const copied = select(v, /RUN-/);
  const tool = {toolCallId: 'nested', toolName: 'example'};
  for (const record of [
    {...start, text: '', event: {kind: 'tool_call', ...tool, argumentsText: '{}'}},
    {...start, text: 'nested-result', event: {kind: 'tool_result', ...tool, ok: true, details: {kind: 'generic'}}},
    {...start, text: '', event: {kind: 'completed', durationMs: 99}}
  ]) {
    view.records.push(record);
    if (record.event.kind === 'completed') state.pending = null;
    renderer.render(state);
    assert.deepEqual(renderer.window.lines.map(l => l.text), before);
    assert.equal(renderer.selection.finishSelection(), copied);
  }
  renderer.scrollViewportToBottom();
  assert.match(v.text(), /nested-result/);
  assert.doesNotMatch(v.text(), /only-draft|意外中断/);
  assert.deepEqual(v.frame().windowLines, v.expected().slice(-v.frame().layout.windowRows));
  assert.deepEqual(v.calls, []);
});

test('切换运行、关闭重开不复用旧位置或选区，后台标签不绘制且保留自己的阅读位置', () => {
  let front = true;
  const v = fixture([], run(150), () => front);
  v.renderer.scrollViewport('up', 65);
  const before = v.frame();
  const selected = select(v, /RUN-/);
  front = false;
  const other = fixture(messages(80));
  other.renderer.scrollViewport('up', 12);
  const body = v.state.subagentView.records;
  body.splice(body.length - 1, 0, {...body[0], text: 'another-update', event: {kind: 'assistant'}});
  assert.equal(v.renderer.render(v.state), null);
  assert.equal(v.frame(), before);
  front = true;
  v.renderer.render(v.state);
  assert.deepEqual(v.renderer.window.lines.map(l => l.text), before.windowLines);
  assert.equal(v.renderer.selection.finishSelection(), selected);
  for (const next of [run(150, false, 1), run(150)]) {
    v.state.subagentView = next;
    v.rebuild();
    assert.equal(v.renderer.window.following, true);
    assert.equal(v.renderer.selection.finishSelection(), null);
    assert.deepEqual(v.frame().windowLines, v.expected().slice(-v.frame().layout.windowRows));
    select(v, /RUN-/);
  }
  assert.equal(other.renderer.window.following, false);
  assert.deepEqual(v.calls, []);
});

test('离开主会话取消旧日志请求，迟到返回不会覆盖 BTW，返回主会话显示最新内容', async () => {
  const v = fixture([message(100)]);
  const main = {...v.state, streamingOwner: 'main', mainTranscript: {baseRecordIndex: 90}};
  const records = messages(91);
  let finish, signal;
  Object.assign(v.source, {
    count: () => records.length, resident: (a, b) => a >= 90 ? records.slice(a, b) : undefined,
    read: (a, b, s) => new Promise(resolve => {signal = s; finish = () => resolve(records.slice(a, b));})
  });
  const showMain = () => v.renderer.renderDestructive({...main, bannerContext: {cwd: 'tmp', mode: 'main'}, records: records.slice(90)});
  showMain();
  v.renderer.scrollViewport('up', 90);
  assert.ok(signal && !signal.aborted);
  v.rebuild();
  assert.ok(signal.aborted);
  const before = v.frame();
  records.push(message(9999));
  finish();
  await tick();
  assert.equal(v.frame(), before);
  assert.doesNotMatch(v.text(), /SIDE-9999#/);
  showMain();
  assert.match(v.text(), /SIDE-9999#/);
  assert.doesNotMatch(v.text(), /SIDE-100#/);
  assert.deepEqual(v.calls, []);
});
