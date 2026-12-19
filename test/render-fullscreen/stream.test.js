const test = require('node:test');
const assert = require('node:assert/strict');
const {DEFAULT_TUI_THEME} = require('../../src/config/theme-config');
const {DEFAULT_RENDER_PREFERENCES} = require('../../src/config/app-settings-config');
const {StreamingLiveRenderer} = require('../../src/render/live/streaming-renderer');
const {ShellLiveRenderer} = require('../../src/render/live/shell-renderer');
const messages = require('../../src/render/blocks/message-renderer');
const {TranscriptStream} = require('../../src/render-fullscreen/transcript/stream');

const hidden = {role: 'extension', text: 'private'};
const body = (text, reasoningText) => ({kind: 'streaming', text, reasoningText});
const summary = text => ({kind: 'reasoning_streaming', text});
const shell = (output, commandLine = '$ run') => ({kind: 'shell_output', commandLine, output});

function fixture(showReasoningSummary = true) {
  const stream = new TranscriptStream();
  const state = {
    mainTurnActive: true, width: 22, theme: DEFAULT_TUI_THEME,
    renderPreferences: {...DEFAULT_RENDER_PREFERENCES, showReasoningSummary}
  };
  const settled = [];
  function update(pending, committed = []) {
    return stream.update({...state, pending}, committed, (segment, record) => settled.push({segment, record})).pending;
  }
  return {state, stream, settled, update};
}

test('逐字符推进的摘要、正文和 shell 与共享快照逐行一致，重复刷新不追加', () => {
  for (const [draft, source] of [
    [summary, '首行\n下一行\t中🙂换行'.repeat(4) + '\n尾'],
    [body, '标题\n\n```ts\nlet x = 1;\n```\n| a | b |\n|---|---|\n| 长内容 | 2 |\n\n尾'],
    [shell, '  \r\n进度\r更新\r\n\n输出\n尾']
  ]) {
    const {state, stream, settled, update} = fixture();
    let text = '';
    for (const char of source) {
      const pending = Object.freeze(draft(text += char));
      const options = {...state, pending};
      const live = draft === shell ? new ShellLiveRenderer() : new StreamingLiveRenderer();
      const expected = live.snapshotLines(options);
      const actual = update(pending);
      assert.equal(actual.historyText, live.injectHistory(options).pending.historyText);
      assert.equal(actual.historyRawLength, live.injectHistory(options).pending.historyRawLength);
      assert.deepEqual(update(pending, [hidden]), actual);
      assert.deepEqual(stream.segments.flatMap(segment => segment.renderedLines), expected);
    }
    assert.deepEqual(settled, []);
  }
});

test('摘要补齐软换行尾部，首个正文后冻结展示值，交接只消费对应段', () => {
  const {state, stream, settled, update} = fixture();
  const early = '一二三四五六七八九十十一十二';
  const late = {role: 'reasoning_summary', text: early + '迟到'};
  const answer = {role: 'assistant', text: '一\n二\n三'};
  update(summary(early));
  const [first] = stream.segments;
  update(body('一\n二', early));
  const [reasoning, assistant] = stream.segments;
  assert.equal(first, reasoning);
  assert.notDeepEqual(reasoning.source, assistant.source);
  assert.deepEqual(reasoning.renderedLines, [...messages.renderReasoningSummaryLines(early, state.width, state.theme), '']);
  assert.equal(update(body('一\n二', late.text), [hidden]).reasoningText, early);
  assert.equal(update(body(answer.text), [late]).historyText, '一\n二');
  assert.deepEqual(settled, [{segment: reasoning, record: late}]);
  assert.equal(settled[0].record, late);
  assert.equal(stream.segments[0], assistant);
  update(body(answer.text, late.text), [hidden]);
  assert.deepEqual(stream.segments, [assistant]);
  assert.deepEqual(assistant.renderedLines, messages.renderAssistantMessageLines('一\n二', state.width, state.theme));
  update(null, [answer]);
  assert.deepEqual(settled[1], {segment: assistant, record: answer});
  assert.deepEqual(stream.segments, []);
});

test('正文尚无确定行也关闭摘要；禁用摘要及私有记录均不占段', () => {
  for (const show of [true, false]) {
    const {stream, settled, update} = fixture(show);
    if (!show) update(summary('不可见\n摘要'));
    update(body('首', show ? undefined : '不可见\n摘要'));
    assert.deepEqual(stream.segments, []);
    assert.equal(update(body('首\n尾', '晚到'), [hidden]).reasoningText, undefined);
    const [assistant] = stream.segments;
    update(body('首\n尾'), [{role: 'reasoning_summary', text: '晚到'}]);
    assert.deepEqual(stream.segments, [assistant]);
    assert.deepEqual(settled, []);
  }
});

test('Esc 同批落库的摘要、部分正文和提示，分次或合并通知均按原对象交接一次', () => {
  for (const separate of [true, false]) {
    const {stream, settled, update} = fixture();
    const summaryRecord = {role: 'reasoning_summary', text: '推理\n第二行'};
    const answer = {role: 'assistant', text: '正文\n尾'};
    const notice = {role: 'error', text: 'interrupted'};
    update(body(answer.text, summaryRecord.text));
    const [reasoning, assistant] = stream.segments;
    if (separate) {
      update(null, [summaryRecord]);
      assert.deepEqual(stream.segments, [assistant]);
      assert.equal(settled.length, 1);
      update(null, [answer]);
      update(null, [notice]);
    } else update(null, [summaryRecord, hidden, answer, notice]);
    assert.deepEqual(settled, [{segment: reasoning, record: summaryRecord}, {segment: assistant, record: answer}]);
    assert.deepEqual(stream.segments, []);
  }
});

test('同帧交接旧正文并开始新正文时，即使前缀相同也重新排版并冻结新摘要', () => {
  const {stream, settled, update} = fixture();
  const answer = {role: 'assistant', text: '相同前缀\n旧正文'};
  update(body(answer.text));
  const [oldBody] = stream.segments;
  const next = update(body('相同前缀\n新正文', '新摘要'), [answer]);
  const [summarySegment, newBody] = stream.segments;
  assert.deepEqual(settled, [{segment: oldBody, record: answer}]);
  assert.equal(next.reasoningText, '新摘要');
  assert.match(summarySegment.renderedLines.join('\n'), /新摘要/);
  assert.notDeepEqual(newBody.source, oldBody.source);
  assert.deepEqual(newBody.renderedLines, oldBody.renderedLines);
});

test('重试、改写、切换 owner 和重建不复用旧身份；最终改写交给正式来源验证', () => {
  const {state, stream, settled, update} = fixture();
  update(summary('旧摘要\n尾'));
  const [old] = stream.segments;
  update({kind: 'thinking', elapsedMs: 0});
  update(body('甲\n尾'));
  const [a] = stream.segments;
  update(body('乙\n尾'));
  const [b] = stream.segments;
  state.streamingOwner = 'second';
  update(body('乙\n尾'));
  const [other] = stream.segments;
  assert.equal(other.source.owner, 'second');
  stream.reset();
  assert.deepEqual(stream.segments, []);
  update(body('乙\n尾'));
  const [current] = stream.segments;
  assert.notDeepEqual(current.source, other.source);
  assert.notDeepEqual(a.source, b.source);
  const record = {role: 'assistant', text: '替换'};
  update(null, [record]);
  assert.deepEqual(settled, [...[old, a, b].map(segment => ({segment, record: undefined})), {segment: current, record}]);
});

test('shell 命令回显和输出共用一个段；回滚及换命令重置扫描，改写的正式记录仍交接回显', () => {
  const {stream, settled, update} = fixture();
  update(shell(''));
  const [echo] = stream.segments;
  assert.match(echo.renderedLines.join('\n'), /\$ run/);
  update(shell('原输出\n'));
  assert.equal(stream.segments[0], echo);
  assert.equal(update(shell('尾')).historyRawLength, 0);
  const [retry] = stream.segments;
  update(shell('新输出\n', '$ next'));
  const [next] = stream.segments;
  assert.doesNotMatch(next.renderedLines.join('\n'), /run|原输出/);
  const record = {role: 'shell', text: '$ next\n\n缩短'};
  update(null, [hidden, record]);
  assert.deepEqual(settled, [{segment: echo, record: undefined}, {segment: retry, record: undefined}, {segment: next, record}]);
  assert.deepEqual(stream.segments, []);
});

test('无外边线表格的分隔符补全后只撤销被重解释的正文', () => {
  const {stream, settled, update} = fixture();
  update(body('a|b\n---', '摘要'));
  const [reasoning, header] = stream.segments;
  update(body('a|b\n---|---'));
  assert.deepEqual(settled, [{segment: header, record: undefined}]);
  assert.deepEqual(stream.segments, [reasoning]);
});

test('超长草稿增长只排版新增部分，撤销时立即清空临时段', t => {
  for (const [draft, render] of [[body, 'renderAssistantMessageLines'], [summary, 'renderReasoningSummaryLines']]) {
    const {stream, settled, update} = fixture();
    const prefix = 'line\n'.repeat(4100);
    update(draft(prefix + 'tail'));
    const [segment] = stream.segments;
    assert.equal(segment.renderedLines.length, 4100);
    const spy = t.mock.method(messages, render);
    assert.equal(update(draft(prefix + 'tail\nnext')).historyText, prefix + 'tail');
    assert.equal(stream.segments[0], segment);
    assert.equal(segment.renderedLines.length, 4101);
    assert.ok(spy.mock.calls.every(call => call.arguments[0].length < 20));
    update(null);
    assert.deepEqual(stream.segments, []);
    assert.deepEqual(settled, [{segment, record: undefined}]);
  }
});
