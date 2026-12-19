const test = require('node:test');
const assert = require('node:assert/strict');
const {setImmediate: tick} = require('node:timers/promises');

const {createTuiTheme} = require('../../src/config/theme-config');
const {createComposer} = require('../../src/input/composer');
const {DEFAULT_RENDER_PREFERENCES} = require('../../src/config/app-settings-config');
const {stripAnsi} = require('../../src/render/layout');
const {createFullscreenAppRenderer} = require('../../src/render-fullscreen/app-renderer');
const {renderBudgetedTranscriptLines, splitRenderedBlock} = require('../../src/render/transcript-renderer');
const {renderBanner} = require('../../src/render/blocks/banner-renderer');
const {FOLLOW_RECORDS} = require('../../src/render-fullscreen/transcript/pager');

const message = i => ({role: 'user', text: `message-${i}#`});
const messages = n => Array.from({length: n}, (_, i) => message(i));

// 对照只走共享的完整投影，不借用分页器的分组、排版或预算结果。
function projection({state}, records) {
  return renderBudgetedTranscriptLines(records, state.width, state.theme, {
    ...state.renderPreferences, historyRenderLineLimit: 0
  }).lines;
}

function positions({renderer, history}) {
  const keys = renderer.window.lines.map(({source, row}) => {
    assert.ok(Number.isSafeInteger(row) && row >= 0);
    if (source.kind === 'record' || source.kind === 'process') {
      const {generation, index, revision} = source.id;
      assert.ok(Number.isSafeInteger(index) && index >= 0 && index < history.count());
      return `${source.kind}:${generation}:${index}:${revision}:${source.edge ?? ''}:${row}`;
    }
    if (source.kind === 'stream') return `stream:${source.owner}:${source.segment}:${row}`;
    assert.equal(source.kind, 'decoration');
    return `decoration:${source.key}:${row}`;
  });
  assert.equal(new Set(keys).size, keys.length, '同一内容行不能重复发布');
  return keys;
}

// 相邻两屏至少重叠一行。按真实来源而非文字计算位移，重复正文、空行也能发现停滞和跳页。
async function advance(view, up, step) {
  const before = positions(view);
  await view.scroll(up, step);
  assert.equal(view.history.failures, 0);
  const after = positions(view);
  const [left, right] = up ? [after, before] : [before, after];
  const moved = left.indexOf(right[0]);
  assert.ok(moved > 0, `${up ? '上' : '下'}翻未推进或越界：${before[0]} → ${after[0]}`);
  assert.deepEqual(left.slice(moved), right.slice(0, left.length - moved));
  return moved;
}

// 从真实端点往返。每帧都与独立投影比较（含 banner、角色前缀和留白）；
// 只在跟随时允许不可选的 pending 占去末屏的一部分。
async function traverse(view, body, {upFirst = false, step, observe, stream = false, recordRows = 0} = {}) {
  const {renderer, state, bannerContext, frame} = view;
  const banner = splitRenderedBlock(renderBanner(bannerContext, state.theme));
  const expected = [...banner, ...body];
  const height = frame().layout.windowRows;
  step ??= stream ? Math.floor(height / 2) : height - 1;
  assert.ok(step > 0 && step < height && expected.length > height);
  const limit = Math.ceil(expected.length / step) + 2;
  if (!upFirst) await view.scroll(true, expected.length + height);
  const identities = new Map();
  for (const up of [upFirst, !upFirst]) {
    let cursor = up ? expected.length - renderer.window.lines.length : 0;
    for (let i = 0; ; i++) {
      assert.ok(i < limit, `翻页超过 ${limit} 次，首行 ${cursor}`);
      const {lines, following} = renderer.window;
      const end = cursor + lines.length;
      assert.ok(cursor >= 0 && lines.length > 0 && end <= expected.length, `窗口越界 [${cursor}, ${end})`);
      assert.equal(frame().layout.windowRows, height);
      assert.equal(frame().windowLines.length, height);
      if (!stream || !following) assert.equal(lines.length, height);
      const actual = lines.map(line => line.text);
      assert.deepEqual(actual, frame().windowLines.slice(0, lines.length));
      assert.deepEqual(actual, expected.slice(cursor, end), `首行 ${cursor}，${up ? '上' : '下'}翻`);
      positions(view).forEach((key, offset) => {
        const index = cursor + offset;
        if (identities.has(key)) assert.equal(identities.get(key), index, key);
        identities.set(key, index);
        const inStream = stream && index >= banner.length + recordRows;
        assert.equal(lines[offset].source.kind, index < banner.length ? 'decoration' : inStream ? 'stream' : 'record');
      });
      assertCacheState(view);
      observe?.(view);
      if (up ? cursor === 0 : following) {
        if (!up) assert.equal(end, expected.length);
        break;
      }
      const moved = await advance(view, up, step);
      // 跟随与阅读切换时 pending 改变的是可选末行，不应漏过稳定段。
      if (!stream || (up ? i !== 0 : !renderer.window.following)) {
        assert.equal(moved, Math.min(step, up ? cursor : expected.length - end));
      }
      cursor += up ? -moved : moved;
    }
    assert.equal(identities.size, expected.length, '每一行都应恰有一个可复读的来源');
    assert.equal(renderer.scrollViewport(up ? 'up' : 'down'), null);
  }
}

function fixture(records, base = 0, shouldPaint) {
  const state = {
    composer: createComposer('draft'),
    commandSurface: null,
    pending: null,
    working: null,
    statusLine: {projectName: 'echo', model: {label: 'model'}, mode: 'idle'},
    theme: createTuiTheme({}),
    renderPreferences: {...DEFAULT_RENDER_PREFERENCES, historyRenderLineLimit: 500},
    mainTurnActive: false,
    mouseInteractionEnabled: true,
    rows: 18,
    width: 80,
    mainTranscript: {
      baseRecordIndex: base,
      compaction: base ? {activeStartIndex: base} : null
    }
  };

  const bannerContext = {
    cwd: '/tmp/echo',
    nodeVersion: 'v20',
    appVersion: '1',
    terminalSize: {columns: 80, rows: 18},
    mode: 'current terminal'
  };

  let frame;
  const painter = {
    paint(f) {
      frame = f;
      return {};
    },
    clear() {}
  };

  const calls = [];
  const history = {
    generation: () => 0,
    count: () => records.length,
    resident: (a, b) => a >= state.mainTranscript.baseRecordIndex && b <= records.length ? records.slice(a, b) : undefined,
    position(record) {
      const index = records.lastIndexOf(record);
      return index >= state.mainTranscript.baseRecordIndex ? index : -1;
    },
    syncSession() {},
    mayHaveSubagentRecords(ids, start, end) {
      return records.slice(start, end).some(record =>
        ids.has(record.parentToolCallId) || (record.role === 'tool_result' && ids.has(record.toolCallId))
      );
    },
    reset() {},
    refresh: () => renderer.render(state),
    internalErrors: [],
    failures: 0,
    unavailable() {
      this.failures++;
    },
    async read(a, b) {
      calls.push([a, b]);
      return records.slice(a, b);
    }
  };

  const renderer = createFullscreenAppRenderer(undefined, {
    painter, shouldPaint,
    history: {
      source: history,
      refresh: () => history.refresh(),
      unavailable: () => history.unavailable(),
      internalError: error => history.internalErrors.push(error)
    }
  });
  const rebuild = () => renderer.renderDestructive({
    ...state,
    records: records.slice(state.mainTranscript.baseRecordIndex),
    bannerContext
  });

  rebuild();

  const text = () => frame.windowLines.map(stripAnsi).join('\n');
  const scroll = async (up, step) => {
    const start = calls.length;
    renderer.scrollViewport(up ? 'up' : 'down', step);
    await tick();
    for (const [a, b] of calls.slice(start)) {
      assert.ok(0 <= a && a < b && b <= history.count(), `历史读取越界 [${a}, ${b})`);
    }
  };

  return {state, renderer, history, calls, text, scroll, rebuild, bannerContext, frame: () => frame};
}

test('bidirectional scrolling crosses compaction, evicts remote pages and never reads on direct return', async () => {
  const records = messages(1100);
  const view = fixture(records, 1098);
  const {renderer, text, scroll, calls} = view;
  assert.deepEqual([...text().matchAll(/message-(\d+)#/g)].map(m => Number(m[1])), [1098, 1099]);
  assert.deepEqual(calls, []);
  await traverse(view, projection(view, records));
  renderer.scrollViewportToBottom();
  // traverse 从顶部下翻触底，随后重新上翻；第二轮只应重读已收缩的远端前缀。
  const ranges = calls.slice(Math.ceil(1098 / 64));
  let end = records.length - FOLLOW_RECORDS;
  for (const [a, b] of ranges) {
    assert.equal(b, end);
    end = a;
  }
  assert.equal(end, 0);

  await scroll(true, 900);
  const count = calls.length;
  renderer.scrollViewportToBottom();

  assert.equal(calls.length, count);
  assert.match(text(), /message-1099#/);
  assert.equal(renderer.window.following, true);

  await scroll(true, 900);
  assert.equal(calls.length, count, '回底保留近尾范围，不重复读取');
});

test('same direction coalesces, reversal, rebuild, shutdown and return invalidate delayed reads', async () => {
  for (const action of ['bottom', 'reverse', 'rebuild', 'close']) {
    const {renderer, history, rebuild, text} = fixture(messages(200), 198);
    let reject, signal, reads = 0;

    history.read = (a, b, s) => {
      reads++;
      signal = s;

      return new Promise((_, fail) => {
        reject = fail;
      });
    };

    renderer.scrollViewport('up', 30);
    renderer.scrollViewport('up', 30);
    assert.equal(reads, 1);

    if (action === 'bottom') {
      renderer.scrollViewportToBottom();
    }
    if (action === 'reverse') {
      renderer.scrollViewport('down');
    }
    if (action === 'rebuild') {
      rebuild();
    }
    if (action === 'close') {
      renderer.disposeHistory();
    }

    assert.ok(signal.aborted);

    const current = text();
    reject(new Error('late'));
    await tick();

    assert.equal(history.failures, 0);
    assert.equal(text(), current);
    if (action === 'bottom') {
      assert.match(text(), /message-199#/);
    }
  }
});

test('failed page keeps window and retries only on next explicit input', async () => {
  const {history, scroll, text} = fixture(messages(100), 99);
  const read = history.read;

  history.read = async () => {
    throw new Error('missing');
  };

  const current = text();
  await scroll(true, 50);
  assert.equal(text(), current);
  assert.equal(history.failures, 1);

  await tick();
  assert.equal(text(), current);
  assert.equal(history.failures, 1);

  history.read = read;
  await scroll(true, 50);
  assert.notEqual(text(), current);
});

test('补读成功后刷新异常只报告内部错误，不提示历史不可读或阻塞下一次滚动', async () => {
  const {history, scroll, text} = fixture(messages(100), 99);
  const refresh = history.refresh;
  const error = new Error('refresh');
  history.refresh = () => {
    throw error;
  };
  await scroll(true, 20);
  assert.equal(history.failures, 0);
  assert.deepEqual(history.internalErrors, [error]);

  history.refresh = refresh;
  const before = text();
  await scroll(true, 5);
  assert.notEqual(text(), before);
});

test('补读后继续扫描依赖的异常不是读取失败，保留原屏并允许重试', async () => {
  const records = messages(140);
  // 第一个缺页以工具结果开头，补读左侧依赖后才遇到子运行。
  records[75] = {role: 'tool_result', toolName: 'bash', toolCallId: 'bash', text: 'ok'};
  records[74] = {role: 'tool_call', toolName: 'bash', toolCallId: 'bash', text: 'echo ok'};
  records[70] = {role: 'subagent', runId: 'r', parentToolCallId: 'outer', agentName: 'explorer',
    text: 'task', event: {kind: 'start', task: 'task'}};
  const {history, calls, scroll, text, state, rebuild} = fixture(records, 139);
  state.mouseInteractionEnabled = false;
  rebuild();
  const before = text();
  const check = history.mayHaveSubagentRecords;
  const error = new Error('scan');
  history.mayHaveSubagentRecords = () => {
    throw error;
  };
  await scroll(true, 20);
  assert.equal(calls.length, 2);
  assert.equal(history.failures, 0);
  assert.deepEqual(history.internalErrors, [error]);
  assert.equal(text(), before);

  history.mayHaveSubagentRecords = check;
  await scroll(true, 20);
  assert.notEqual(text(), before);
});

test('历史同号替换重建后释放旧排版并回底，下一次上翻使用新内容', async () => {
  const records = [{role: 'assistant', text: 'old line\n'.repeat(750)}, message(1)];
  const view = fixture(records, 1);
  await view.scroll(true, 50);
  assert.match(view.text(), /old line/);
  selectLine(view, /old line/);
  const reads = view.calls.length;
  // 整条记录驻留期间无须重读；破坏性替换由重建入口通知。
  records[0] = {role: 'assistant', text: 'short replacement'};
  view.rebuild();
  assert.equal(view.renderer.selection.finishSelection(), null);
  assert.equal(view.renderer.window.following, true);
  assert.equal(view.calls.length, reads);
  assert.match(view.text(), /message-1#/);
  assert.doesNotMatch(view.text(), /old line/);
  await view.scroll(true, 50);
  assert.match(view.text(), /short replacement/);
  assert.equal(view.calls.length, reads + 1);
  assert.equal(view.history.failures, 0);
});

test('驻留长记录同号替换不复用失效的内容行，也不读日志', async () => {
  const records = [{role: 'assistant', text: 'old line\n'.repeat(4600)}];
  const view = fixture(records);
  await view.scroll(true, 3000);
  const old = {...view.renderer.window.lines[0].source.id};
  records[0] = {role: 'assistant', text: 'short replacement'};
  view.rebuild();
  await view.scroll(true, 5000);
  assert.match(view.text(), /short replacement/);
  assert.doesNotMatch(view.text(), /old line/);
  const current = view.renderer.window.lines.find(line => line.source.kind === 'record');
  assert.notDeepEqual(current.source.id, old);
  await view.scroll(true, 3000);
  assert.equal(view.history.failures, 0);
  assert.deepEqual(view.calls, []);
});

test('单条 3800 行记录从末屏往返不丢行', async () => {
  const records = [{
    role: 'assistant',
    text: Array.from({length: 3800}, (_, i) => `line-${i}#`).join('\n')
  }];
  const view = fixture(records);
  await traverse(view, projection(view, records), {upFirst: true});
  assert.deepEqual(view.calls, []);
});

test('whole invisible pages advance and private records are never projected', async () => {
  const records = [
    message(0),
    ...Array.from({length: 180}, () => ({role: 'system', text: 'private'})),
    message(181)
  ];
  const {scroll, text, state, rebuild} = fixture(records, 181);
  state.rows = 36;
  rebuild();

  await scroll(true, 30);

  assert.match(text(), /cwd[\s\S]*message-0#/);
  assert.doesNotMatch(text(), /private/);
});

test('工具对跨驻留边界时保持完整依赖，双向逐行等于一次投影', async () => {
  const records = [
    ...messages(65),
    {role: 'tool_call', toolName: 'abc', toolCallId: 'a', argumentsText: '{}', text: ''},
    {role: 'tool_result', toolName: 'abc', toolCallId: 'a', text: 'result', details: {kind: 'generic'}},
    ...messages(62)
  ];

  for (const base of [66, records.length]) {
    const view = fixture(records, base);
    view.state.mouseInteractionEnabled = false;
    view.rebuild();
    let paired = false;
    await traverse(view, projection(view, records), {observe() {
      const pair = view.renderer.pager.renderRecords.get(65);
      if (!pair?.renderedLines) return;
      assert.equal(pair.id.index, 65);
      assert.deepEqual(pair.records.map(r => r.role), ['tool_call', 'tool_result']);
      assert.deepEqual(pair.renderedLines, projection(view, records.slice(65, 67)));
      paired = true;
    }});
    assert.ok(paired);
  }
});

test('压缩和超出缓存容量的追加保留阅读锚点和选区', async () => {
  const records = messages(800);
  const {renderer, state, text, scroll, calls, frame} = fixture(records);

  await scroll(true, 560);
  const before = text();
  const visible = before.split('\n').findIndex(line => line.includes('message-'));
  assert.ok(visible >= 0);

  const row = visible + 1 + frame().layout.tabBarLines.length;
  renderer.selection.beginSelection(row, 1);
  const selected = renderer.selection.endSelection(row, 60);
  assert.match(selected, /message-/);

  state.mainTranscript = {baseRecordIndex: 700, compaction: {activeStartIndex: 700}};
  renderer.syncMainTranscript({records: records.slice(700), baseRecordIndex: 700}, null);

  const output = Array.from({length: 900}, (_, i) => message(i + 800));
  records.push(...output);
  renderer.renderRecords({...state, records: output});

  assert.equal(text(), before);
  assert.ok(renderer.selection.hasSelection());

  const count = calls.length;
  renderer.scrollViewportToBottom();

  assert.match(text(), /message-1699#/);
  assert.equal(calls.length, count);
  assert.equal(renderer.selection.hasSelection(), false);
});

function selectLine(view, pattern) {
  const index = view.text().split('\n').findIndex(line => pattern.test(line));
  assert.ok(index >= 0, `未找到 ${pattern}`);
  const row = index + view.frame().layout.tabBarLines.length + 1;
  const {selection} = view.renderer;
  selection.beginSelection(row, 1);
  const selected = selection.endSelection(row, 60);
  assert.match(selected, pattern);
  return selected;
}

test('折叠过程之后的阅读窗口和正文选区在大批追加后保持不变', async () => {
  const records = [message(1010), ...toolSteps(30), {role: 'assistant', text: 'answer'}, ...messages(110)];
  const view = fixture(records);
  await view.scroll(true, 250);
  const before = view.text();
  const selected = selectLine(view, /message-58#/);

  const output = Array.from({length: 700}, (_, i) => message(i + 110));
  records.push(...output);
  view.renderer.renderRecords({...view.state, records: output});
  assert.equal(view.text(), before);
  assert.equal(view.renderer.selection.finishSelection(), selected);
  await view.scroll(false, 5);
  assert.match(view.text(), /message-60#/);
});

test('跨多页读取后，追加不能挤掉提问或减少折叠、展开过程的计数', async () => {
  for (const expanded of [false, true]) {
    // 分别覆盖整个过程已压缩、最后 32 次调用仍驻留的情况。
    const calls = expanded ? 192 : 180;
    const records = [message(500), ...toolSteps(calls), {role: 'assistant', text: 'answer'}, ...messages(30)];
    const view = fixture(records, 1 + (expanded ? 160 : 180) * 2);
    view.state.rows = 40;
    view.rebuild();
    await view.scroll(true, 1000);
    if (expanded) {
      view.renderer.toggleTurn(view.frame().foldHitRegions[0].target.key);
      await tick();
    }
    const before = view.text();
    assert.match(before, /message-500#/);
    assert.match(before, expanded ? /192 次工具调用[\s\S]*result-0#/ : /180 次工具调用[\s\S]*answer/);

    const output = messages(700);
    records.push(...output);
    view.renderer.renderRecords({...view.state, records: output});
    assert.equal(view.text(), before);
    assert.equal(view.frame().foldHitRegions.length, 1);
  }
});

test('展开标题只露出前几行时，大批追加仍保留跨页过程的完整计数', async () => {
  const records = [...messages(150), ...toolSteps(210), {role: 'assistant', text: 'answer'}, ...messages(110)];
  const view = fixture(records, 150);
  await view.scroll(true, 550);
  view.renderer.toggleTurn(view.frame().foldHitRegions[0].target.key);
  await view.scroll(false, 7);
  const selected = selectLine(view, /result-0#/);
  view.renderer.render(view.state);
  const before = view.text();
  assert.match(before, /▾ 运行过程 · 210 次工具调用/);

  const output = messages(700);
  records.push(...output);
  view.renderer.renderRecords({...view.state, records: output});
  assert.equal(view.text(), before);
  assert.equal(view.renderer.selection.finishSelection(), selected);
  view.renderer.toggleTurn(view.frame().foldHitRegions[0].target.key);
  assert.match(view.text(), /▸ 运行过程 · 210 次工具调用[\s\S]*answer/);
});

test('追加保留会话起点 banner 的阅读位置和选区，但不把瞬时提示当成正文', async () => {
  for (const base of [0, 1]) {
    const records = messages(7);
    const view = fixture(records, base);
    await view.scroll(true, base ? 20 : 1000);
    if (!base) await view.scroll(false, 3);
    const before = view.text();
    const selected = selectLine(view, base ? /已压缩/ : /echo_tui/);

    const output = messages(700);
    records.push(...output);
    view.renderer.renderRecords({...view.state, records: output});
    assert.equal(view.renderer.selection.finishSelection(), base ? null : selected);
    if (base) {
      assert.doesNotMatch(view.text(), /已压缩/);
      assert.match(view.text(), /message-1#/);
    } else {
      assert.equal(view.text(), before);
    }
  }
});

test('每次流式追加两行，连续刷新不驱逐正在阅读的首屏', async () => {
  const records = messages(220);
  const view = fixture(records);
  const more = Array.from({length: 600}, (_, i) => message(i + 220));
  records.push(...more);
  view.renderer.renderRecords({...view.state, records: more});
  await view.scroll(true, 2000 - view.frame().layout.windowRows);
  const before = view.text();
  const selected = selectLine(view, /message-420#/);

  for (let i = 1; i <= 40; i++) {
    view.state.pending = {kind: 'streaming', text: 'line\n\n'.repeat(i)};
    view.renderer.render(view.state);
    assert.equal(view.text(), before, `第 ${i} 次追加`);
    assert.equal(view.renderer.selection.finishSelection(), selected);
  }
  assert.equal(view.calls.length, 0);
  await view.scroll(false, 5);
  assert.match(view.text(), /message-422#/);
});

test('回看时 composer 增高与还原均保持首行，跟随时仍对齐尾部', async () => {
  for (const base of [0, 797]) {
    const view = fixture(messages(800), base);
    await view.scroll(true, 500);
    const before = view.text().split('\n');
    view.state.composer = createComposer('one\ntwo\nthree\nfour\nfive\nsix');
    view.renderer.render(view.state);
    const height = view.frame().layout.windowRows;
    assert.ok(height < before.length);
    assert.deepEqual(view.text().split('\n'), before.slice(0, height));
    view.state.composer = createComposer('draft');
    view.renderer.render(view.state);
    assert.equal(view.text(), before.join('\n'));
    view.renderer.scrollViewportToBottom();
    view.renderer.render({...view.state, composer: createComposer('a\nb\nc')});
    assert.match(view.text(), /message-799#/);
  }
});

test('分页移除压缩提示时清除提示选区，但保留相邻正文选区', async () => {
  for (const hint of [true, false]) {
    const view = fixture(messages(100), 99);
    const selected = selectLine(view, hint ? /已压缩/ : /message-99#/);
    await view.scroll(true, 3);
    assert.doesNotMatch(view.text(), /已压缩/);
    assert.equal(view.renderer.selection.hasSelection(), !hint);
    assert.equal(view.renderer.selection.finishSelection(), hint ? null : selected);
  }
});

test('远端阅读保留首行，下翻可跨越缓存缺口', async () => {
  const records = messages(800);
  const {renderer, state, text, scroll} = fixture(records);

  const more = Array.from({length: 5100}, (_, i) => message(i + 800));
  records.push(...more);
  renderer.renderRecords({...state, records: more});

  await scroll(true, 1960);
  const before = text();

  const output = Array.from({length: 800}, (_, i) => message(i + 5900));
  records.push(...output);
  renderer.renderRecords({...state, records: output});

  assert.equal(text(), before);

  await scroll(false, 600);
  assert.notEqual(text(), before);

  renderer.scrollViewportToBottom();
  assert.match(text(), /message-6699#/);
});

test('paginated subagent rail spanning a user prompt has the same text as a full projection', async () => {
  const run = {role: 'subagent', runId: 'r', parentToolCallId: 'outer', agentName: 'explorer'};
  const tool = {toolCallId: 'outer', toolName: 'run_subagent'};

  const records = [
    message(0),
    {...run, text: '检查', event: {kind: 'start', task: '检查'}},
    {...run, text: '唯一报告', event: {kind: 'assistant'}},
    {...run, text: '', event: {kind: 'completed', durationMs: 10}},
    message(1),
    {...tool, role: 'tool_call', argumentsText: '{}', text: ''},
    {...tool, role: 'tool_result', ok: true, details: {kind: 'generic'}, text: '唯一报告'},
    ...messages(61)
  ];

  for (const base of [4, 6, records.length]) {
    const view = fixture(records, base);
    view.state.mouseInteractionEnabled = false;
    view.rebuild();
    assert.deepEqual(view.calls, []);
    const expected = projection(view, records);
    assert.equal(expected.join('\n').match(/唯一报告/g)?.length, 1);
    await traverse(view, expected);
    assert.ok(view.calls.length > 0);
  }
});

test('超长子运行双向续读与完整投影逐行一致，不补造中断或重复外层报告', async () => {
  const run = {role: 'subagent', runId: 'r', parentToolCallId: 'outer', agentName: 'explorer'};
  const tool = {toolCallId: 'outer', toolName: 'run_subagent'};
  const records = [
    message(0),
    {...run, text: '检查', event: {kind: 'start', task: '检查'}},
    ...Array.from({length: 240}, (_, i) => ({
      ...run,
      event: {kind: 'assistant'},
      text: `EVENT-${i}# ` + 'x'.repeat(i % 2 ? 86 : 1)
    })),
    {...run, text: '', event: {kind: 'completed', durationMs: 10}},
    {...tool, role: 'tool_call', argumentsText: '{}', text: ''},
    {...tool, role: 'tool_result', ok: true, details: {kind: 'generic'}, text: '外层报告'},
    {role: 'assistant', text: 'end'}
  ];

  for (const base of [122, records.length]) {
    const view = fixture(records, base);
    view.state.mouseInteractionEnabled = false;
    view.rebuild();
    const expected = projection(view, records);
    assert.ok(expected.length > 512);
    assert.doesNotMatch(expected.join('\n'), /interrupted before completion/);
    await traverse(view, expected);
    assert.ok(view.calls.length > 1);
    assert.ok(view.calls.every(([a, b]) => 0 <= a && a < b && b <= records.length && b - a <= 64));
  }
});

test('长工具轮次没有用户分隔时，只读取附近完整工具对', async () => {
  const records = Array.from({length: 500}, (_, i) => {
    const tool = {toolCallId: `call-${i}`, toolName: 'abc'};
    return [
      {...tool, role: 'tool_call', argumentsText: '{}', text: ''},
      {...tool, role: 'tool_result', ok: true, text: 'ok', details: {kind: 'generic'}}
    ];
  }).flat();
  const view = fixture(records, records.length);
  view.state.mouseInteractionEnabled = false;
  view.rebuild();
  assert.deepEqual(view.calls, []);
  await view.scroll(true, 3);
  assert.equal(view.calls.length, 1);
  assert.ok(view.calls[0][0] > 0);
  const expected = projection(view, records);
  await traverse(view, expected, {observe() {
    for (const {source} of view.renderer.window.lines) {
      if (source.kind !== 'record') continue;
      assert.equal(source.id.index % 2, 0);
      const pair = view.renderer.pager.renderRecords.get(source.id.index);
      assert.deepEqual(pair.records.map(r => r.toolCallId), Array(2).fill(`call-${source.id.index / 2}`));
    }
  }});
});

test('委派启动前失败不会为了寻找不存在的过程栏读到会话开头', async () => {
  const tool = {toolName: 'run_subagent', toolCallId: 'missing'};
  const records = [
    ...messages(500),
    {...tool, role: 'tool_call', argumentsText: '{}', text: ''},
    {...tool, role: 'tool_result', ok: false, text: 'failed', details: {kind: 'generic'}}
  ];
  const view = fixture(records, records.length);
  view.state.mouseInteractionEnabled = false;
  view.rebuild();
  await view.scroll(true, 3);
  assert.equal(view.calls.length, 1);
  assert.ok(view.calls[0][0] > 0);
  assert.match(view.text(), /failed/);
  view.renderer.scrollViewportToBottom();
  const expected = projection(view, records);
  assert.deepEqual(view.frame().windowLines, expected.slice(-view.frame().layout.windowRows));
  assert.equal(view.calls.length, 1);
});

function toolSteps(count) {
  return Array.from({length: count}, (_, i) => {
    const tool = {toolName: 'example', toolCallId: `step-${i}`};
    return [
      {...tool, role: 'tool_call', argumentsText: '{}', text: ''},
      {...tool, role: 'tool_result', text: `result-${i}#`, ok: true, details: {kind: 'generic'}}
    ];
  }).flat();
}

test('长轮次跨历史页和重绘尾部只显示一个运行过程，展开收起共用入口', async () => {
  const records = [message(0), ...toolSteps(96), {role: 'assistant', text: 'final answer'}];
  // 在第 80 对工具后切开，让同一轮同时跨越历史页和实时尾部。
  const {state, renderer, calls, frame, rebuild, scroll, text} = fixture(records, 1 + 80 * 2);
  state.rows = 50;
  rebuild();

  await scroll(true, 1000);
  assert.ok(calls.length >= 2);
  assert.deepEqual(text().match(/▸ 运行过程 · \d+ 次工具调用/g), ['▸ 运行过程 · 96 次工具调用']);
  assert.match(text(), /message-0#[\s\S]*final answer/);
  assert.doesNotMatch(text(), /result-/);
  assert.equal(frame().foldHitRegions.length, 1);

  const toggle = () => renderer.toggleTurn(frame().foldHitRegions[0].target.key);
  toggle();
  await tick();
  assert.match(text(), /▾ 运行过程 · 96 次工具调用[\s\S]*result-0#/);

  await scroll(false, 1000);
  assert.match(text(), /result-95#[\s\S]*▴ 收起运行过程[\s\S]*final answer/);
  await scroll(true, 1000);
  assert.match(text(), /▾ 运行过程 · 96 次工具调用/);
  toggle();
  assert.match(text(), /▸ 运行过程 · 96 次工具调用[\s\S]*final answer/);
  assert.doesNotMatch(text(), /result-|收起运行过程/);
});

test('跨页中间说明归入后续工具过程，但不跨用户提问合并，不吞掉回答', async () => {
  const records = [
    message(0), ...toolSteps(3), {role: 'assistant', text: 'first answer'},
    message(1), ...toolSteps(12), {role: 'assistant', text: 'intermediate'},
    ...toolSteps(64), {role: 'assistant', text: 'second answer'}
  ];
  const {state, renderer, frame, rebuild, scroll, text} = fixture(records, records.length - 1);
  state.rows = 50;
  rebuild();

  await scroll(true, 1000);
  assert.deepEqual(text().match(/▸ 运行过程 · \d+ 次工具调用/g), [
    '▸ 运行过程 · 3 次工具调用',
    '▸ 运行过程 · 76 次工具调用'
  ]);
  assert.doesNotMatch(text(), /intermediate/);
  assert.match(text(), /first answer[\s\S]*message-1#[\s\S]*second answer/);
  renderer.toggleTurn(frame().foldHitRegions[1].target.key);
  assert.match(text(), /▸ 运行过程 · 3 次工具调用[\s\S]*▾ 运行过程 · 76 次工具调用/);
});

test('过程包含超长中间说明时，每次工具调用只统计一次', async () => {
  const records = [
    message(0), ...toolSteps(1),
    {role: 'assistant', text: '中间说明\n'.repeat(1024)},
    ...toolSteps(2), {role: 'assistant', text: 'answer'}
  ];
  const {state, calls, rebuild, scroll, text, frame} = fixture(records, records.length - 1);
  state.rows = 40;
  rebuild();

  await scroll(true, 100);
  assert.equal(calls.length, 1);
  assert.equal(frame().foldHitRegions.length, 1);
  assert.match(text(), /message-0#[\s\S]*▸ 运行过程 · 3 次工具调用[\s\S]*answer/);
  assert.doesNotMatch(text(), /中间说明|result-/);
});

test('超长过程收起后，顶部仍连续展示完整统计、回答和下一轮', async () => {
  const records = [
    message(0), ...toolSteps(240), {role: 'assistant', text: 'first answer'},
    message(1), {role: 'assistant', text: 'second answer'}
  ];

  for (const base of [0, records.length - 3, records.length]) {
    const {state, renderer, frame, rebuild, scroll, text, calls} = fixture(records, base);
    state.rows = 55;
    rebuild();

    const checkTop = () => {
      assert.match(text(), /cwd[\s\S]*message-0#[\s\S]*▸ 运行过程 · 240 次工具调用/);
      assert.match(text(), /first answer[\s\S]*message-1#[\s\S]*second answer/);
      assert.equal(frame().foldHitRegions.length, 1);
      assert.doesNotMatch(text(), /result-/);
    };

    await scroll(true, 1000);
    checkTop();
    const reads = calls.length;
    const toggle = () => renderer.toggleTurn(frame().foldHitRegions[0].target.key);
    toggle();
    await tick();
    assert.match(text(), /▾ 运行过程 · 240 次工具调用[\s\S]*result-0#/);
    toggle();
    checkTop();
    assert.ok(calls.length - reads <= (base ? 1 : 0), '展开只需已缓存来源或相邻一页');
  }
});

test('超长过程展开后跨越缓存双向滚动，再收起时保留首尾和完整计数', async () => {
  const records = [
    message(0), ...toolSteps(320), {role: 'assistant', text: 'first answer'},
    message(1), {role: 'assistant', text: 'second answer'}
  ];
  const view = fixture(records, records.length);
  const {state, renderer, frame, rebuild, scroll, text} = view;
  state.rows = 42;
  rebuild();
  await scroll(true, 2000);

  const toggle = () => renderer.toggleTurn(frame().foldHitRegions[0].target.key);
  toggle();
  await tick();
  for (const up of [false, true]) {
    const target = up ? 'message-0#' : 'result-314#';
    for (let i = 0; !text().includes(target); i++) {
      assert.ok(i < 220, `未到达 ${target}`);
      assert.equal(await advance(view, up, 9), 9);
      assertCacheState(view);
    }
  }

  assert.match(text(), /▾ 运行过程 · 320 次工具调用/);
  toggle();
  assert.match(text(), /message-0#[\s\S]*▸ 运行过程 · 320 次工具调用[\s\S]*first answer[\s\S]*second answer/);
  assert.doesNotMatch(text(), /result-/);
});

test('超出缓存的过程展开后，反向补页仍可读完全部工具结果', async () => {
  const records = [message(0), ...toolSteps(240), {role: 'assistant', text: 'final answer'}];
  const view = fixture(records, records.length - 1);
  const {state, renderer, calls, frame, rebuild, scroll, text} = view;
  state.rows = 30;
  rebuild();
  await scroll(true, 1000);

  assert.equal(frame().foldHitRegions.length, 1);
  const reads = calls.length;
  renderer.toggleTurn(frame().foldHitRegions[0].target.key);
  await tick();
  assert.ok(calls.length - reads <= 1);

  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    for (const match of text().matchAll(/result-(\d+)#/g)) {
      seen.add(Number(match[1]));
    }
    if (text().includes('final answer')) {
      break;
    }
    const moved = await advance(view, false, 9);
    assert.ok(moved <= 9);
  }

  assert.ok(calls.length >= Math.ceil((records.length - 1) / 64));
  assert.equal(seen.size, 240);
  assert.match(text(), /final answer/);
});

test('long journal: traverse over 20,000 rendered rows across two compactions and reread evicted pages', async t => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const {TranscriptHistorySource} = require('../../src/app/fullscreen/transcript-history-source');
  const journal = require('../../src/persistence/transcript-journal');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-scroll-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));

  const filePath = path.join(dir, 'long.jsonl');
  const records = messages(5200);
  const base = 5100;
  const entries = [journal.createTranscriptJournalStart('long', dir, 'now')];

  for (let i = 0; i < records.length; i += 10) {
    entries.push(journal.createTranscriptJournalEntry(
      journal.createAppendRecordsOperation(records.slice(i, i + 10)),
      entries.length,
      'now'
    ));

    if (i + 10 === 2000 || i + 10 === base) {
      const op = journal.createSetCompactionOperation({
        activeStartIndex: i + 10,
        summaryText: '摘要',
        createdAt: 'now'
      });
      entries.push(journal.createTranscriptJournalEntry(op, entries.length, 'now'));
    }
  }

  fs.writeFileSync(filePath, entries.map(e => JSON.stringify(e)).join('\n') + '\n');

  const live = records.slice(base);
  const source = new TranscriptHistorySource({
    baseRecordIndex: base,
    currentSession: {sessionId: 'long', sequence: entries.length - 1},
    getSessionGeneration: () => 1,
    getRecordCount: () => records.length,
    getResidentRecords: () => live,
    getCurrentSessionJournalPath: () => filePath
  });

  const start = performance.now();
  const view = fixture(records, base);
  const {renderer, history, text} = view;
  const firstMs = performance.now() - start;
  const cachedScroll = [];
  const peak = {sources: 0, records: 0};
  function observeCache() {
    const {renderRecords, sourceRecords} = renderer.pager;
    assertCacheState(view);
    peak.sources = Math.max(peak.sources, sourceRecords.size);
    peak.records = Math.max(peak.records, renderRecords.size);
  }
  observeCache();
  const reads = [];
  let pending;
  // 一个滚动意图可能串行补读多页；等待真实日志读取和随后的窗口发布，不假定一次刷新即完成。
  history.read = (a, b, signal) => {
    assert.ok(0 <= a && a < b && b <= records.length);
    const start = performance.now();
    pending = source.read(a, b, signal).then(page => {
      if (a < base) reads.push(performance.now() - start);
      return page;
    });
    return pending;
  };
  view.scroll = async (up, step) => {
    const start = performance.now();
    renderer.scrollViewport(up ? 'up' : 'down', step);
    if (!pending) cachedScroll.push(performance.now() - start);
    for (let i = 0; pending; i++) {
      assert.ok(i < records.length, '日志读取未收敛');
      const request = pending;
      pending = null;
      await request;
      await tick();
    }
    assert.equal(history.failures, 0);
    observeCache();
  };

  const expected = projection(view, records);
  assert.ok(expected.length > 20000);
  await traverse(view, expected, {upFirst: true});
  const traversed = reads.length;
  assert.equal(traversed, Math.ceil(base / 64));
  assert.ok(peak.records > FOLLOW_RECORDS && peak.sources > FOLLOW_RECORDS);
  assert.ok(renderer.pager.renderRecords.size <= FOLLOW_RECORDS);
  assert.ok(renderer.pager.sourceRecords.size <= FOLLOW_RECORDS);
  const step = view.frame().layout.windowRows - 1;
  for (let i = 0; i < Math.ceil(expected.length / step) && reads.length === traversed; i++) {
    assert.equal(await advance(view, true, step), step);
  }
  assert.ok(reads.length > traversed);
  const count = reads.length;
  renderer.scrollViewportToBottom();
  assert.equal(pending, null);
  assert.equal(reads.length, count);
  assert.match(text(), /message-5199#/);
  assert.deepEqual(view.frame().windowLines, expected.slice(-view.frame().layout.windowRows));
  assert.ok(cachedScroll.length > 0);
  cachedScroll.sort((a, b) => a - b);
  const median = cachedScroll[Math.floor(cachedScroll.length / 2)];
  t.diagnostic(`peak ${peak.sources} sources / ${peak.records} rendered records`);
  t.diagnostic(`initial fixture ${firstMs.toFixed(2)} ms, cached scroll median ${median.toFixed(3)} ms`);
  const hot = reads.slice(1).sort((a, b) => a - b);
  t.diagnostic(
    `cold ${reads[0].toFixed(2)} ms, warm median ${hot[Math.floor(hot.length / 2)].toFixed(2)} ms, ${count} disk ranges`
  );
});

test('压缩和预算省略的后缀不显示 banner，分页只在真正的会话开头显示一次', async () => {
  for (const [base, inlineLimit] of [[0, 500], [0, 0], [300, 0]]) {
    const {state, renderer, rebuild, text, scroll} = fixture(messages(302), base);
    state.renderPreferences.historyRenderLineLimit = inlineLimit;
    // 驻留消息超过预读范围时从末尾按一屏一步上翻，直到提示离开窗口。
    state.rows = 44;
    rebuild();

    assert.doesNotMatch(text(), /cwd|echo_tui 1/);
    assert.match(text(), /message-301#/);
    if (base) assert.match(text(), /已压缩/);

    for (let pass = 0; pass < 2; pass++) {
      await scroll(true, base ? 3 : 88);
      assert.match(text(), base ? /message-299#[\s\S]*message-300#/ : /message-28[0-9]#/);
      assert.doesNotMatch(text(), /cwd|echo_tui 1|已压缩|未展开/);

      await scroll(true, 2000);
      assert.match(text(), /cwd[\s\S]*message-0#/);
      assert.equal(text().match(/echo_tui 1/g)?.length, 1);

      renderer.scrollViewportToBottom();
      assert.match(text(), /message-301#/);
      assert.doesNotMatch(text(), /cwd|echo_tui 1/);
    }
  }
});

test('单条长消息双向滚动与完整 Markdown 投影逐行相同', async () => {
  const text = [
    '## 结果', '相同内容\n'.repeat(501), '| name | value |', '| --- | --- |', '| A | 你好 |', '',
    '```ts', 'const x = 42;\n'.repeat(81), '```', '末尾 **重点**\n'.repeat(620)
  ].join('\n');
  const records = [{role: 'assistant', text}];
  const view = fixture(records);
  const expected = projection(view, records);
  const cached = view.renderer.pager.renderRecords.get(0).renderedLines;
  assert.deepEqual(cached, expected);
  await traverse(view, expected, {upFirst: true, observe() {
    assert.equal(view.renderer.pager.renderRecords.get(0).renderedLines, cached);
  }});
});

test('内容位置不受读取批次、同文记录和不可见记录影响', async () => {
  const records = [message(0), {role: 'system', text: 'private'}, message(0), message(0)];
  for (const base of [0, 2, 4]) {
    const view = fixture(records, base);
    view.state.rows = 40;
    view.rebuild();
    const visible = () => view.renderer.window.lines.filter(line => line.source.kind === 'record');
    const right = visible();
    await view.scroll(true, 100);
    const full = visible();
    assert.deepEqual(full.map(line => line.text), projection(view, records));
    assert.deepEqual(full.filter(line => !line.row).map(line => line.source.id.index), [0, 2, 3]);
    for (const index of [0, 2, 3]) {
      const rows = full.filter(line => line.source.id.index === index);
      assert.deepEqual(rows.map(line => line.row), rows.map((_, i) => i));
    }
    if (base === 2) assert.deepEqual(right, full.filter(line => line.source.id.index >= 2));
  }
});

test('进行中的一轮上翻越过多个读取区间，不能按页提前折叠', async () => {
  const records = [message(0), ...toolSteps(300)];
  const view = fixture(records);
  view.state.mainTurnActive = true;
  view.state.mainTurnStartIndex = 0;
  view.state.rows = 35;
  view.rebuild();
  await view.scroll(true, 1500);
  assert.match(view.text(), /message-0#/);
  await view.scroll(false, 12);
  assert.match(view.text(), /result-0#/);
  assert.doesNotMatch(view.text(), /运行过程/);
  assert.equal(view.frame().foldHitRegions.length, 0);
});

test('未结束的长流式段可上翻到正式历史，不请求尚不存在的第六条记录', async () => {
  for (const kind of ['streaming', 'shell_output']) {
    const view = fixture(messages(5));
    const output = Array.from({length: 2100}, (_, i) => `part-${i}#\n`).join('');
    view.state.pending = kind === 'streaming'
      ? {kind, text: output + '\npending'}
      : {kind, commandLine: 'echo lines', output: output + 'pending'};
    view.renderer.render(view.state);
    await view.scroll(true, 2096);
    assert.match(view.text(), /part-0#/);
    assert.doesNotMatch(view.text(), /pending/);
    await view.scroll(true, 20);
    assert.match(view.text(), /message-\d#/);
    assert.ok(view.calls.every(([a, b]) => a >= 0 && b <= 5));
    assert.equal(view.history.failures, 0);
    view.renderer.scrollViewportToBottom();
    assert.match(view.text(), /part-2099#/);
  }
});

test('首次取窗按实际可见内容补齐，收起的工具结果不能把提问挤出首屏', () => {
  const view = fixture([message(1234), ...toolSteps(210), {role: 'assistant', text: 'answer'}]);
  assert.match(view.text(), /message-1234#[\s\S]*210 次工具调用[\s\S]*answer/);
  assert.equal(view.calls.length, 0);
});

test('首次打开只排版窗口附近的消息，普通刷新不重复排版历史', () => {
  let visited = 0;
  const records = messages(300);
  for (const record of records.slice(0, -30)) {
    const text = record.text;
    Object.defineProperty(record, 'text', {get() { visited++; return text; }});
  }
  const view = fixture(records);
  assert.match(view.text(), /message-299#/);
  view.renderer.render(view.state);
  assert.equal(visited, 0);
  assert.equal(view.calls.length, 0);
});

test('远端阅读时微量和大批追加只更新尾部；挂起读取不阻塞下一帧回底', async () => {
  const records = messages(2500);
  const view = fixture(records, 2498);
  await view.scroll(true, 6000);

  let signal, resolve;
  view.history.read = (a, b, abort) => {
    view.calls.push([a, b]);
    signal = abort;
    return new Promise(done => { resolve = () => done(records.slice(a, b)); });
  };
  await view.scroll(true, 2500);
  assert.ok(signal && !signal.aborted);

  const before = view.text();
  const calls = view.calls.length;
  const pager = view.renderer.pager;
  const anchors = positions(view);
  const cached = new Map(view.renderer.window.lines.map(({source}) => {
    assert.equal(source.kind, 'record');
    const lines = pager.renderRecords.get(source.id.index).renderedLines;
    assert.ok(lines?.length);
    return [source.id.index, lines];
  }));
  const checkReading = () => {
    assert.equal(view.text(), before);
    assert.deepEqual(positions(view), anchors);
    for (const [index, lines] of cached) assert.equal(pager.renderRecords.get(index).renderedLines, lines);
    assertCacheState(view);
  };
  const append = count => {
    const batch = Array.from({length: count}, (_, i) => message(records.length + i));
    records.push(...batch);
    view.renderer.renderRecords({...view.state, records: batch});
    checkReading();
    assert.equal(view.calls.length, calls);
  };

  append(1800);
  for (let i = 0; i < 700; i++) append(1);
  view.state.pending = {kind: 'streaming', text: 'stable output\n\npending output'};
  view.renderer.render(view.state);
  checkReading();
  assert.ok(!signal.aborted);

  view.renderer.scrollViewportToBottom();
  assert.ok(signal.aborted);
  assert.match(view.text(), /message-4999#[\s\S]*stable output[\s\S]*pending output/);
  const latest = view.text();
  resolve();
  await tick();
  assert.equal(view.text(), latest);
  assert.equal(view.calls.length, calls);
});

// 回看无容量限制；跟随只保留近期位置、本屏和相应依赖。
function assertCacheState({renderer}) {
  const {renderRecords, sourceRecords, recordEndIndex} = renderer.pager;
  const {lines, following, request} = renderer.window;
  if (!following || request) return;
  const visible = new Set(lines.filter(l => 'id' in l.source).map(l => l.source.id.index));
  const floor = recordEndIndex - FOLLOW_RECORDS;
  for (const {start, end, process} of renderer.pager.confirmedTurns.values()) {
    assert.ok(end > floor || visible.has(start) || visible.has(process.id.index));
    visible.add(start);
  }
  const dependencies = new Set();
  for (const [index, unit] of renderRecords) {
    assert.ok(index >= floor || visible.has(index), `跟随态残留远端排版 ${index}`);
    for (const record of unit.records) dependencies.add(record);
  }
  for (const [index, record] of sourceRecords) {
    assert.ok(index >= floor || visible.has(index) || dependencies.has(record), `跟随态残留远端来源 ${index}`);
  }
}

test('超大字素离屏后仍在本次回看中复用，回底不读盘', async () => {
  const giant = 'A' + '\u0301'.repeat(Math.ceil((3 * 1024 * 1024) / 2));
  const view = fixture([...messages(50), {role: 'assistant', text: giant}]);
  const latest = view.frame().windowLines.slice();
  const {pager} = view.renderer;
  assert.ok(view.text().includes(giant));
  const lines = pager.renderRecords.get(50).renderedLines;
  await view.scroll(true, 36);
  assert.ok(!view.text().includes(giant));
  assert.equal(pager.renderRecords.get(50).renderedLines, lines);
  assertCacheState(view);
  const count = view.calls.length;
  view.renderer.scrollViewportToBottom();
  assert.equal(view.calls.length, count);
  assert.deepEqual(view.frame().windowLines, latest);
  assert.ok(pager.renderRecords.size > 0);
  assertCacheState(view);
});

test('一屏所需记录超过近尾保留范围仍按可见行移动，双向读取与回底不缺行', async () => {
  const records = messages(1500);
  const view = fixture(records);
  view.state.rows = 3500;
  view.rebuild();
  const rows = view.frame().layout.windowRows;
  const expected = projection(view, records);
  const visible = new Set(view.renderer.window.lines.map(line => line.source.id.index));
  assert.ok(visible.size > FOLLOW_RECORDS);
  assert.deepEqual(view.frame().windowLines, expected.slice(-rows));
  const latest = view.frame().windowLines;
  assert.equal(latest.length, rows);
  assert.equal(view.calls.length, 0);
  assertCacheState(view);
  for (const step of [5, 503, 1000]) {
    const before = view.frame().windowLines;
    await view.scroll(true, step);
    assert.equal(view.frame().windowLines.length, rows);
    assert.deepEqual(view.frame().windowLines.slice(step), before.slice(0, -step));
    assertCacheState(view);
    await view.scroll(false, step);
    assert.deepEqual(view.frame().windowLines, before);
    assertCacheState(view);
  }
  await view.scroll(true, 2500);
  const count = view.calls.length;
  view.renderer.scrollViewportToBottom();
  assert.equal(view.calls.length, count);
  assert.deepEqual(view.frame().windowLines, latest);
  assertCacheState(view);
});

test('超长单行、代码跨行状态与表格远端列宽，正反向均保持原始 ANSI', async () => {
  const cases = [
    ['plain', '中e\u0301ab'.repeat(21000)],
    ['code', ['```ts', '/*', 'let n = 1;\n'.repeat(535), '*/', 'const a = `', 'let b = 2;\n'.repeat(789), '`;', '```'].join('\n')],
    ['table', ['|项目|说明|', '|---|---:|', '|id|x|\n'.repeat(530).trim(), '|长标题列|最长单元格|', '|q|y|\n'.repeat(724)].join('\n')]
  ];
  for (const [kind, body] of cases) {
    const records = [{role: 'assistant', text: `## 开始\n${body}\n结束`}];
    const view = fixture(records);
    const expected = projection(view, records);
    const lines = view.renderer.pager.renderRecords.get(0).renderedLines;
    assert.deepEqual(lines, expected, kind);
    await traverse(view, expected, {upFirst: true, observe() {
      assert.equal(view.renderer.pager.renderRecords.get(0).renderedLines, lines, kind);
    }});
  }
});

test('长消息首次访问整条排版，逐行滚动、改变高度及双向遍历复用完整结果', async t => {
  for (const count of [2000, 10000, 20000]) {
    const text = Array.from({length: count}, (_, i) => `line-${i}#`).join('\n');
    const records = [{role: 'assistant', text}, message(1)];
    const view = fixture(records, 1);
    view.state.rows = 80;
    view.rebuild();
    const {renderer, calls, state} = view;
    assert.deepEqual(calls, []);
    await view.scroll(true, 1);
    const lines = renderer.pager.renderRecords.get(0).renderedLines;
    assert.equal(lines.length, count + 1);
    assert.deepEqual(lines, projection(view, records.slice(0, 1)));
    const reads = calls.length;
    assert.equal(reads, 1);
    let hits = 0;
    const checkHit = () => {
      assert.equal(calls.length, reads);
      assert.equal(renderer.pager.renderRecords.get(0).renderedLines, lines);
      hits++;
    };
    for (const draft of ['one\ntwo\nthree', 'draft']) {
      state.composer = createComposer(draft);
      renderer.render(state);
      checkHit();
      assert.equal(await advance(view, true, 1), 1);
      checkHit();
    }
    await traverse(view, projection(view, records), {observe: checkHit});
    t.diagnostic(`${count} 行：${hits} 次命中，${calls.length} 次读源`);
  }
});

test('超长正文离屏后仍可反向复用，回到跟随且远离尾部后释放', async t => {
  const count = Math.ceil((3 * 1024 * 1024) / 128);
  const text = Array.from({length: count}, (_, i) => `line-${i}# ${'x'.repeat(40)}`).join('\n');
  const records = [...messages(50), {role: 'assistant', text}];
  const view = fixture(records);
  const {pager} = view.renderer;
  const lines = pager.renderRecords.get(50).renderedLines;
  assert.deepEqual(lines, projection(view, records.slice(50)));
  const peak = lines.reduce((n, line) => n + 64 + 2 * line.length, 0);
  assert.ok(peak > 3 * 1024 * 1024);
  for (const up of [true, true, false]) {
    assert.equal(await advance(view, up, 1), 1);
    assert.equal(pager.renderRecords.get(50).renderedLines, lines);
    assertCacheState(view);
  }
  await view.scroll(true, lines.length + 50);
  assert.match(view.text(), /message-/);
  assert.equal(pager.renderRecords.get(50).renderedLines, lines);
  assertCacheState(view);
  view.renderer.scrollViewportToBottom();
  assert.deepEqual(view.frame().windowLines, lines.slice(-view.frame().layout.windowRows));
  assert.deepEqual(view.calls, []);
  const batch = messages(700);
  records.push(...batch);
  view.renderer.renderRecords({...view.state, records: batch});
  assert.equal(pager.renderRecords.has(50), false);
  assert.equal(pager.sourceRecords.has(50), false);
  t.diagnostic(`单条 ${peak} 估算字节，跟随态移出近尾范围后释放`);
});

test('稳定段超出缓存后重建、双向续读和正式交接不越界，仍可复制同一行', async () => {
  for (const kind of ['streaming', 'reasoning_streaming', 'shell_output']) {
    const records = messages(5);
    const view = fixture(records);
    const {renderer, state, history, calls} = view;
    state.mainTurnActive = true;
    state.renderPreferences = {...state.renderPreferences, showReasoningSummary: true};
    const output = Array.from({length: 4200}, (_, i) => `part-${i}#\n`).join('');
    state.pending = kind === 'shell_output'
      ? {kind, commandLine: '$ lines', output: output + 'end'} : {kind, text: output + 'end'};
    renderer.render(state);
    const latest = view.text();
    view.rebuild();
    assert.equal(view.text(), latest);
    await view.scroll(true, 4210);
    assert.match(view.text(), /message-/);
    await view.scroll(false, 34);
    assert.doesNotMatch(view.text(), /end/);
    assert.ok(calls.every(([a, b]) => a >= 0 && a < b && b <= 5));
    assert.equal(history.failures, 0);
    const selected = selectLine(view, /part-\d+#/);
    renderer.render(state);
    const before = view.text();
    const record = kind === 'shell_output' ? {role: 'shell', text: '$ lines\n\n' + output + 'end'}
      : {role: kind === 'streaming' ? 'assistant' : 'reasoning_summary', text: output + 'end'};
    records.push(record);
    state.pending = null;
    if (kind === 'shell_output') renderer.renderRecords({...state, records: [record]});
    else renderer.render(state, record);
    assert.equal(view.text(), before);
    assert.equal(renderer.selection.finishSelection(), selected);
    assert.equal(renderer.stream.segments.length, 0);
    assert.ok(renderer.window.lines.every(({source}) => source.kind === 'record' && source.id.index === 5));
    const count = calls.length;
    renderer.scrollViewportToBottom();
    assert.equal(calls.length, count);
    assert.equal(view.text().match(/part-4199#/g)?.length, 1);
    assert.equal(view.text().match(/end/g)?.length, 1);
    const completed = view.text();
    view.rebuild();
    assert.equal(view.text(), completed);
  }
});

test('中断同时落成摘要、部分正文与提示时，按各自真实位置交接，不重复稳定行', async () => {
  const records = messages(5);
  const view = fixture(records);
  const {renderer, state} = view;
  const reasoning = {role: 'reasoning_summary', text: '推理前缀\n第二行'};
  const partial = {role: 'assistant', text: Array.from({length: 2100}, (_, i) => `body-${i}#`).join('\n')};
  const notice = {role: 'error', text: 'interrupted'};
  state.mainTurnActive = true;
  state.renderPreferences = {...state.renderPreferences, showReasoningSummary: true};
  state.pending = {kind: 'reasoning_streaming', text: reasoning.text};
  renderer.render(state);
  state.pending = {kind: 'streaming', reasoningText: reasoning.text, text: partial.text};
  renderer.render(state);
  await view.scroll(true, 800);
  const selected = selectLine(view, /body-/);
  renderer.render(state);
  const before = view.text();

  records.push(reasoning, partial, notice);
  state.pending = null;
  state.mainTurnActive = false;
  renderer.render(state, reasoning);
  assert.equal(view.text(), before);
  renderer.render(state, partial);
  renderer.renderRecords({...state, records: [notice]});
  assert.equal(view.text(), before);
  assert.equal(renderer.selection.finishSelection(), selected);
  assert.equal(renderer.stream.segments.length, 0);
  assert.ok(renderer.window.lines.length > 0);
  for (const {source, row, text} of renderer.window.lines) {
    assert.equal(source.kind, 'record');
    assert.equal(source.id.index, 6);
    assert.equal(text, renderer.pager.renderRecords.get(6).renderedLines[row]);
  }
  assert.deepEqual(renderer.pager.renderRecords.get(6).renderedLines, projection(view, [partial]));
  renderer.scrollViewportToBottom();
  assert.match(view.text(), /body-2099#[\s\S]*interrupted/);
  const latest = view.text();
  view.rebuild();
  assert.equal(view.text(), latest);
});

test('重试与改写后的正式尾部不复用同号临时选区', () => {
  const records = messages(5);
  const view = fixture(records);
  const {renderer, state} = view;
  state.pending = {kind: 'streaming', text: 'old\n\nunstable'};
  renderer.render(state);
  selectLine(view, /old/);
  state.pending = {kind: 'streaming', text: 'new\n\nunstable'};
  renderer.render(state);
  assert.equal(renderer.selection.hasSelection(), false);
  assert.doesNotMatch(view.text(), /old/);
  selectLine(view, /new/);
  const final = {role: 'assistant', text: 'replacement'};
  records.push(final);
  state.pending = null;
  renderer.render(state, final);
  assert.equal(renderer.selection.hasSelection(), false);
  assert.match(view.text(), /replacement/);
  assert.doesNotMatch(view.text(), /unstable|new/);
});

test('点击折叠只清除内容受影响的选区，回答中的选区仍指向原文', () => {
  const view = fixture([message(1), ...toolSteps(2), {role: 'assistant', text: 'final-answer'}]);
  view.state.rows = 45;
  view.rebuild();
  const toggle = () => view.renderer.toggleTurn(view.frame().foldHitRegions[0].target.key);
  const selected = selectLine(view, /final-answer/);
  toggle();
  assert.equal(view.renderer.selection.finishSelection(), selected);
  selectLine(view, /result-0#/);
  toggle();
  assert.equal(view.renderer.selection.finishSelection(), null);
  assert.doesNotMatch(view.text(), /result-0#/);
});

test('跨块拖选到已加载边界时不读历史，释放后仍可复制正文，清除后不再高亮', () => {
  const view = fixture(messages(150), 120);
  const {selection} = view.renderer;
  const top = view.frame().layout.tabBarLines.length + 1;
  selection.beginSelection(top + 8, 5);
  assert.equal(selection.updateSelection(top, 7), 'up');
  for (let i = 0; i < 80; i++) view.renderer.scrollViewport('up', 1);
  assert.equal(view.calls.length, 0);
  const copied = selection.endSelection(top, 1);
  assert.ok((copied.match(/message-/g) ?? []).length > 2);
  selection.clearSelection();
  assert.equal(selection.finishSelection(), null);
  assert.equal(selection.isDragging(), false);
});

test('shell 正式记录重写输出后保留命令回显，移除原输出及其选区', () => {
  const records = messages(5);
  const {renderer, state, text, frame, rebuild} = fixture(records);
  state.pending = {kind: 'shell_output', commandLine: '$ run', output: 'original-output\n'};
  renderer.render(state);
  selectLine({renderer, text, frame}, /original-output/);
  const record = {role: 'shell', text: '$ run\n\nshortened-output'};
  records.push(record);
  state.pending = null;
  renderer.renderRecords({...state, records: [record]});
  assert.equal(renderer.selection.finishSelection(), null);
  assert.doesNotMatch(text(), /original-output/);
  assert.equal(text().match(/\$ run/g)?.length, 1);
  const settled = text();
  rebuild();
  assert.equal(text(), settled);
});

test('驻留和压缩区间只统计收起过程，不排版结果；展开仅排版当前所需的记录', async () => {
  for (const released of [false, true]) {
    let formatted = 0;
    const steps = toolSteps(240);
    for (const result of steps.filter(record => record.role === 'tool_result')) {
      const text = result.text;
      Object.defineProperty(result, 'text', {get() { formatted++; return text; }});
    }
    const records = [message(1), ...steps, {role: 'assistant', text: 'visible-answer'}];
    const view = fixture(records, released ? records.length - 1 : 0);
    view.state.rows = 40;
    view.rebuild();
    await view.scroll(true, 2000);
    assert.match(view.text(), /message-1#[\s\S]*240 次工具调用[\s\S]*visible-answer/);
    assert.equal(formatted, 0);
    const key = view.frame().foldHitRegions[0].target.key;
    view.renderer.toggleTurn(key);
    await tick();
    assert.match(view.text(), /result-0#/);
    assert.ok(formatted > 0 && formatted < 240);
    assert.equal(view.renderer.toggleTurn(key), null);
  }
});

test('关闭控件后按需补齐过程正文，旧热区失效，双向滚动读回每一条结果', async () => {
  const records = [message(99), ...toolSteps(320), {role: 'assistant', text: 'final-answer'}];
  for (const expanded of [false, true]) {
    const view = fixture(records, records.length - 1);
    view.state.rows = 35;
    view.rebuild();
    await view.scroll(true, 2000);
    if (expanded) {
      view.renderer.toggleTurn(view.frame().foldHitRegions[0].target.key);
      await tick();
    }
    const key = view.frame().foldHitRegions[0].target.key;
    view.state.mouseInteractionEnabled = false;
    view.renderer.render(view.state);
    await tick();
    assert.equal(view.renderer.toggleTurn(key), null);
    assert.match(view.text(), expanded ? /result-0#/ : /result-319#/);
    await view.scroll(true, 3000);
    await traverse(view, projection(view, records), {step: 9, observe() {
      assert.equal(view.frame().foldHitRegions.length, 0);
      assert.doesNotMatch(view.text(), /运行过程/);
    }});
    assert.equal(view.history.failures, 0);
  }
});

test('过程手动展开随驻留记录重排，同号替换不能继承展开、选区或旧点击键', () => {
  const records = [message(9), ...toolSteps(2), {role: 'assistant', text: 'same-answer'}];
  const view = fixture(records);
  view.state.rows = 50;
  view.rebuild();
  view.renderer.toggleTurn(view.frame().foldHitRegions[0].target.key);
  view.state.width = 68;
  view.rebuild();
  assert.match(view.text(), /▾ 运行过程[\s\S]*result-0#/);
  const key = view.frame().foldHitRegions[0].target.key;
  selectLine(view, /same-answer/);
  records.splice(1, 5, ...toolSteps(2), {role: 'assistant', text: 'same-answer'});
  view.rebuild();
  assert.equal(view.renderer.selection.finishSelection(), null);
  assert.equal(view.renderer.toggleTurn(key), null);
  assert.match(view.text(), /▸ 运行过程/);
  view.state.width = 12;
  view.rebuild();
  assert.equal(view.frame().foldHitRegions.length, 0);
  assert.doesNotMatch(view.text(), /运行过程/);
  assert.match(view.text(), /result-\s*0#/);
});

test('隐藏追加不切断可见区间，压缩只切换读取来源，原有选区仍然有效', async () => {
  const records = [message(1)];
  const view = fixture(records);
  view.state.rows = 40;
  view.rebuild();
  const selected = selectLine(view, /message-1#/);
  for (const batch of [
    [{role: 'system', text: 'secret'}],
    [{role: 'extension', text: 'private'}, message(2)],
    [message(3)]
  ]) {
    records.push(...batch);
    view.renderer.renderRecords({...view.state, records: batch});
  }
  assert.match(view.text(), /message-1#[\s\S]*message-2#[\s\S]*message-3#/);
  assert.doesNotMatch(view.text(), /secret|private/);
  const before = view.text();
  view.state.mainTranscript.baseRecordIndex = 4;
  view.renderer.syncMainTranscript({baseRecordIndex: 4, records: records.slice(4)}, null);
  view.renderer.render(view.state);
  assert.equal(view.text(), before);
  assert.equal(view.renderer.selection.finishSelection(), selected);
  await view.scroll(true, 100);
  assert.equal(view.calls.length, 0);
});

test('会话代次改变后，即使重建帧尚未发布，旧读取也不能改变窗口或发出提示', async () => {
  for (const fail of [false, true]) {
    const view = fixture(messages(100), 99);
    let generation = 0;
    let release;
    view.history.generation = () => generation;
    view.history.read = async () => {
      await new Promise(resolve => { release = resolve; });
      if (fail) throw new Error('old generation');
      return messages(64);
    };
    view.renderer.scrollViewport('up', 100);
    const before = view.text();
    generation++;
    release();
    await tick();
    assert.equal(view.text(), before);
    assert.equal(view.history.failures, 0);
  }
});

test('子运行暂存调用等到结果再显示，外层报告补齐后与完整回放一致', () => {
  const records = [message(1)];
  const view = fixture(records);
  view.state.rows = 50;
  view.state.mainTurnActive = true;
  view.state.mainTurnStartIndex = 0;
  view.rebuild();

  const run = {role: 'subagent', runId: 'r', parentToolCallId: 'outer', agentName: 'explorer'};
  const tool = {toolCallId: 'outer', toolName: 'run_subagent'};
  const inner = {toolName: 'example', toolCallId: 'inner'};
  const push = (...batch) => {
    records.push(...batch);
    view.renderer.renderRecords({...view.state, records: batch});
  };

  push({...run, text: 'task', event: {kind: 'start', task: 'task'}});
  const before = view.text();
  push({...run, text: '', event: {kind: 'tool_call', ...inner, argumentsText: '{}'}});
  assert.equal(view.text(), before);
  push({...run, text: 'inner-result', event: {kind: 'tool_result', ...inner, ok: true, details: {kind: 'generic'}}});
  push({...run, text: 'only-report', event: {kind: 'assistant'}});
  push({...run, text: '', event: {kind: 'completed', durationMs: 10}});
  push(
    {...tool, role: 'tool_call', argumentsText: '{}', text: ''},
    {...tool, role: 'tool_result', ok: true, details: {kind: 'generic'}, text: 'only-report'}
  );

  const live = view.text();
  assert.match(live, /message-1#[\s\S]*inner-result/);
  assert.equal(live.match(/only-report/g).length, 1);
  view.rebuild();
  assert.equal(view.text(), live);
});

test('关闭鼠标后按实际窗口补齐短过程，后台激活和超出缓存页数时也与直接重建一致', async () => {
  for (const [rows, count, steps, background] of [
    [36, 4, 2, false], [60, 6, 1, false], [100, 10, 1, false], [36, 4, 2, true], [100, 10, 1, true]
  ]) {
    const records = Array.from({length: count}, (_, i) => [
      message(i), ...toolSteps(steps), {role: 'assistant', text: `answer-${i}`}
    ]).flat();
    let active = true;
    const v = fixture(records, 0, () => active);
    v.state.rows = rows;
    v.rebuild();
    const read = v.history.read;
    v.history.read = (...args) => {
      if (v.calls.length >= 2 * count + 2) throw Error('补窗未收敛');
      return read(...args);
    };
    if (background) {
      active = false;
      v.renderer.render(v.state);
    }
    v.state.mouseInteractionEnabled = false;
    v.renderer.render(v.state);
    if (background) {
      assert.equal(v.calls.length, 0);
      active = true;
      v.renderer.render(v.state);
    }
    await tick();
    assert.equal(v.history.failures, 0);
    assert.equal(v.frame().windowLines.length, v.frame().layout.windowRows, `rows=${rows}, background=${background}`);
    assertCacheState(v);
    const restored = v.text();
    const ansi = v.frame().windowLines.slice();
    assert.match(restored, new RegExp(`answer-${count - 1}`));
    v.rebuild();
    assert.equal(v.text(), restored);
    assert.deepEqual(v.frame().windowLines, ansi);
  }
});

test('输入区还原后已达末屏，下滚即使没有物理位移也恢复跟随', async () => {
  const records = messages(100);
  const v = fixture(records);
  v.state.mouseInteractionEnabled = false;
  v.state.composer = createComposer('1\n2\n3\n4\n5\n6');
  v.rebuild();
  await v.scroll(true, 3);
  v.state.composer = createComposer('');
  v.renderer.render(v.state);
  await v.scroll(false, 3);
  assert.equal(v.renderer.window.following, true);
  const next = message(100);
  records.push(next);
  v.renderer.renderRecords({...v.state, records: [next]});
  assert.match(v.text(), /message-100#/);
});

test('隐藏摘要与私有记录推进流式插入边界，增量提交等于完整重排', () => {
  for (const show of [true, false]) for (const summary of [false, true]) {
    const records = [message(0)];
    const v = fixture(records);
    const s = v.state;
    s.rows = 36;
    s.mainTurnActive = true;
    s.mainTurnStartIndex = 0;
    s.renderPreferences.showReasoningSummary = show;
    v.rebuild();
    const reasoning = {role: 'reasoning_summary', text: 'brief\nmore'};
    const answer = {role: 'assistant', text: 'stable\n\nend'};
    if (summary) {
      s.pending = {kind: 'reasoning_streaming', text: reasoning.text};
      v.renderer.render(s);
    }
    s.pending = {kind: 'streaming', text: answer.text, reasoningText: summary ? reasoning.text : undefined};
    v.renderer.render(s);
    if (summary) {
      records.push(reasoning);
      v.renderer.render(s, reasoning);
      assert.match(v.text(), /message-0#/);
    }
    const hidden = {role: 'extension', text: 'private'};
    records.push(hidden);
    v.renderer.renderRecords({...s, records: [hidden]});
    records.push(answer);
    s.pending = null;
    v.renderer.render(s, answer);
    const after = v.text();
    v.rebuild();
    assert.equal(after, v.text());
  }
});

test('流式尾部落库不取消已发出的正式历史读取', async () => {
  const records = messages(100);
  const v = fixture(records, 95);
  const answer = {role: 'assistant', text: 'stable\n\nend'};
  v.state.pending = {kind: 'streaming', text: answer.text};
  v.renderer.render(v.state);
  let release, signal;
  v.history.read = (a, b, current) => new Promise(resolve => {
    signal = current;
    release = () => resolve(records.slice(a, b));
  });
  v.renderer.scrollViewport('up', 20);
  records.push(answer);
  v.state.pending = null;
  v.renderer.render(v.state, answer);
  assert.equal(signal.aborted, false);
  release();
  await tick();
  assert.match(v.text(), /message-9[0-4]#/);
});

test('活跃轮次前半段不在窗口时，收尾按完整驻留过程补齐末屏', () => {
  for (const answer of [false, true]) {
    const records = [message(7), ...toolSteps(20)];
    const view = fixture(records);
    view.state.mainTurnActive = true;
    view.state.mainTurnStartIndex = 0;
    view.rebuild();
    assert.doesNotMatch(view.text(), /运行过程|message-7#/);
    if (answer) {
      const final = {role: 'assistant', text: 'last-answer'};
      records.push(final);
      view.renderer.renderRecords({...view.state, records: [final]});
    }
    view.state.mainTurnActive = false;
    delete view.state.mainTurnStartIndex;
    view.renderer.render(view.state);
    const end = view.text();
    assert.match(end, /message-7#[\s\S]*▸ 运行过程 · 20 次工具调用/);
    assert.equal(end.includes('last-answer'), answer);
    view.rebuild();
    assert.equal(end, view.text());
    assert.deepEqual(view.calls, []);
  }
});

test('初始窗口外的驻留过程跨页展开，宽度变化后仍展开，换会话则重新收起', async () => {
  for (const count of [3, 50, 150]) {
    const view = fixture([message(999), ...toolSteps(count), {role: 'assistant', text: 'answer'}, ...messages(65)]);
    let generation = 0;
    view.history.generation = () => generation;
    view.state.rows = 38;
    view.rebuild();
    await view.scroll(true, 3000);
    assert.match(view.text(), new RegExp(`▸ 运行过程 · ${count} 次工具调用`));
    view.renderer.toggleTurn(view.frame().foldHitRegions[0].target.key);
    await tick();
    assert.match(view.text(), /▾ 运行过程[\s\S]*result-0#/);
    view.state.width = 68;
    view.rebuild();
    await view.scroll(true, 3000);
    assert.match(view.text(), /▾ 运行过程[\s\S]*result-0#/);
    generation++;
    view.rebuild();
    await view.scroll(true, 3000);
    assert.match(view.text(), /▸ 运行过程/);
  }
});

test('默认滚轮移动三行；末尾无操作、向上夹到起点、向下恢复跟随', async () => {
  const view = fixture(messages(25));
  const {renderer, frame} = view;
  const tail = frame().windowLines;
  assert.equal(renderer.scrollViewport('down'), null);
  await view.scroll(true);
  assert.deepEqual(frame().windowLines.slice(3), tail.slice(0, -3));
  await view.scroll(false);
  assert.equal(renderer.window.following, true);
  assert.deepEqual(frame().windowLines, tail);
  await view.scroll(true, 1000);
  assert.equal(renderer.scrollViewport('up'), null);
  await view.scroll(false, 1000);
  assert.equal(renderer.window.following, true);
  assert.deepEqual(frame().windowLines, tail);
});

test('启动信息、正式消息和流式稳定段之间双向逐行滚动不漏行或重排', async () => {
  const {renderAssistantMessageLines} = require('../../src/render/blocks/message-renderer');
  const records = [message(0), message(1)];
  const view = fixture(records);
  const {state} = view;
  const text = Array.from({length: 24}, (_, i) => `stream-${i}`).join('\n');
  state.pending = {kind: 'streaming', text: `${text}\npartial`};
  view.rebuild();
  const saved = projection(view, records);
  const stable = renderAssistantMessageLines(text, state.width, state.theme);
  await traverse(view, [...saved, ...stable], {upFirst: true, step: 1, stream: true, recordRows: saved.length});
  assert.deepEqual(view.calls, []);
});

test('长用户块、CRLF 与稳定段双向逐行等同完整投影，正式缓存与临时段隔离', async () => {
  const {ShellLiveRenderer} = require('../../src/render/live/shell-renderer');
  const messages = require('../../src/render/blocks/message-renderer');
  const source = Array.from({length: 4001}, (_, i) => `内容-${i}#`).join('\n');
  const crlf = source.replaceAll('\n', '\r\n');
  const savedRecords = {
    user: {role: 'user', text: 'original', displayText: source, metadata: {interactionMode: 'plan'}},
    wrapped: {role: 'user', text: 'original', displayText: '👋🏽e\u0301中'.repeat(41000), metadata: {interactionMode: 'plan'}},
    'saved-shell': {role: 'shell', text: source},
    'saved-summary': {role: 'reasoning_summary', text: source},
    'crlf-shell': {role: 'shell', text: `$ lines\r\n\r\n${crlf}`},
    'crlf-summary': {role: 'reasoning_summary', text: crlf},
    'crlf-assistant': {role: 'assistant', text: crlf},
    'crlf-user': {role: 'user', text: 'original', displayText: `\x00${crlf}`}
  };
  for (const kind of [...Object.keys(savedRecords), 'assistant', 'reasoning_summary', 'shell', 'mixed']) {
    const saved = savedRecords[kind];
    const view = fixture(saved ? [saved] : [], saved ? 1 : 0);
    const {state, renderer, calls} = view;
    state.rows = 52;
    state.mouseInteractionEnabled = false;
    state.renderPreferences = {...state.renderPreferences, showReasoningSummary: true};
    const {width, theme} = state;
    const summary = '推理\n第二行';
    let expected;
    if (saved) {
      expected = projection(view, [saved]);
    } else if (kind === 'shell') {
      state.pending = {kind: 'shell_output', commandLine: '$ history', output: source + '\npartial'};
      expected = new ShellLiveRenderer().snapshotLines(state);
    } else if (kind === 'reasoning_summary') {
      state.pending = {kind: 'reasoning_streaming', text: source + '\npartial'};
      expected = messages.renderReasoningSummaryLines(source, width, theme);
    } else {
      state.pending = {kind: 'streaming', text: source + '\npartial'};
      expected = messages.renderAssistantMessageLines(source, width, theme);
      if (kind === 'mixed') {
        state.pending.reasoningText = summary;
        expected.unshift(...messages.renderReasoningSummaryLines(summary, width, theme), '');
      }
    }
    view.rebuild();
    assert.deepEqual(calls, []);
    let cached;
    await traverse(view, expected, {upFirst: !saved, stream: !saved, observe() {
      if (saved) {
        const lines = renderer.pager.renderRecords.get(0).renderedLines;
        if (!cached) {
          assert.deepEqual(lines, expected, kind);
          cached = lines;
        }
        assert.equal(lines, cached, kind);
        assert.equal(calls.length, 1);
      } else {
        assert.ok(renderer.stream.segments.length > 0, kind);
        assert.equal(renderer.pager.renderRecords.size, 0);
        assert.deepEqual(calls, []);
        if (!renderer.window.following) assert.doesNotMatch(view.text(), /partial/);
      }
    }});
    if (!saved) assert.match(view.text(), /partial/);
  }
});

test('活跃轮次重排后先上翻补回提问，回到底部才按全部调用收尾', async () => {
  const view = fixture([message(8), ...toolSteps(20)]);
  Object.assign(view.state, {mainTurnActive: true, mainTurnStartIndex: 0});
  view.rebuild();
  await view.scroll(true, 1000);
  const before = view.text();
  const reads = view.calls.length;
  view.state.mainTurnActive = false;
  view.renderer.render(view.state);
  assert.equal(view.text(), before);
  view.renderer.scrollViewportToBottom();
  assert.match(view.text(), /message-8#[\s\S]*▸ 运行过程 · 20 次工具调用/);
  assert.equal(view.calls.length, reads);
});

test('回看稳定段时继续追加，旧前缀与新增内容仍精确衔接', async () => {
  const {renderAssistantMessageLines} = require('../../src/render/blocks/message-renderer');
  const view = fixture([]);
  const {state, renderer, calls} = view;
  const source = Array.from({length: 1900}, (_, i) => `line-${i}#`);
  const setBody = n => {
    const text = source.slice(0, n).join('\n');
    state.pending = {kind: 'streaming', text: text + '\ntail'};
    renderer.render(state);
    return renderAssistantMessageLines(text, state.width, state.theme);
  };
  const first = setBody(1300);
  await view.scroll(true, 50);
  const before = positions(view);
  const start = renderer.window.lines[0].row;
  assert.ok(start > 0 && start < first.length);
  assert.deepEqual(view.frame().windowLines, first.slice(start, start + before.length));
  const expected = setBody(1900);
  assert.deepEqual(positions(view), before);
  assert.deepEqual(view.frame().windowLines, expected.slice(start, start + before.length));
  await traverse(view, expected, {stream: true});
  assert.deepEqual(calls, []);
});

test('重试撤销推理预览，不折叠新回答，也不丢失已完成的工具过程', () => {
  for (const [tools, short] of [[0, false], [0, true], [1, false]]) {
    const records = [message(0), ...toolSteps(tools)];
    const view = fixture(records);
    const {renderer, state} = view;
    Object.assign(state, {rows: 36, mainTurnActive: true, mainTurnStartIndex: 0});
    state.renderPreferences = {...state.renderPreferences, showReasoningSummary: true};
    view.rebuild();
    state.pending = {kind: 'reasoning_streaming', text: '撤销的推理\n'.repeat(12) + '尾行'};
    renderer.render(state);
    assert.match(view.text(), /撤销的推理/);
    state.pending = null;
    renderer.render(state);
    const commit = record => {
      records.push(record);
      renderer.render(state, record);
    };
    if (short) commit({role: 'reasoning_summary', text: '新的短摘要'});
    commit({role: 'assistant', text: 'VISIBLE ANSWER'});
    state.mainTurnActive = false;
    renderer.render(state);
    const completed = view.text();
    assert.match(completed, /VISIBLE ANSWER/);
    assert.doesNotMatch(completed, /撤销的推理/);
    if (tools) assert.match(completed, /运行过程 · 1 次工具调用/);
    view.rebuild();
    assert.equal(completed, view.text());
  }
});

test('重新开启折叠按完整驻留过程取窗，工具计数与直接重建相同', async () => {
  for (const [rows, count, tools] of [[36, 4, 2], [60, 6, 5], [100, 10, 30], [36, 1, 120], [30, 4, 240]]) {
    const records = [...messages(8), ...Array.from({length: count}, (_, i) => [
      message(100 + i), ...toolSteps(tools), {role: 'assistant', text: `answer-${i}`}
    ]).flat()];
    const v = fixture(records);
    v.state.rows = rows;
    const read = v.history.read;
    v.history.read = (...args) => {
      if (v.calls.length >= 2 * count + 8) throw Error('切换后补窗未收敛');
      return read(...args);
    };
    v.rebuild();
    const expected = v.text();
    const ansi = v.frame().windowLines.slice();
    v.state.mouseInteractionEnabled = false;
    if (count === 1) v.rebuild();
    else v.renderer.render(v.state);
    await tick();
    assert.doesNotMatch(v.text(), /运行过程/);
    v.state.mouseInteractionEnabled = true;
    v.renderer.render(v.state);
    await tick();
    assert.equal(v.history.failures, 0);
    assert.equal(v.frame().windowLines.length, v.frame().layout.windowRows);
    assert.match(v.text(), new RegExp(`运行过程 · ${tools} 次工具调用`));
    assert.equal(v.text(), expected);
    assert.deepEqual(v.frame().windowLines, ansi);
  }
});

test('超长正文与推理预览撤回后立即恢复正式末屏，不等待滚动或日志读取', () => {
  for (const kind of ['streaming', 'reasoning_streaming']) {
    const v = fixture(messages(8));
    Object.assign(v.state, {rows: 36, mainTurnActive: true, mainTurnStartIndex: 7});
    v.state.renderPreferences = {...v.state.renderPreferences, showReasoningSummary: true};
    v.rebuild();
    const before = v.text();
    const ansi = v.frame().windowLines.slice();
    const cached = new Map([...v.renderer.pager.renderRecords].filter(([, r]) => r.renderedLines)
      .map(([index, r]) => [index, r.renderedLines]));
    assert.ok(cached.size > 0);
    v.state.pending = {kind, text: 'temporary\n'.repeat(4100) + '\ntail'};
    v.renderer.render(v.state);
    assert.match(v.text(), /temporary/);
    assert.ok(v.renderer.stream.segments.length > 0);
    for (const [index, lines] of cached) assert.equal(v.renderer.pager.renderRecords.get(index)?.renderedLines, lines);
    v.state.pending = {kind: 'thinking'};
    v.renderer.render(v.state);
    const restored = v.text();
    assert.match(restored, /message-7#/);
    assert.equal(restored, before);
    assert.deepEqual(v.frame().windowLines, ansi);
    assert.equal(v.renderer.stream.segments.length, 0);
    v.rebuild();
    assert.equal(v.text(), restored);
    assert.deepEqual(v.calls, []);
  }
});

test('相邻读取批次恰好都以回答结尾时，只扫描附近轮次', async () => {
  const records = Array.from({length: 1200}, (_, i) => [message(i), {role: 'assistant', text: `response-${i}`}]).flat();
  const view = fixture(records, records.length - 6);
  await view.scroll(true, 100);
  assert.ok(view.calls.length > 0 && view.calls.length <= 2);
  assert.match(view.text(), /response-/);
  assertCacheState(view);
});

test('跨页过滤推理后仍按正式位置配对，私有分隔不能重新拼接工具对', async () => {
  for (const role of ['reasoning_summary', 'extension']) {
    const [call, result] = toolSteps(1);
    const records = [...messages(63), call, {role, text: 'private'}, result, ...messages(6)];
    const view = fixture(records);
    view.state.mouseInteractionEnabled = false;
    view.state.renderPreferences.showReasoningSummary = false;
    view.rebuild();
    await traverse(view, projection(view, records));
    const item = view.renderer.pager.renderRecords.get(63);
    assert.deepEqual(item.records.map(r => r.role), role === 'extension' ? ['tool_call'] : ['tool_call', 'tool_result']);
    assert.ok(!('start' in item) && !('end' in item));
  }
});

test('已释放的超大单条消息在窗口内不重复读盘', async () => {
  const large = Array.from({length: 18000}, (_, i) => `${i} ${'x'.repeat(55)}`).join('\n');
  const view = fixture([{role: 'user', text: large}, message(2)], 1);
  await view.scroll(true, 90);
  assert.equal(view.calls.length, 1);
  const {pager} = view.renderer;
  const result = pager.renderRecords.get(0).renderedLines;
  assert.ok(pager.renderRecords.size > 0);
  for (const up of [true, false, true]) {
    assert.equal(await advance(view, up, 1), 1);
    assert.equal(pager.renderRecords.get(0).renderedLines, result);
    assert.equal(view.calls.length, 1);
  }
  view.renderer.scrollViewportToBottom();
  assert.equal(view.calls.length, 1);
  assert.match(view.text(), /message-2#/);
});

test('提示不是起点：连续滚轮跨过压缩提示，读盘失败后原地重试只走剩余步长', async () => {
  const records = messages(50);
  const v = fixture(records, 46);
  v.state.rows = 24;
  v.rebuild();
  await v.scroll(true, 3);
  const first = v.renderer.window.lines[0];
  assert.equal(first.source.key, 'hint');
  assert.equal(v.calls.length, 0);
  const before = v.text();
  const read = v.history.read;
  v.history.read = async () => { throw new Error('unavailable'); };
  await v.scroll(true, 3);
  assert.equal(v.history.failures, 1);
  assert.equal(v.text(), before);
  v.history.read = read;
  await v.scroll(true, 3);
  assert.deepEqual(v.calls, [[0, 46]]);
  const previous = projection(v, records.slice(0, 46));
  assert.deepEqual(v.frame().windowLines, projection(v, records).slice(previous.length - (3 - first.row)).slice(0, v.frame().layout.windowRows));
  assert.doesNotMatch(v.text(), /已压缩/);
  const top = positions(v)[0];
  await v.scroll(true, 3);
  assert.equal(positions(v)[3], top);
  assert.equal(v.history.failures, 1);
});

test('首行是正式消息时，正文或摘要撤回也立即失效屏内草稿和新拖选', async () => {
  for (const kind of ['streaming', 'reasoning_streaming']) {
    const records = messages(12);
    const v = fixture(records);
    const {state, renderer} = v;
    state.renderPreferences.showReasoningSummary = true;
    state.mainTurnActive = true;
    state.mainTurnStartIndex = 11;
    state.pending = {kind, text: Array.from({length: 9}, (_, i) => `OLD-DRAFT-${i}`).join('\n')};
    renderer.render(state);
    await v.scroll(true, 3);
    const first = positions(v)[0];
    assert.equal(renderer.window.lines[0].source.kind, 'record');
    selectLine(v, /OLD-DRAFT/);
    state.pending = null;
    renderer.render(state);
    assert.equal(renderer.selection.hasSelection(), false);
    assert.doesNotMatch(v.text(), /OLD-DRAFT/);
    const answer = {role: 'assistant', text: 'new-answer'};
    records.push(answer);
    state.mainTurnActive = false;
    renderer.render(state, answer);
    assert.equal(positions(v)[0], first);
    assert.ok(renderer.window.lines.every(line => line.source.kind === 'record'));
    assert.match(v.text(), /new-answer/);
    const top = v.frame().layout.tabBarLines.length + 1;
    renderer.selection.beginSelection(top, 1);
    assert.doesNotMatch(renderer.selection.endSelection(top + 11, 60), /OLD-DRAFT/);
  }
});

test('回看末尾工具块补齐结果后按原首行重取，不继承被替换的选区', async () => {
  const [call, result] = toolSteps(1);
  const records = [...messages(10), call];
  const v = fixture(records);
  v.state.mouseInteractionEnabled = false;
  v.rebuild();
  await v.scroll(true, 1);
  selectLine(v, /Example/);
  const head = v.renderer.window.lines[0];
  records.push(result);
  v.renderer.renderRecords({...v.state, records: [result]});
  const start = projection(v, records.slice(0, head.source.id.index)).length + head.row;
  assert.deepEqual(v.frame().windowLines, projection(v, records).slice(start, start + v.frame().layout.windowRows));
  assert.equal(v.renderer.selection.hasSelection(), false);
});

test('后台交接只推进正式位置，不排版无人引用的正式内容', () => {
  let front = true;
  const records = messages(5);
  const v = fixture(records, 0, () => front);
  const {renderer, state} = v;
  const cached = renderer.pager.renderRecords.size;
  front = false;
  for (let i = 0; i < 25; i++) {
    const text = `background-${i}#\n`.repeat(1550);
    state.pending = {kind: 'streaming', text};
    renderer.render(state);
    const answer = {role: 'assistant', text};
    records.push(answer);
    state.pending = null;
    assert.equal(renderer.render(state, answer), null);
    assert.equal(renderer.pager.renderRecords.size, cached);
    assertCacheState(v);
  }
  front = true;
  renderer.render(state);
  assert.match(v.text(), /background-24#/);
  assertCacheState(v);
});

test('首次上翻挂起期间不驱逐，反向取消后收缩且迟到返回无效', async () => {
  const v = fixture(messages(2000), 1);
  const before = v.text();
  let signal, release;
  v.history.read = (a, b, s) => new Promise(resolve => {
    signal = s;
    release = () => resolve([message(0)]);
  });
  v.renderer.scrollViewport('up', 11000);
  assert.ok(signal && !signal.aborted);
  assert.equal(v.renderer.pager.renderRecords.size, 1999);
  v.renderer.render(v.state);
  assert.equal(v.renderer.pager.renderRecords.size, 1999);
  v.renderer.scrollViewport('down');
  assert.ok(signal.aborted);
  assertCacheState(v);
  release();
  await tick();
  assert.equal(v.text(), before);
  assertCacheState(v);
});

test('完整过程跨越近尾保留范围，收起和展开都可往返，回底不读盘', {timeout: 15000}, async () => {
  for (const n of [479, 480, 510, 520, 720]) {
    const records = [message(0), ...toolSteps(n), {role: 'assistant', text: 'FINAL'}];
    const v = fixture(records, records.length - 1);
    v.state.rows = 36;
    v.rebuild();
    const read = v.history.read;
    v.history.read = (...args) => {
      assert.ok(v.calls.length < 120, '过程结构不应随驱逐反复全量扫描');
      return read(...args);
    };
    const check = () => {
      assert.equal(v.history.failures, 0);
      assert.match(v.text(), new RegExp(`message-0#[\\s\\S]*▸ 运行过程 · ${n} 次工具调用[\\s\\S]*FINAL`));
      assert.doesNotMatch(v.text(), /result-/);
      assertCacheState(v);
    };
    await v.scroll(true, 3);
    check();
    const reads = v.calls.length;
    await v.scroll(true, 3);
    check();
    assert.equal(v.calls.length, reads);
    const toggle = () => v.renderer.toggleTurn(v.frame().foldHitRegions[0].target.key);
    toggle();
    await tick();
    assert.match(v.text(), /▾ 运行过程[\s\S]*result-0#/);
    for (const up of [false, true]) {
      const seen = new Set();
      for (let i = 0; ; i++) {
        assert.ok(i < 500, '双向滚动必须在步数限制内到达端点');
        for (const match of v.text().matchAll(/result-(\d+)#/g)) seen.add(Number(match[1]));
        if (v.text().includes(up ? 'message-0#' : 'FINAL')) break;
        if (n !== 720) {
          await v.scroll(up, 10000);
          break;
        }
        assert.ok(await advance(v, up, 17) <= 17);
        assertCacheState(v);
      }
      if (n === 720) assert.equal(seen.size, n);
      if (!up) assert.match(v.text(), new RegExp(`result-${n - 1}#[\\s\\S]*FINAL`));
    }
    assert.match(v.text(), /▾ 运行过程[\s\S]*result-0#/);
    toggle();
    await tick();
    check();
    const count = v.calls.length;
    v.renderer.scrollViewportToBottom();
    assert.equal(v.calls.length, count);
    check();
  }
});

test('普通 footer 刷新不再分组已确认的长过程', t => {
  const shared = require('../../src/render/transcript-renderer');
  const group = t.mock.method(shared, 'groupTranscriptRecords');
  const records = [message(0), ...toolSteps(2500), {role: 'assistant', text: 'FINAL'}];
  const v = fixture(records);
  assert.match(v.text(), /2500 次工具调用/);
  const calls = group.mock.callCount();
  assert.ok(calls > 0);
  for (let i = 0; i < 12; i++) v.renderer.render({...v.state, composer: createComposer(`draft-${i}`)});
  assert.equal(group.mock.callCount(), calls);
  assert.match(v.text(), /2500 次工具调用/);
});

test('压缩后改变输入高度，用户或助手首行都以原位置连续取窗，不读盘', async () => {
  const records = Array.from({length: 120}, (_, i) => i % 2 ? {role: 'assistant', text: `answer-${i}`} : message(i));
  for (const index of [87, 88]) {
    const v = fixture(records);
    const expected = projection(v, records);
    const start = projection(v, records.slice(0, index)).length;
    await v.scroll(true, expected.length - start - v.frame().layout.windowRows);
    assert.equal(v.renderer.window.lines[0].source.id.index, index);
    const before = positions(v);
    const lines = v.renderer.pager.renderRecords.get(index).renderedLines;
    v.state.mainTranscript = {baseRecordIndex: 110, compaction: {activeStartIndex: 110}};
    v.renderer.syncMainTranscript({baseRecordIndex: 110, records: records.slice(110)}, null);
    for (const draft of ['one\ntwo', 'one']) {
      v.state.composer = createComposer(draft);
      v.renderer.render(v.state);
      const height = v.frame().layout.windowRows;
      assert.equal(height, draft.includes('\n') ? 11 : 12);
      assert.deepEqual(positions(v), before.slice(0, height));
      assert.deepEqual(v.frame().windowLines, expected.slice(start, start + height));
      assert.equal(v.renderer.pager.renderRecords.get(index).renderedLines, lines);
    }
    assert.equal(await advance(v, false, 3), 3);
    assert.deepEqual(v.calls, []);
  }
});

test('后台回看保留原屏；向下拖选停在新压缩的缺口，松开后滚轮才读盘', async () => {
  let front = true;
  const records = messages(990);
  const v = fixture(records, 989, () => front);
  const {renderer, state} = v;
  await v.scroll(true, 3000);
  const old = renderer.pager.renderRecords.get(400).renderedLines;
  await v.scroll(false, 2970);
  const head = positions(v);
  const reads = v.calls.length;
  front = false;
  const batch = messages(2200).slice(990);
  records.push(...batch);
  renderer.renderRecords({...state, records: batch});
  state.mainTranscript = {baseRecordIndex: 2199, compaction: {activeStartIndex: 2199}};
  renderer.syncMainTranscript({baseRecordIndex: 2199, records: records.slice(2199)}, null);
  assert.equal(renderer.pager.renderRecords.get(400).renderedLines, old);
  assert.equal(renderer.pager.sourceRecords.has(1500), false);
  front = true;
  renderer.render(state);
  assert.deepEqual(positions(v), head);
  const top = v.frame().layout.tabBarLines.length + 1;
  const bottom = top + v.frame().layout.windowRows - 1;
  renderer.selection.beginSelection(top + 1, 1);
  assert.equal(renderer.selection.updateSelection(bottom + 1, 24), 'down');
  for (let i = 0; i < 100; i++) {
    if (!renderer.scrollViewport('down', 1)) break;
    assert.equal(renderer.window.following, false);
  }
  assert.match(v.text(), /message-989#/);
  const edge = positions(v);
  assert.equal(renderer.scrollViewport('down', 1), null);
  assert.deepEqual(positions(v), edge);
  assert.equal(v.calls.length, reads);
  assert.match(renderer.selection.endSelection(bottom, 24), /message-98/);
  assert.equal(await advance(v, false, 1), 1);
  assert.ok(v.calls.length > reads);
  assert.equal(renderer.pager.renderRecords.get(400).renderedLines, old);
  renderer.scrollViewportToBottom();
  assert.equal(renderer.pager.renderRecords.has(400), false);
  assert.equal(renderer.pager.sourceRecords.has(400), false);
  assert.match(v.text(), /message-2199#/);
});

test('首次上翻失败才收缩，已有阅读位置时失败或取消保留访问过的内容', async () => {
  const v = fixture(messages(1800), 100);
  const {renderer, history} = v;
  const fail = async () => { throw Error('unavailable'); };
  history.read = fail;
  await v.scroll(true, 10000);
  assert.equal(history.failures, 1);
  assert.equal(renderer.window.following, true);
  assertCacheState(v);
  await v.scroll(true, 5000);
  const before = positions(v);
  const lines = renderer.pager.renderRecords.get(900).renderedLines;
  await v.scroll(true, 10000);
  assert.equal(history.failures, 2);
  assert.deepEqual(positions(v), before);
  assert.equal(renderer.pager.renderRecords.get(900).renderedLines, lines);
  let release;
  history.read = () => new Promise(resolve => { release = resolve; });
  renderer.scrollViewport('up', 10000);
  await v.scroll(false, 1);
  release([]);
  await tick();
  assert.equal(history.failures, 2);
  assert.equal(renderer.pager.renderRecords.get(900).renderedLines, lines);
  renderer.disposeHistory();
  assert.equal(renderer.pager.renderRecords.size, 0);
  assert.equal(renderer.pager.sourceRecords.size, 0);
});

test('历史过程折叠后自动跟随，关闭鼠标能填满末屏，重新开启还原原屏', async () => {
  for (const n of [320, 480, 520, 720]) {
    const records = [message(0), ...toolSteps(n), {role: 'assistant', text: 'FINAL'}];
    const v = fixture(records, records.length - 1);
    v.state.rows = 36;
    v.rebuild();
    await v.scroll(true, 3);
    assert.equal(v.renderer.window.following, true);
    const before = v.frame().windowLines;
    assert.match(v.text(), new RegExp(`运行过程 · ${n} 次工具调用`));
    const reads = v.calls.length;
    v.state.mouseInteractionEnabled = false;
    v.renderer.render(v.state);
    assert.deepEqual(v.frame().windowLines, projection(v, records).slice(-30));
    v.state.mouseInteractionEnabled = true;
    v.renderer.render(v.state);
    assert.deepEqual(v.frame().windowLines, before);
    assert.equal(v.calls.length, reads);
    assert.equal(v.history.failures, 0);
  }
});

async function foldedHistory(...counts) {
  const records = counts.flatMap((n, i) => [message(i), ...toolSteps(n), {role: 'assistant', text: `FINAL${i}`}]);
  const v = fixture(records, records.length - 1);
  v.state.rows = 36;
  v.rebuild();
  const read = v.history.read;
  v.history.read = (...args) => {
    assert.ok(v.calls.length < 40, '读取应在有限批次内收敛');
    return read(...args);
  };
  await v.scroll(true, 3);
  assert.equal(v.renderer.window.following, true);
  assert.equal(v.history.failures, 0);
  assert.equal(v.frame().foldHitRegions.length, counts.length);
  assert.doesNotMatch(v.text(), /result-/);
  return v;
}

test('短过程跨近尾保留边界，改变输入高度仍保留提问、标题和回答', {timeout: 5000}, async () => {
  for (const pair of [[1, 260], [5, 320], [5, 250], [31, 240], [32, 320]]) {
    const v = await foldedHistory(...pair);
    const before = v.frame().windowLines;
    const reads = v.calls.length;
    assert.match(v.text(), /message-0#[\s\S]*FINAL0[\s\S]*message-1#[\s\S]*FINAL1/);
    for (const draft of ['one\ntwo', 'one']) {
      v.state.composer = createComposer(draft);
      v.renderer.render(v.state);
      assert.deepEqual(v.frame().windowLines, before, pair.join(','));
      assert.equal(v.frame().foldHitRegions.length, 2);
      assert.equal(v.calls.length, reads);
    }
  }
});

test('反复关闭再开启折叠，无需读盘即可还原较早的短过程和完整末屏', {timeout: 5000}, async () => {
  for (const pair of [[1, 260], [5, 320], [32, 320], [5, 250]]) {
    const v = await foldedHistory(...pair);
    const before = v.frame().windowLines;
    const reads = v.calls.length;
    const {pager} = v.renderer;
    for (const enabled of [false, true, false, true]) {
      v.state.mouseInteractionEnabled = enabled;
      v.renderer.render(v.state);
      v.renderer.render(v.state);
      assert.equal(v.calls.length, reads);
      if (enabled) {
        assert.deepEqual(v.frame().windowLines, before, pair.join(','));
        assert.equal(v.frame().foldHitRegions.length, 2);
        assertCacheState(v);
      } else {
        assert.match(v.text(), /result-/);
        assert.equal(v.frame().foldHitRegions.length, 0);
        // 两个提问与两个回答之外，不必保留较远的工具正文。
        assert.ok(pager.sourceRecords.size <= FOLLOW_RECORDS + 4);
        assert.ok(pager.renderRecords.size <= FOLLOW_RECORDS + 4);
      }
    }
  }
});

for (const action of ['刷新后失败', '直接失败', '取消后迟到', '刷新后成功']) {
  test(`异步展开历史过程：${action}，仅取窗成功后提交开合`, {timeout: 5000}, async () => {
    const v = await foldedHistory(320);
    const {renderer, history, state, frame} = v;
    const key = frame().foldHitRegions[0].target.key;
    const before = frame().windowLines;
    const read = history.read;
    let finish, signal;
    history.read = (a, b, s) => new Promise((resolve, reject) => {
      signal = s;
      finish = () => action.includes('失败') ? reject(Error('unavailable')) : resolve(read(a, b, s));
    });
    assert.equal(renderer.toggleTurn(key), null);
    assert.ok(signal && !signal.aborted);
    history.read = read;
    if (action.startsWith('刷新')) {
      if (action === '刷新后成功') state.composer = createComposer('one\ntwo');
      renderer.render(state);
      assert.deepEqual(frame().windowLines, before);
      assert.equal(frame().foldHitRegions[0].target.key, key);
    }
    if (action === '取消后迟到') {
      renderer.scrollViewportToBottom();
      assert.equal(signal.aborted, true);
    }
    finish();
    await tick();
    const failures = action.includes('失败') ? 1 : 0;
    assert.equal(history.failures, failures);
    if (action !== '刷新后成功') {
      assert.deepEqual(frame().windowLines, before);
      assert.equal(frame().foldHitRegions[0].target.key, key);
      renderer.toggleTurn(key);
      await tick();
    }
    assert.equal(history.failures, failures);
    assert.match(v.text(), /▾ 运行过程 · 320 次工具调用[\s\S]*result-0#/);
    assert.equal(renderer.toggleTurn(key), null, '旧热区应在成功后失效');
    assert.match(v.text(), /▾ 运行过程/);
  });
}

test('同一分组内往返滚动不重新分组，追加后按最新内容重建', async t => {
  const shared = require('../../src/render/transcript-renderer');
  const group = t.mock.method(shared, 'groupTranscriptRecords');
  const records = messages(64);
  const v = fixture(records);
  const initial = group.mock.callCount();
  assert.ok(initial > 0);
  const before = positions(v);
  for (let i = 0; i < 12; i++) await v.scroll(true, 3);
  for (let i = 0; i < 12; i++) await v.scroll(false, 3);
  assert.deepEqual(positions(v), before);
  assert.equal(group.mock.callCount(), initial);
  const appended = message(64);
  records.push(appended);
  v.renderer.renderRecords({...v.state, records: [appended]});
  assert.match(v.text(), /message-64#/);
  assert.ok(group.mock.callCount() > initial);
});

test('首次上翻跨多批补读时追加，不以新的会话末尾重复计算步长', async () => {
  const records = messages(520);
  const v = fixture(records, 508);
  const expected = projection(v, records);
  const height = v.frame().layout.windowRows;
  const step = Math.floor(expected.length * 0.7);
  let release;
  const read = v.history.read;
  v.history.read = async (a, b) => {
    if (!release) await new Promise(resolve => { release = resolve; });
    return read(a, b);
  };
  v.renderer.scrollViewport('up', step);
  assert.ok(release);
  const appended = messages(25);
  records.push(...appended);
  v.renderer.renderRecords({...v.state, records: appended});
  release();
  await tick();
  assert.equal(v.history.failures, 0);
  assert.ok(v.calls.length > 3);
  assert.deepEqual(v.frame().windowLines, expected.slice(-step - height, -step));
  for (let i = 1; i < v.calls.length; i++) assert.equal(v.calls[i][1], v.calls[i - 1][0]);
});

test('大步长补读不反复分组已经越过的批次', async t => {
  const shared = require('../../src/render/transcript-renderer');
  const group = t.mock.method(shared, 'groupTranscriptRecords');
  const v = fixture(messages(2048), 1984);
  await v.scroll(true, 20000);
  assert.equal(v.history.failures, 0);
  assert.equal(v.calls.length, 31);
  assert.ok(group.mock.callCount() <= v.calls.length + 3, `分组次数 ${group.mock.callCount()}`);
  const banner = splitRenderedBlock(renderBanner(v.bannerContext, v.state.theme));
  const expected = [...banner, ...projection(v, [message(0)])];
  assert.deepEqual(v.frame().windowLines, expected.slice(0, v.frame().layout.windowRows));
});

test('长过程按需跨批补齐依赖，不为每次读盘重扫已有来源', async t => {
  const records = [message(0), ...toolSteps(1023), {role: 'assistant', text: 'FINAL'}];
  const v = fixture(records, records.length - 64);
  const lookup = t.mock.method(v.renderer.pager.sourceRecords, 'get');
  await v.scroll(true, 20000);
  assert.equal(v.history.failures, 0);
  assert.equal(v.calls.length, 31);
  assert.ok(lookup.mock.callCount() <= 4 * records.length, `访问来源 ${lookup.mock.callCount()} 次`);
  await v.scroll(false, 20000);
  assert.match(v.text(), /1023 次工具调用/);
  assertCacheState(v);
});

for (const count of [1, 2, 10]) {
  test(`展开 ${count} 步过程后，两端控件和留白都能双向滚过`, async () => {
    const v = fixture([message(0), ...toolSteps(count), {role: 'assistant', text: 'FINAL'}, ...messages(13)]);
    for (let i = 0; i < 100 && !v.frame().foldHitRegions.length; i++) await v.scroll(true, 1);
    v.renderer.toggleTurn(v.frame().foldHitRegions[0].target.key);
    const w = v.renderer.window;
    const controls = new Set();
    for (const step of [1, 3]) {
      for (let i = 0; i < 150 && !w.following; i++) {
        const {source, row} = w.lines[0];
        if (source.kind === 'process') controls.add(`${source.edge}:${row}`);
        const moved = await advance(v, false, step);
        if (!w.following) assert.equal(moved, step);
      }
      assert.ok(w.following);
      for (let i = 0; i < 150 && w.lines[0].source.kind !== 'decoration'; i++) {
        assert.equal(await advance(v, true, step), step);
      }
      assert.equal(w.lines[0].source.kind, 'decoration');
    }
    assert.deepEqual(controls, new Set(['title:0', 'title:1', 'close:0', 'close:1']));
  });
}

test('追加后同批短过程往返滚动复用完整分组，不交替覆盖过程前后的计划', async t => {
  const shared = require('../../src/render/transcript-renderer');
  const group = t.mock.method(shared, 'groupTranscriptRecords');
  // 4 步时同批还包含一个跨批的已确认轮次和追加的待分析消息。
  for (const count of [1, 3, 4]) {
    const records = Array.from({length: 80}, (_, i) =>
      [message(i), ...toolSteps(count), {role: 'assistant', text: `answer-${i}`}]).flat();
    const v = fixture(records);
    v.state.rows = 60;
    v.rebuild();
    const added = message(80);
    records.push(added);
    v.renderer.renderRecords({...v.state, records: [added]});
    const bottom = positions(v);
    assert.ok(v.frame().foldHitRegions.length > 3);
    const before = group.mock.callCount();
    for (let i = 0; i < 12; i++) {
      assert.equal(await advance(v, true, 3), 3);
      assert.equal(await advance(v, false, 3), 3);
      assert.deepEqual(positions(v), bottom);
    }
    const calls = group.mock.callCount() - before;
    assert.ok(calls <= 3, `每轮 ${count} 个工具，重复分组 ${calls} 次`);
  }
});

test('补读连续不可见历史按批次推进扫描，不重复查询已跳过的分组', async t => {
  for (const batches of [16, 32, 64]) {
    const hidden = Array.from({length: batches * 64}, () => ({role: 'system', text: 'hidden'}));
    const records = [...messages(64), ...hidden, message(64)];
    const v = fixture(records, records.length - 1);
    v.state.mouseInteractionEnabled = false;
    v.rebuild();
    const plan = t.mock.method(v.renderer.pager, 'planEntries');
    await v.scroll(true, 12);
    assert.equal(v.history.failures, 0);
    assert.equal(v.calls.length, batches + 1);
    const expected = projection(v, records);
    assert.deepEqual(v.frame().windowLines, expected.slice(-12 - v.frame().layout.windowRows, -12));
    assert.ok(plan.mock.callCount() <= 2 * v.calls.length + 5, `查询 ${plan.mock.callCount()} 次`);
  }
});

test('收起入口或留白位于首行时关闭鼠标，接续最终回答而不回到过程开头', async () => {
  for (const row of [0, 1]) {
    const records = [message(0), ...toolSteps(10), {role: 'assistant', text: 'FINAL'}, ...messages(13)];
    const v = fixture(records);
    const w = v.renderer.window;
    for (let i = 0; i < 100 && !v.frame().foldHitRegions.length; i++) {
      await v.scroll(true, 1);
    }
    v.renderer.toggleTurn(v.frame().foldHitRegions[0].target.key);
    for (let i = 0; i < 100; i++) {
      if (w.lines[0].source.edge === 'close' && w.lines[0].row === row) {
        break;
      }
      await v.scroll(false, 1);
    }
    assert.equal(w.lines[0].source.edge, 'close');
    assert.equal(w.lines[0].row, row);
    const answer = positions(v)[2 - row];
    v.state.mouseInteractionEnabled = false;
    v.renderer.render(v.state);
    assert.equal(positions(v)[0], answer);
    assert.match(stripAnsi(w.lines[0].text), /FINAL/);
    await advance(v, true, 1);
    await advance(v, false, 1);
    assert.equal(positions(v)[0], answer);
    assert.deepEqual(v.calls, []);
  }
});

test('驻留起点未对齐或压缩推进后，短过程往返不交替覆盖相邻批次', async t => {
  const shared = require('../../src/render/transcript-renderer');
  const group = t.mock.method(shared, 'groupTranscriptRecords');
  for (const [base, count] of [[31, 3], [55, 1], [63, 3]]) {
    const records = Array.from({length: 80}, (_, i) =>
      [message(i), ...toolSteps(count), {role: 'assistant', text: `answer-${i}`}]).flat();
    const v = fixture(records, base);
    v.state.rows = 60;
    v.rebuild();
    const added = message(80);
    records.push(added);
    v.renderer.renderRecords({...v.state, records: [added]});
    const bottom = positions(v);
    for (const start of [base, base + 7]) {
      v.state.mainTranscript = {baseRecordIndex: start, compaction: {activeStartIndex: start}};
      v.renderer.syncMainTranscript({baseRecordIndex: start, records: records.slice(start)}, null);
      const before = group.mock.callCount();
      for (let i = 0; i < 12; i++) {
        await advance(v, true, 3);
        await advance(v, false, 3);
        assert.deepEqual(positions(v), bottom);
      }
      const calls = group.mock.callCount() - before;
      assert.ok(calls <= 4, `驻留起点 ${start}，重复分组 ${calls} 次`);
      assert.deepEqual(v.calls, []);
    }
  }
});

test('下翻先取得部分可见行再跨多批不可见记录，补读不重复扫描且保持首行', async t => {
  for (const batches of [16, 32, 64]) {
    const records = messages(64);
    const v = fixture(records);
    const {state, renderer} = v;
    state.mouseInteractionEnabled = false;
    v.rebuild();
    await v.scroll(true, 3);
    const before = positions(v);
    const expected = before[4];
    const hidden = Array.from({length: batches * 64}, () => ({role: 'system', text: 'hidden'}));
    const appended = [...hidden, ...messages(12).map((_, i) => message(64 + i))];
    records.push(...appended);
    renderer.renderRecords({...state, records: appended});
    const base = 64 + hidden.length;
    state.mainTranscript = {baseRecordIndex: base, compaction: {activeStartIndex: base}};
    renderer.syncMainTranscript({baseRecordIndex: base, records: records.slice(base)}, null);
    renderer.render(state);
    assert.deepEqual(positions(v), before);
    const plan = t.mock.method(renderer.pager, 'planEntries');
    await v.scroll(false, 4);
    assert.equal(v.history.failures, 0);
    assert.equal(v.calls.length, batches);
    assert.equal(positions(v)[0], expected);
    const height = v.frame().layout.windowRows;
    const start = projection(v, records.slice(0, 64)).length - height + 1;
    assert.deepEqual(v.frame().windowLines, projection(v, records).slice(start, start + height));
    assert.ok(plan.mock.callCount() <= batches * 4 + 8, `查询 ${plan.mock.callCount()} 次`);
  }
});

test('分叉后普通同步即可读取新会话压缩前缀，旧请求和选区不跨代', async () => {
  const records = messages(150);
  const v = fixture(records, 130);
  const {renderer, state, history} = v;
  let generation = 0;
  history.generation = () => generation;
  await v.scroll(true, 4);
  selectLine(v, /message-/);
  const read = history.read;
  let release;
  history.read = async (a, b, signal) => {
    await new Promise(resolve => {
      release = resolve;
    });
    return read(a, b, signal);
  };
  renderer.scrollViewport('up', 900);
  assert.ok(release);
  generation++;
  renderer.syncMainTranscript({...state.mainTranscript, records: records.slice(130)}, null);
  renderer.render(state);
  assert.ok(renderer.window.following);
  assert.equal(renderer.selection.hasSelection(), false);
  assert.deepEqual(v.calls, []);
  history.read = read;
  await v.scroll(true, 100);
  const next = positions(v);
  assert.equal(history.failures, 0);
  assert.ok(renderer.window.lines.some(line => line.source.id?.index < 130));
  assert.ok(renderer.window.lines.every(line => line.source.id?.generation === generation));
  release();
  await tick();
  assert.deepEqual(positions(v), next);
  assert.equal(history.failures, 0);
});

test('没有追加记录时，活跃子运行切换仍更新主会话的中断标记', () => {
  const start = {
    role: 'subagent', runId: 'r', parentToolCallId: 'outer', agentName: 'explorer',
    text: 'task', event: {kind: 'start', task: 'task'}
  };
  const {state, renderer, rebuild, text} = fixture([message(0), start]);
  state.mouseInteractionEnabled = false;
  state.pending = {kind: 'subagent', runId: 'r', agentName: 'explorer', task: 'task', phase: 'thinking', elapsedMs: 1000};
  rebuild();
  assert.doesNotMatch(text(), /interrupted before completion/);
  state.pending = {...state.pending, runId: 'other'};
  renderer.render(state);
  assert.match(text(), /interrupted before completion/);
  state.pending = {...state.pending, runId: 'r'};
  renderer.render(state);
  assert.doesNotMatch(text(), /interrupted before completion/);
});

test('主会话子运行追加保留块内阅读行和选区，包括离屏与按下未拖动的位置', async () => {
  const run = {role: 'subagent', runId: 'r', parentToolCallId: 'outer', agentName: 'explorer'};
  const event = i => ({...run, text: `line-${i}#`, event: {kind: 'assistant'}});
  const records = [message(0), {...run, text: 'task', event: {kind: 'start', task: 'task'}},
    ...Array.from({length: 40}, (_, i) => event(i))];
  const v = fixture(records);
  const {state, renderer} = v;
  Object.assign(state, {mainTurnActive: true, mainTurnStartIndex: 0});
  v.rebuild();
  const append = () => {
    const added = event(records.length);
    records.push(added);
    renderer.renderRecords({...state, records: [added]});
  };
  await v.scroll(true, 6);
  const before = v.frame().windowLines.slice();
  const row = renderer.window.lines[0].row;
  const selected = selectLine(v, /line-/);
  append();
  assert.equal(renderer.window.lines[0].row, row);
  assert.equal(renderer.selection.finishSelection(), selected);
  renderer.selection.clearSelection();
  renderer.render(state);
  assert.deepEqual(v.frame().windowLines, before);
  const y = v.text().split('\n').findIndex(line => line.includes('line-')) + v.frame().layout.tabBarLines.length + 1;
  renderer.selection.beginSelection(y, 1);
  append();
  assert.equal(renderer.selection.endSelection(y, 60), selected);
  await v.scroll(true, 20);
  append();
  assert.equal(renderer.selection.finishSelection(), selected);
  assert.deepEqual(v.calls, []);
});

test('下一轮开始不收起仍在回看或拖选的上一轮，解除延迟后只折叠已完成的过程', async () => {
  for (const dragging of [false, true]) {
    const records = [message(0), ...toolSteps(10), {role: 'assistant', text: 'FINAL'}];
    const v = fixture(records);
    const {state, renderer} = v;
    Object.assign(state, {mainTurnActive: true, mainTurnStartIndex: 0});
    v.rebuild();
    if (dragging) {
      renderer.selection.beginSelection(v.frame().layout.tabBarLines.length + 2, 1);
    } else {
      await v.scroll(true, 4);
    }
    state.mainTurnActive = false;
    delete state.mainTurnStartIndex;
    renderer.render(state);
    const visible = positions(v);
    const added = [message(1), ...toolSteps(1)];
    Object.assign(state, {mainTurnActive: true, mainTurnStartIndex: records.length});
    records.push(...added);
    renderer.renderRecords({...state, records: added});
    assert.doesNotMatch(v.text(), /运行过程/);
    if (dragging) {
      renderer.selection.clearSelection();
    } else {
      assert.deepEqual(positions(v), visible);
      renderer.scrollViewportToBottom();
    }
    state.rows = 34;
    renderer.render(state);
    assert.match(v.text(), /10 次工具调用[\s\S]*FINAL[\s\S]*result-0#/);
    assert.equal(v.frame().foldHitRegions.length, 1);
  }
});

test('压缩边界的推理摘要不能证明过程起点，完整补读前不发布残缺控件', async () => {
  for (const suffix of [[], [message(1)]]) {
    const records = [message(0), ...toolSteps(1), {role: 'reasoning_summary', text: 'second'},
      ...toolSteps(1), {role: 'assistant', text: 'FINAL'}, ...suffix];
    const v = fixture(records, 3);
    v.state.renderPreferences.showReasoningSummary = true;
    v.state.rows = 28;
    v.rebuild();
    assert.deepEqual(v.calls, []);
    assert.equal(v.frame().foldHitRegions.length, 0);
    assert.match(v.text(), /second[\s\S]*result-0#/);
    await v.scroll(true, 100);
    assert.equal(v.frame().foldHitRegions.length, 1);
    assert.match(v.text(), /2 次工具调用/);
    v.renderer.toggleTurn(v.frame().foldHitRegions[0].target.key);
    assert.equal((v.text().match(/▾ 运行过程/g) ?? []).length, 1);
    assert.doesNotMatch(v.text(), /1 次工具调用/);
  }
});

test('重新开启控件时核验离屏选区，清除折叠正文但保留最终回答', async () => {
  for (const selectedBody of [true, false]) {
    const records = [message(0), ...toolSteps(2), {role: 'assistant', text: 'FINAL'}, ...messages(85)];
    const v = fixture(records);
    v.state.mouseInteractionEnabled = false;
    v.rebuild();
    await v.scroll(true, 999);
    const pattern = selectedBody ? /result-0#/ : /FINAL/;
    for (let i = 0; i < 35 && !pattern.test(v.text()); i++) {
      await v.scroll(false, 1);
    }
    const selected = selectLine(v, pattern);
    await v.scroll(false, 90);
    assert.doesNotMatch(v.text(), /FINAL|result-/);
    v.state.mouseInteractionEnabled = true;
    v.renderer.render(v.state);
    assert.equal(v.renderer.selection.hasSelection(), !selectedBody);
    assert.equal(v.renderer.selection.finishSelection(), selectedBody ? null : selected);
    assert.deepEqual(v.calls, []);
  }
});

test('只有启动信息且不足一屏时滚轮与拖选不重绘、不离开跟随', () => {
  const records = [];
  const v = fixture(records);
  v.state.rows = 20;
  v.rebuild();
  const {renderer} = v;
  const top = v.frame().layout.tabBarLines.length + 1;
  assert.ok(renderer.window.lines.length < v.frame().layout.windowRows);
  assert.equal(renderer.scrollViewport('up', 1), null);
  renderer.selection.beginSelection(top + 3, 1);
  assert.equal(renderer.selection.updateSelection(top - 1, 10), 'up');
  assert.equal(renderer.scrollViewport('up', 1), null);
  assert.ok(renderer.window.following);
  renderer.selection.clearSelection();
  records.push(...messages(20));
  renderer.renderRecords({...v.state, records});
  assert.match(v.text(), /message-19#/);
});
