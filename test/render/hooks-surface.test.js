const test = require('node:test');
const assert = require('node:assert/strict');

const {createTuiTheme} = require('../../src/config/theme-config');
const {displayWidth, stripAnsi} = require('../../src/render/layout');
const {calculateHooksDetailMaxScroll, renderHooksSurface} = require('../../src/render/footer/hooks-surface');

function createHooksSurface(overrides = {}) {
  return {
    kind: 'hooks',
    title: 'HOOKS',
    mode: 'events',
    diagnostics: [],
    events: [
      {event: 'assistant_turn_start', count: 0},
      {event: 'assistant_turn_end', count: 2},
      {event: 'assistant_turn_error', count: 0},
      {event: 'assistant_turn_cancelled', count: 0},
      {event: 'tool_call_start', count: 0},
      {event: 'tool_call_end', count: 0},
      {event: 'tool_approval_request', count: 0},
      {event: 'tool_approval_response', count: 0},
      {event: 'user_question_request', count: 0},
      {event: 'user_question_response', count: 0},
      {event: 'compaction_end', count: 0}
    ],
    selectedEvent: 'assistant_turn_end',
    eventIndex: 1,
    entries: [
      {command: 'echo done', enabled: true, timeoutMs: 1000},
      {command: 'echo disabled', enabled: false, timeoutMs: 2000}
    ],
    entryIndex: 0,
    ...overrides
  };
}

test('renderHooksSurface renders events, diagnostics, and omits verbose labels', () => {
  const layout = renderHooksSurface(createHooksSurface({
    diagnostics: ['unknown_event: 未知 hook event，已忽略']
  }), 100);
  const text = stripAnsi(layout.lines.join('\n'));

  assert.equal(layout.showCursor, false);
  assert.match(text, /HOOKS/);
  assert.doesNotMatch(text, /\.echo\/config\.json/);
  assert.match(text, /assistant_turn_start/);
  assert.match(text, /assistant_turn_end/);
  assert.match(text, /assistant_turn_start\s+0 个 Hook/);
  assert.match(text, /assistant_turn_end\s+2 个 Hook/);
  assert.doesNotMatch(text, /enabled ·/);
  assert.doesNotMatch(text, /disabled/);
  assert.match(text, /诊断/);
  assert.doesNotMatch(text, /配置：/);
  assert.doesNotMatch(text, /提示：/);
  assert.doesNotMatch(text, /"hooks"\s*:/);
  assert.doesNotMatch(text, /payload 字段文档[\s\S]*event/);
});

function isBlankBoxLine(line) {
  return /^│\s*│$/.test(line);
}

function visibleColumn(line, text) {
  const index = line.indexOf(text);
  assert.ok(index >= 0, `missing text: ${text}`);
  return index;
}

test('renderHooksSurface renders errors between form and dismiss hint', () => {
  const layout = renderHooksSurface(createHooksSurface({
    mode: 'entryDetail',
    error: 'command 不能为空。'
  }), 100);
  const lines = layout.lines.map((line) => stripAnsi(line));
  const text = lines.join('\n');
  const formEndIndex = lines.findIndex((line) => line.includes('保存更改'));
  // 提示行固定是底部边框之前最后一行内容；按位置定位，避免断言依赖具体提示文案。
  const hintIndex = lines.findIndex((line) => line.startsWith('╰')) - 1;
  const errorIndex = lines.findIndex((line) => line.includes('command 不能为空'));

  assert.ok(formEndIndex >= 0);
  assert.doesNotMatch(text, /Save hooks/);
  assert.doesNotMatch(text, /Back to entries/);
  assert.ok(hintIndex >= 0);
  assert.ok(errorIndex > formEndIndex);
  assert.ok(errorIndex < hintIndex);
  assert.equal(errorIndex, formEndIndex + 2);
  assert.equal(hintIndex, errorIndex + 2);
  assert.ok(isBlankBoxLine(lines[errorIndex - 1]));
  assert.ok(isBlankBoxLine(lines[errorIndex + 1]));
  assert.equal(visibleColumn(lines[errorIndex], 'command 不能为空。'), visibleColumn(lines[formEndIndex], '保存更改'));
  assert.equal(visibleColumn(lines[hintIndex], '↑/↓'), visibleColumn(lines[formEndIndex], '保存更改'));
  assert.equal(visibleColumn(lines[errorIndex], '▌'), visibleColumn(lines[formEndIndex], '保存更改') - 2);
});

test('renderHooksSurface renders empty and disabled entry states', () => {
  const empty = renderHooksSurface(createHooksSurface({
    mode: 'entries',
    selectedEvent: 'tool_call_start',
    eventIndex: 4,
    entries: [],
    entryIndex: 0
  }), 80);
  const disabled = renderHooksSurface(createHooksSurface({mode: 'entries', entryIndex: 1}), 100);

  assert.match(stripAnsi(empty.lines.join('\n')), /当前事件没有 Hook 配置/);
  assert.match(stripAnsi(empty.lines.join('\n')), /添加 Hook/);
  assert.match(stripAnsi(empty.lines.join('\n')), /保存更改/);
  assert.doesNotMatch(stripAnsi(empty.lines.join('\n')), /按 a 添加/);
  assert.match(stripAnsi(disabled.lines.join('\n')), /○ 禁用/);
  assert.match(stripAnsi(disabled.lines.join('\n')), /echo disabled/);
});

test('renderHooksSurface renders entry windowing and detail edit block cursor', () => {
  const entries = Array.from({length: 12}, (_value, index) => ({
    command: `echo ${index + 1}`,
    enabled: true,
    timeoutMs: 1000 + index
  }));
  const listLayout = renderHooksSurface(createHooksSurface({
    mode: 'entries',
    entries,
    entryIndex: 10
  }), 100);
  const detailLayout = renderHooksSurface(createHooksSurface({
    mode: 'entryDetail',
    entries,
    entryIndex: 10,
    detailIndex: 0,
    editTarget: 'command',
    editBuffer: 'echo edited'
  }), 100);
  const listText = stripAnsi(listLayout.lines.join('\n'));
  const detailText = stripAnsi(detailLayout.lines.join('\n'));

  assert.equal(detailLayout.showCursor, false);
  assert.match(listText, /↑/);
  assert.match(detailText, /命令/);
  assert.match(detailText, /超时时间/);
  assert.match(detailText, /echo edited█/);
  assert.match(detailText, /启用状态[\s\S]*─+[\s\S]*运行模拟测试[\s\S]*删除 Hook[\s\S]*保存更改/);
  assert.doesNotMatch(detailText, /Save hooks/);
  assert.doesNotMatch(detailText, /Back to entries/);
  assert.doesNotMatch(detailText, /重排/);
});

test('renderHooksSurface wraps long command instead of horizontal scrolling', () => {
  const command = 'node scripts/hook.js --first alpha --second beta --final final-marker';
  const text = stripAnsi(renderHooksSurface(createHooksSurface({
    mode: 'entryDetail',
    entries: [{command, enabled: true, timeoutMs: 1000}],
    detailIndex: 0
  }), 80).lines.join('\n'));

  // 折行展示：命令被按宽度切成多行，去掉换行与行框后完整可见，且不再有横向窗口标记。
  const flattened = text.replace(/[\s│]+/gu, '');
  assert.match(flattened, /nodescripts\/hook\.js/);
  assert.match(flattened, /final-marker/);
  assert.doesNotMatch(text, /…/);
});

test('renderHooksSurface reaches every command line by scrolling a short budget', () => {
  const command = 'node scripts/hook.js --first alpha --second beta --third gamma --fourth delta --final final-marker';
  const surface = createHooksSurface({
    mode: 'entryDetail',
    entries: [{command, enabled: true, timeoutMs: 1000}],
    detailIndex: 0
  });
  const maxScroll = calculateHooksDetailMaxScroll(surface, 48, 15);
  const rowsAt = (scroll) => renderHooksSurface(surface, 48, undefined, 15, scroll).lines.map(stripAnsi)
    .map((line) => line.replace(/^│ ?/u, '').replace(/ ?│$/u, ''));
  const bodyAt = (scroll) => {
    const rows = rowsAt(scroll);
    const start = rows.findIndex((row) => /命令/u.test(row));
    const end = rows.findIndex((row) => /超时时间/u.test(row));
    return rows.slice(start + 1, end);
  };

  // 窄 + 矮时窗口必然小于正文总行数，否则这条回归测试失去意义。
  assert.ok(maxScroll > 0, `48x15 应需要滚动，实际 maxScroll=${maxScroll}`);

  const collected = [];
  for (let scroll = 0; scroll <= maxScroll; scroll += 1) {
    const rows = rowsAt(scroll);
    // 预算再紧也不许吃掉顶边，否则正文可读性换取的是标题不可见。
    assert.match(rows[0], /HOOKS/u);
    assert.ok(rows.length <= 15, `scroll=${scroll} 溢出预算：${rows.length} 行`);
    collected.push(...bodyAt(scroll));
  }

  // 逐屏滚到底后，命令全文必须完整出现过——这是「不再有横向滚动」后唯一的完整阅读路径。
  const flattened = collected.join('').replace(/[\s│]+/gu, '');
  assert.equal(flattened, command.replace(/\s+/gu, ''));
  // 末尾偏移必须停在末行，不能提前停住或越过。
  assert.match(bodyAt(maxScroll).join(''), /final-marker|final-mar|ker/u);
});

test('renderHooksSurface does not report scroll while the command fits', () => {
  const surface = createHooksSurface({
    mode: 'entryDetail',
    entries: [{command: 'echo done', enabled: true, timeoutMs: 1000}],
    detailIndex: 0
  });

  // 单行命令没有阅读偏移；编辑态的横向光标窗口也不得暴露为内容滚动。
  assert.equal(calculateHooksDetailMaxScroll(surface, 80, 24), 0);
  assert.equal(calculateHooksDetailMaxScroll({...surface, editTarget: 'command', editBuffer: 'x', editCursor: 1}, 48, 15), 0);
  assert.equal(calculateHooksDetailMaxScroll({...surface, mode: 'entries'}, 48, 15), 0);
});

test('renderHooksSurface keeps tabbed and grapheme commands inside the frame', () => {
  const family = '👨‍👩‍👧‍👦';
  const command = `printf 'a\tb\tc' '${family.repeat(30)}'`;
  const lines = renderHooksSurface(createHooksSurface({
    mode: 'entryDetail',
    entries: [{command, enabled: true, timeoutMs: 1000}],
    detailIndex: 0
  }), 80).lines;
  const widths = lines.map((line) => displayWidth(line));
  const text = stripAnsi(lines.join('\n'));

  // 折行后每行宽度仍与边框对齐，且家族 emoji 不被拆散。
  assert.equal(new Set(widths).size, 1);
  assert.match(text, /👨‍👩‍👧‍👦/);
});

test('renderHooksSurface windows long command edits around the tail cursor', () => {
  const editBuffer = 'node scripts/hook.js --first alpha --second beta --final final-marker';
  const text = stripAnsi(renderHooksSurface(createHooksSurface({
    mode: 'entryDetail',
    entries: [{command: '', enabled: true, timeoutMs: 1000}],
    detailIndex: 0,
    editTarget: 'command',
    editBuffer
  }), 80).lines.join('\n'));

  assert.match(text, /命令/);
  assert.match(text, /…/);
  assert.match(text, /final-marker█/);
  assert.doesNotMatch(text, /node scripts\/hook\.js/);
});

test('renderHooksSurface follows a command edit cursor in the middle', () => {
  const editBuffer = 'node scripts/hook.js --first alpha --second beta --final final-marker';
  const editCursor = editBuffer.indexOf('second') + 2;
  const lines = renderHooksSurface(createHooksSurface({
    mode: 'entryDetail',
    entries: [{command: '', enabled: true, timeoutMs: 1000}],
    detailIndex: 0,
    editTarget: 'command',
    editBuffer,
    editCursor
  }), 80).lines.map((line) => stripAnsi(line));
  const commandLine = lines.find((line) => line.includes('命令'));

  assert.match(commandLine, /….*█.*…/);
  assert.match(commandLine, /se█cond/);
  assert.doesNotMatch(commandLine, /node scripts\/hook\.js/);
  assert.doesNotMatch(commandLine, /final-marker/);
});

test('renderHooksSurface keeps the command edit window filled when moving left from the end', () => {
  const editBuffer = Array.from({length: 80}, (_value, index) => String(index % 10)).join('');
  const renderValue = (editCursor) => {
    const lines = renderHooksSurface(createHooksSurface({
      mode: 'entryDetail',
      entries: [{command: '', enabled: true, timeoutMs: 1000}],
      detailIndex: 0,
      editTarget: 'command',
      editBuffer,
      editCursor
    }), 80).lines.map((line) => stripAnsi(line));
    const commandLine = lines.find((line) => line.includes('命令'));
    return commandLine.match(/[0-9…█]+/)[0];
  };
  const atEnd = renderValue(editBuffer.length);
  const oneLeft = renderValue(editBuffer.length - 1);

  assert.match(atEnd, /^….*9█$/);
  assert.match(oneLeft, /^….*8█9$/);
  assert.equal(displayWidth(oneLeft), displayWidth(atEnd));
});

test('renderHooksSurface renders synthetic test status as a bottom message only', () => {
  const layout = renderHooksSurface(createHooksSurface({
    mode: 'entries',
    test: {
      command: 'echo done',
      entryIndex: 0,
      event: 'assistant_turn_end',
      status: 'completed',
      result: {
        ok: false,
        exitCode: 2,
        durationMs: 45,
        stdout: 'out\nline2',
        stdoutTruncated: true,
        stderr: 'bad',
        stderrTruncated: false
      }
    }
  }), 100);
  const lines = layout.lines.map((line) => stripAnsi(line));
  const text = lines.join('\n');
  const formEndIndex = lines.findIndex((line) => line.includes('保存更改'));
  const testIndex = lines.findIndex((line) => line.includes('模拟测试：失败'));
  // 同上：提示行是底部边框之前最后一行，位置与文案解耦。
  const hintIndex = lines.findIndex((line) => line.startsWith('╰')) - 1;

  assert.ok(formEndIndex >= 0);
  assert.ok(testIndex > formEndIndex);
  assert.ok(testIndex < hintIndex);
  assert.equal(testIndex, formEndIndex + 2);
  assert.equal(hintIndex, testIndex + 2);
  assert.ok(isBlankBoxLine(lines[testIndex - 1]));
  assert.ok(isBlankBoxLine(lines[testIndex + 1]));
  assert.equal(visibleColumn(lines[testIndex], '模拟测试：失败'), visibleColumn(lines[formEndIndex], '保存更改'));
  assert.equal(visibleColumn(lines[hintIndex], '↑/↓'), visibleColumn(lines[formEndIndex], '保存更改'));
  assert.equal(visibleColumn(lines[testIndex], '▌'), visibleColumn(lines[formEndIndex], '保存更改') - 2);
  assert.doesNotMatch(text, /exit 2/);
  assert.doesNotMatch(text, /45ms/);
  assert.doesNotMatch(text, /stdout/);
  assert.doesNotMatch(text, /stderr/);
  assert.doesNotMatch(text, /真实 lifecycle hook/);
});

test('renderHooksSurface uses the same focus bar for selected rows and feedback rows', () => {
  const theme = createTuiTheme({footer: {focusBar: '┃'}}).footer;
  const layout = renderHooksSurface(createHooksSurface({
    mode: 'entries',
    entries: [{command: 'echo done', enabled: true, timeoutMs: 1000}],
    entryIndex: 0,
    test: {
      command: 'echo done',
      entryIndex: 0,
      event: 'assistant_turn_end',
      status: 'completed',
      result: {
        ok: true,
        exitCode: 0,
        durationMs: 12,
        stdout: '',
        stdoutTruncated: false,
        stderr: '',
        stderrTruncated: false
      }
    }
  }), 100, theme);
  const lines = layout.lines.map((line) => stripAnsi(line));
  const activeIndex = lines.findIndex((line) => line.includes('#1'));
  const testIndex = lines.findIndex((line) => line.includes('模拟测试：成功'));

  assert.ok(activeIndex >= 0);
  assert.ok(testIndex > activeIndex);
  assert.equal(visibleColumn(lines[activeIndex], '┃'), visibleColumn(lines[testIndex], '┃'));
  assert.equal(visibleColumn(lines[activeIndex], '#1'), visibleColumn(lines[testIndex], '模拟测试：成功'));
  assert.doesNotMatch(lines[testIndex], /▌/);
});

test('renderHooksSurface positions the editing cursor at grapheme boundaries', () => {
  const text = stripAnsi(renderHooksSurface(createHooksSurface({
    mode: 'entryDetail',
    editTarget: 'command',
    editBuffer: 'echo 👩‍💻e\u0301x',
    editCursor: 7
  }), 100).lines.join('\n'));
  assert.match(text, /echo 👩‍💻e\u0301█x/u);
});

test('renderHooksSurface renders timeout test status', () => {
  const layout = renderHooksSurface(createHooksSurface({
    mode: 'entries',
    test: {
      command: 'sleep',
      entryIndex: 0,
      event: 'assistant_turn_end',
      status: 'completed',
      result: {
        ok: false,
        timedOut: true,
        durationMs: 1000,
        stdout: '',
        stdoutTruncated: false,
        stderr: '',
        stderrTruncated: false
      }
    }
  }), 100);

  assert.match(stripAnsi(layout.lines.join('\n')), /模拟测试：超时/);
});
