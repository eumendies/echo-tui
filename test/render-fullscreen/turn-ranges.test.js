const test = require('node:test');
const assert = require('node:assert/strict');
const {TurnRanges} = require('../../src/render-fullscreen/transcript/turn-ranges');
const {canFold, projectTurns} = require('../../src/render-fullscreen/transcript/turn-folding');
const {renderBudgetedTranscriptLines} = require('../../src/render/transcript-renderer');
const {DEFAULT_RENDER_PREFERENCES} = require('../../src/config/app-settings-config');
const {createTuiTheme} = require('../../src/config/theme-config');
const {stripAnsi} = require('../../src/render/layout');

const user = {role: 'user', text: '检查项目'};
const answer = {role: 'assistant', text: '检查通过'};
const summary = {role: 'reasoning_summary', text: '分析'};
const pair = toolCallId => [
  {role: 'tool_call', text: '', argumentsText: '{}', toolCallId, toolName: 'example'},
  {role: 'tool_result', toolCallId, toolName: 'example', text: `结果${toolCallId}`, details: {kind: 'generic'}, ok: true}
];

// 用每块一行的简化几何检验边界；实际行数和预算另外走共享渲染器验证。
function rangesFor(...records) {
  const turns = new TurnRanges();
  records.forEach((record, index) => turns.append(record, index, index + 1));
  turns.finish();
  return turns.ranges.map(({start, end, calls}) => [start, end, calls.length]);
}

test('摘要不能越过已显示的回答；工具前的中间说明可折叠，保留所有结尾正文', () => {
  assert.deepEqual(rangesFor(user, answer), []);
  assert.deepEqual(rangesFor(user, summary, answer, answer), [[1, 2, 0]]);
  assert.deepEqual(rangesFor(user, answer, summary, answer), [[2, 3, 0]]);
  // 缺少后续工具时，较晚的独立摘要与前面的回答都保留在原位，不拆出第二个入口。
  assert.deepEqual(rangesFor(user, summary, answer, summary), [[1, 2, 0]]);
  assert.deepEqual(rangesFor(user, answer, summary, ...pair('a'), answer), [[1, 5, 1]]);
  assert.deepEqual(rangesFor(user, ...pair('a'), answer, summary, ...pair('b'), answer), [[1, 7, 2]]);
  assert.deepEqual(rangesFor(user, summary, answer, summary, ...pair('a'), summary, answer, summary), [[1, 7, 1]]);
  assert.deepEqual(rangesFor(user, answer, ...pair('a'), ...pair('b'), answer, answer), [[1, 6, 2]]);
  assert.deepEqual(rangesFor(user, summary, {...user}, summary, answer), [[1, 2, 0], [3, 4, 0]]);
});

test('子运行内部调用不计数，缺少结束事件、失败或取消都不阻止收起', () => {
  const agent = kind => ({role: 'subagent', runId: 'sub', parentToolCallId: 'a', event: {kind}});
  const records = [user, agent('start'), agent('tool_call'), agent('tool_result')];
  assert.deepEqual(rangesFor(...records, ...pair('a'), answer), [[1, 6, 1]]);
  for (const status of ['completed', 'failed', 'cancelled']) {
    assert.deepEqual(rangesFor(...records, agent(status), ...pair('a'), answer), [[1, 7, 1]]);
  }
});

test('不要求工具配对、成功或有最终正文；不跨独立 shell、错误和压缩提示', () => {
  const [call, result] = pair('a');
  assert.deepEqual(rangesFor(user, summary), [[1, 2, 0]]);
  assert.deepEqual(rangesFor(summary, answer), [[0, 1, 0]]);
  assert.deepEqual(rangesFor(user, call, answer), [[1, 2, 1]]);
  assert.deepEqual(rangesFor(user, result, answer), [[1, 2, 0]]);
  assert.deepEqual(rangesFor(user, call, {...result, toolCallId: 'b'}, answer), [[1, 3, 1]]);
  for (const role of ['shell', 'error', 'compaction_notice']) {
    assert.deepEqual(rangesFor(user, call, {...result, ok: false}, {role}, ...pair('b'), answer), [[1, 3, 1], [4, 6, 1]]);
  }
});

test('软预算仅访问选中的正文；可展开多少次就统计多少次，不按被省略的记录计数', () => {
  const omitted = {role: 'reasoning_summary', get text() { throw Error('不能读取预算外的摘要'); }};
  const records = [user, omitted, ...pair('a'), ...pair('b'), answer];
  for (const limit of [1, 3, 4]) {
    const preferences = {...DEFAULT_RENDER_PREFERENCES, historyRenderLineLimit: limit};
    const turns = new TurnRanges();
    const lines = [];
    const result = renderBudgetedTranscriptLines(records, 80, undefined, preferences, undefined, (record, block) => {
      turns.append(record, lines.length, lines.length + block.length);
      lines.push(...block);
    });
    turns.finish();
    assert.deepEqual(lines, result.lines);
    assert.equal(result.omittedVisibleHistory, true);
    assert.equal(turns.ranges.length, limit === 1 ? 0 : 1);
    if (limit > 1) {
      assert.deepEqual(turns.ranges[0].calls, [0]);
      assert.match(lines[turns.ranges[0].end], /检查通过/);
    }
  }
});

test('硬裁剪同步移除不可展开的工具计数和最后的孤立控件', () => {
  const turns = new TurnRanges();
  turns.append(user, 0, 5);
  turns.append(pair('a')[0], 5, 8);
  turns.append(pair('b')[0], 8, 13);
  turns.shift(-8);
  assert.deepEqual(turns.open.calls, [0]);
  turns.finish();
  turns.shift(-5);
  assert.deepEqual(turns.ranges, []);
});

test('即时引导只分段，不提前折叠任何一段；整轮收尾只发布一次', () => {
  const turns = new TurnRanges();
  turns.append(user, 0, 5);
  turns.append(summary, 5, 7);
  turns.append({...user}, 7, 12);
  turns.append(pair('a')[0], 12, 15);
  assert.deepEqual(turns.ranges, []);
  assert.equal(turns.finish(), true);
  assert.deepEqual(turns.ranges.map(({start, end}) => [start, end]), [[5, 7], [12, 15]]);
  assert.equal(turns.finish(), false);
});

test('两种状态复用原行；窄屏先省统计，再退回原文', () => {
  const state = {theme: createTuiTheme({}), width: 80, mainTranscript: {}, mouseInteractionEnabled: true};
  const raw = ['问题', '◇ 摘要', '', '◆ 工具', '  ⎿  内容', '', '◆ 回答'];
  const ranges = [{identity: {expanded: false}, start: 1, end: 6, calls: [2]}];
  const collapsed = projectTurns(raw, ranges, state, 1);
  assert.deepEqual(collapsed.lines.map(stripAnsi), ['问题', '▸ 运行过程 · 1 次工具调用', '', '◆ 回答']);
  assert.equal(collapsed.controlsByRow.has(2), false);
  ranges[0].identity.expanded = true;
  const full = projectTurns(raw, ranges, state, 2);
  assert.deepEqual(full.lines.map(stripAnsi), ['问题', '▾ 运行过程 · 1 次工具调用', '', ...raw.slice(1, 6), '▴ 收起运行过程', '', '◆ 回答']);
  assert.deepEqual([...full.controlsByRow.keys()], [1, 8]);
  assert.equal(stripAnsi(projectTurns(raw, ranges, {...state, width: 18}, 3).lines[1]), '▾ 运行过程');
  assert.equal(canFold({...state, width: 9}), false);
  assert.equal(canFold({...state, mouseInteractionEnabled: false}), false);
  assert.equal(canFold({...state, mainTranscript: undefined}), false);
});
