const test = require('node:test');
const assert = require('node:assert/strict');

const { createTabPreviewSource } = require('../../../src/app/fullscreen/tabs/tab-preview');
const { createTuiTheme } = require('../../../src/config/theme-config');
const { stripAnsi } = require('../../../src/render/layout');

/** 预览来源只读注入的现值；测试用它拨动 hover、活动标签、列宽与主题。 */
function createFixture() {
  const themeA = createTuiTheme({});
  const themeB = createTuiTheme({});
  const state = {
    calls: [],
    columns: 80,
    rows: 24,
    hoveredRegionId: null,
    activeTabId: 'tab-1',
    theme: themeA,
    nextTheme: themeB,
    records: {
      'tab-2': [{ role: 'user', text: 'alpha-answer' }]
    }
  };
  const source = createTabPreviewSource({
    getActiveTabId: () => state.activeTabId,
    getColumns: () => state.columns,
    getHoveredRegionId: () => state.hoveredRegionId,
    getRecords: (id) => {
      state.calls.push({ id, columns: state.columns });
      return state.records[id] ?? null;
    },
    getRows: () => state.rows,
    getShowReasoningSummary: () => false,
    getTheme: () => state.theme,
  });

  return { state, source };
}

test('标签预览来源：只对非活动标签的激活区域生效', () => {
  const { state, source } = createFixture();

  assert.equal(source(), undefined);

  state.hoveredRegionId = 'tab-bar:tab:close:tab-2';
  assert.equal(source(), undefined);

  state.hoveredRegionId = 'tab-bar:tab:new:';
  assert.equal(source(), undefined);

  state.hoveredRegionId = 'tab-bar:tab:activate:tab-1';
  assert.equal(source(), undefined, '活动标签不预览自己');

  state.hoveredRegionId = 'tab-bar:tab:activate:tab-missing';
  // 标签已关闭时没有驻留记录：给出一份空行快照，帧层据此不画卡片。
  assert.deepEqual(source(), { id: 'tab-missing', lines: [] });

  state.hoveredRegionId = 'tab-bar:tab:activate:tab-2';
  const preview = source();
  assert.equal(preview.id, 'tab-2');
  // 正文按卡片内宽排版：80 列终端 → 卡片 74 列、内宽 70。
  assert.match(stripAnsi(preview.lines.join('\n')), /alpha-answer/u);
  assert.deepEqual(state.calls, [{ id: 'tab-missing', columns: 80 }, { id: 'tab-2', columns: 80 }]);
});

test('标签预览来源：同一段悬停只排版一次，指针移开再回来才取新快照', () => {
  const { state, source } = createFixture();
  state.hoveredRegionId = 'tab-bar:tab:activate:tab-2';
  const first = source();

  // 悬停期间再次绘制：不重新读取记录，也就不会重新排版（后台新内容被冻结在快照之外）。
  assert.equal(source().lines, first.lines);
  assert.deepEqual(state.calls, [{ id: 'tab-2', columns: 80 }]);

  state.hoveredRegionId = null;
  assert.equal(source(), undefined);

  state.hoveredRegionId = 'tab-bar:tab:activate:tab-2';
  assert.notEqual(source().lines, first.lines);
  assert.equal(state.calls.length, 2);
});

test('标签预览来源：列宽、主题与活动标签变化都会让快照失效', () => {
  const { state, source } = createFixture();
  state.hoveredRegionId = 'tab-bar:tab:activate:tab-2';
  source();
  assert.equal(state.calls.length, 1);

  state.columns = 100;
  source();
  assert.equal(state.calls.length, 2);

  state.theme = state.nextTheme;
  // 排版与缓存键共用同一个主题：换主题必然重排，不会留着旧配色的快照。
  source();
  assert.equal(state.calls.length, 3);

  // 目标标签变成活动标签后不再有预览，切走后重新取快照。
  state.activeTabId = 'tab-2';
  assert.equal(source(), undefined);
  state.activeTabId = 'tab-1';
  source();
  assert.equal(state.calls.length, 4);
});
