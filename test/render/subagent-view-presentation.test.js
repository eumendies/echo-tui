const assert = require('node:assert/strict');
const {test} = require('node:test');

const {createTuiTheme} = require('../../src/config/theme-config');
const {DEFAULT_RENDER_PREFERENCES} = require('../../src/config/app-settings-config');
const {createComposer} = require('../../src/input/composer');
const {renderFooterLayout} = require('../../src/render/footer');
const {displayWidth, safeRenderWidth, stripAnsi} = require('../../src/render/layout');
const {renderSubagentViewPresentation} = require('../../src/render/subagent-renderer');
const {renderFullscreenFrameLayout, renderPendingConversationLines} = require('../../src/render-fullscreen/frame-layout');
const {createSubagentView} = require('../fixtures/subagent-view');

function stateFor(view, width, theme) {
  return {
    composer: createComposer('must not appear'), commandSurface: null,
    subagentView: view, pending: {kind: 'subagent', runId: view.selectedRun.runId, agentName: 'worker', task: 'task', phase: 'streaming', elapsedMs: 200, draft: '唯一草稿'},
    working: null, statusLine: {projectName: 'repo', model: {kind: 'default', label: 'main'}, mode: 'idle'},
    renderPreferences: DEFAULT_RENDER_PREFERENCES, theme, width, rows: 24
  };
}

for (const mode of ['inline', 'fullscreen']) {
  test(`${mode} 按窗口快照、主题和宽度渲染索引并保持只读`, () => {
    const view = createSubagentView({model: 'child', effort: 'high'});
    for (const width of [40, 80, 120]) {
      for (const color of [[1, 2, 3], [41, 42, 43]]) {
        const theme = createTuiTheme({blocks: {colors: {subagentRail: color}}});
        const state = stateFor(view, width, theme);
        const footer = mode === 'inline' ? renderFooterLayout(state) : renderFullscreenFrameLayout(state).footer;
        const text = footer.lines.join('\n');
        assert.match(stripAnsi(text), /subagent 会话/u);
        assert.match(text, new RegExp(`\\x1b\\[38;2;${color.join(';')}m`, 'u'));
        assert.equal(footer.showCursor, false);
        assert.doesNotMatch(stripAnsi(text), /must not appear/u);
        assert.ok(footer.lines.every((line) => displayWidth(line) <= safeRenderWidth(width)));
        const combined = mode === 'inline' ? text : `${text}\n${renderPendingConversationLines(state, 20).join('\n')}`;
        assert.equal((combined.match(/唯一草稿/gu) ?? []).length, 1);
      }
    }
  });
}

test('窗口索引与状态行净化输入，但快照保留原始任务与终态', () => {
  const view = createSubagentView({count: 3, activeCount: 0, selectedIndex: 1});
  const attack = '\x1b]9;attack\x07';
  view.runs[0].start.event.task = `第一行\n第二行${attack}`;
  view.runs[1].terminal.event = {kind: 'failed', durationMs: 2000};
  view.runs[2].terminal.event = {kind: 'cancelled', durationMs: 3000};
  const theme = createTuiTheme({});
  const projected = renderSubagentViewPresentation(view, {projectName: 'repo', model: {kind: 'default', label: 'main'}, mode: 'idle'}, 120, theme);
  const text = projected.indexLines.join('\n');
  assert.match(stripAnsi(text), /第一行 第二行/u);
  assert.match(stripAnsi(text), /失败 · 2\.0s/u);
  assert.match(stripAnsi(text), /已取消 · 3\.0s/u);
  assert.doesNotMatch(text, /\x1b\]9;attack/u);
  assert.doesNotMatch(text, /\x07/u);
  assert.equal(view.runs[0].start.event.task, `第一行\n第二行${attack}`);
  assert.equal(view.runs[1].terminal.event.kind, 'failed');
});
