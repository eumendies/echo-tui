'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {stripVTControlCharacters: strip} = require('node:util');

const {createTuiTheme} = require('../../src/config/theme-config');
const {displayWidth, safeRenderWidth} = require('../../src/render/layout');
const {calculatePageColumns} = require('../../src/render/footer/page-columns');
const {skillsPageBodyHeight, renderSkillsPage} = require('../../src/render-fullscreen/pages/skills-page');
const {isPageSurface, pageSurfaceBodyHeight, renderPageSurface} = require('../../src/render-fullscreen/pages');

const theme = createTuiTheme({});

/** 三条 skill：内置常驻、项目版同时覆盖模型与 effort、用户版停用且未覆盖。 */
function createSurface(overrides = {}) {
  return {
    kind: 'skills',
    title: 'SKILLS',
    activeField: 'model',
    selectedIndex: 1,
    emptyLines: [
      '当前没有发现可用 skill。',
      '项目级目录：.echo/skills/<name>/SKILL.md',
      '用户级目录：~/.echo/skills/<name>/SKILL.md'
    ],
    skills: [
      {
        name: 'agent-memory',
        description: '按目录保存和查找 Agent 的长期笔记。',
        sourceKind: 'builtin',
        sourcePath: '/app/skills/agent-memory/SKILL.md',
        enabled: true,
        modelLabel: '当前模型'
      },
      {
        name: 'code-review',
        description: '按当前仓库的审查清单梳理改动，优先记录回归风险、需要补测的边界和仍待确认的假设。',
        sourceKind: 'project',
        sourcePath: '/repo/.echo/skills/code-review/SKILL.md',
        enabled: true,
        modelProfileId: 'balanced',
        modelLabel: 'balanced',
        reasoningEffortOverride: 'high'
      },
      {
        name: 'release-notes',
        description: '从已给出的变更摘要整理面向使用者的发布说明。',
        sourceKind: 'user',
        sourcePath: '/home/me/.echo/skills/release-notes/SKILL.md',
        enabled: false,
        modelLabel: '当前模型'
      }
    ],
    ...overrides
  };
}

function render(surface, width = 100, rows = 20) {
  return renderSkillsPage(surface, {width, rows, theme, view: {focusedPane: 'list', scroll: 0}});
}

function plain(layout) {
  return layout.lines.map((line) => strip(line));
}

function ruleRow(rows) {
  return rows - 2;
}

test('skills 走整屏页面分派，主体高度与页面预算同源', () => {
  const surface = createSurface();

  assert.equal(isPageSurface('skills'), true);
  assert.equal(pageSurfaceBodyHeight(surface, 20), skillsPageBodyHeight(20));
  assert.notEqual(renderPageSurface(surface, {width: 100, rows: 20, theme, view: {focusedPane: 'list', scroll: {}}}), null);

  const layout = render(surface, 100, 20);
  assert.equal(layout.lines.length, 20);
  assert.equal(layout.showCursor, false);
});

test('宽屏外壳给出标题计数、策略说明、五列表头与键位提示', () => {
  const layout = render(createSurface(), 100, 20);
  const rows = plain(layout);

  assert.match(rows[0], /^ {3}SKILLS +2\/3 启用$/);
  assert.equal(rows[1].trimEnd(), `${' '.repeat(3)}${'─'.repeat(calculatePageColumns(100).contentWidth)}`);
  assert.match(rows[2], /策略仅用于显式 \/<skill-name> 调用/);
  assert.equal(rows[3], '');
  assert.match(rows[4], /状态 +Skill +来源 +模型 +effort +│ +Skill 预览/);
  assert.match(rows[19], /当前字段 模型 · Tab 切换 · ←\/→ 调整 \(仅限slash调用\) · Space 启停 · Enter 保存 · Esc 取消/);
  assert.equal(rows[ruleRow(20)].trimEnd(), `${' '.repeat(3)}${'─'.repeat(calculatePageColumns(100).contentWidth)}`);
});

test('表格逐列对齐来源与显式策略，焦点竖条不推动正文', () => {
  const rows = plain(render(createSurface(), 100, 20));
  const head = rows[4];
  const selected = rows[6];
  const builtin = rows[5];

  assert.ok(selected.startsWith('   ▌'), '焦点行带竖条');
  assert.match(selected, /● 启用 {2}code-review +项目 +‹balanced› +high/u);
  assert.equal(selected.indexOf('code-review'), head.indexOf('Skill'), '名称列与栏头同一列');
  assert.equal(selected.indexOf('项目'), head.indexOf('来源'), '来源列与栏头同一列');
  // 焦点竖条只占行首留白的一列：非焦点行与焦点行的正文必须落在同一列。
  assert.equal(builtin.indexOf('●'), head.indexOf('状态'), '非焦点行的启停列与栏头同一列');
  assert.equal(builtin.indexOf('agent-memory'), head.indexOf('Skill'), '非焦点行的名称列与栏头同一列');
  assert.equal(builtin.indexOf('内置'), head.indexOf('来源'), '非焦点行的来源列与栏头同一列');
  assert.equal(selected.indexOf('●'), builtin.indexOf('●'));

  assert.match(builtin, /^ {5}● 启用 {2}agent-memory +内置 +当前模型 +模型默认/u);
  assert.match(rows[7], /^ {5}○ 停用 {2}release-notes +用户 +当前模型 +模型默认/u);
});

test('活动字段在栏头加粗，左右键调整的取值带尖括号', () => {
  const modelRows = render(createSurface(), 100, 20);
  assert.ok(modelRows.lines[4].includes('\x1b[1m'), '活动字段栏头加粗');
  assert.match(modelRows.lines[4], /\x1b\[1m模型\x1b\[22m/u);
  assert.match(plain(modelRows)[6], /‹balanced› +high/u);

  const effortLayout = render(createSurface({activeField: 'effort'}), 100, 20);
  assert.match(effortLayout.lines[4], /\x1b\[1meffort\x1b\[22m/u);
  assert.doesNotMatch(effortLayout.lines[4], /\x1b\[1m模型\x1b\[22m/u);
  assert.match(plain(effortLayout)[6], /balanced +‹high›/u);
});

test('宽屏右栏展示名称、来源状态、折行描述与两条显式策略', () => {
  const rows = plain(render(createSurface(), 100, 20));
  const side = rows.slice(5, 14).map((line) => line.split('│')[1] ?? '');

  assert.match(side[0], /^ {3}code-review\s*$/u);
  assert.match(side[1], /^ {3}项目 · 启用\s*$/u);
  assert.ok(side.some((line) => line.includes('按当前仓库的审查清单梳理改动')), '描述按右栏宽度折行');
  assert.ok(side.some((line) => line.includes('界和仍待确认的假设。')), '描述续行完整可见');
  assert.ok(side.some((line) => line.includes('模型：balanced（固定）')));
  assert.ok(side.some((line) => line.includes('effort：high（固定）')));
});

test('未覆盖的取值写成动态默认，不给假的有效值', () => {
  const rows = plain(render(createSurface({selectedIndex: 0}), 100, 20));
  const side = rows.slice(5, 13).join('\n');

  assert.match(side, /模型：当前模型/u);
  assert.match(side, /effort：模型默认/u);
  assert.doesNotMatch(side, /固定/u);
});

test('窄屏退回单栏表格：只留圆点与活动字段，预览压到列表下方', () => {
  const rows = plain(render(createSurface(), 70, 18));

  assert.doesNotMatch(rows.join('\n'), /│/, '窄屏不分栏');
  assert.match(rows[4], /Skill +模型 ↔/u);
  assert.match(rows[6], /^ +▌ ● +code-review +‹balanced›/u);
  assert.equal(rows[5].indexOf('●'), rows[6].indexOf('●'), '窄屏两态的启停列一致');
  const preview = rows.slice(8).join('\n');
  assert.match(preview, /code-review · 项目 · 启用/u);
  assert.match(preview, /按当前仓库的审查清单梳理改动/u);
  assert.doesNotMatch(preview, /模型：balanced（固定）/u, '堆叠预览不重复表格里的策略列');
});

test('列表溢出时给出可见区间，窗口跟随选中项', () => {
  const skills = Array.from({length: 12}, (_value, index) => ({
    name: `skill-${index + 1}`,
    description: `第 ${index + 1} 个 skill 的说明文本。`,
    sourceKind: 'project',
    sourcePath: `/skills/skill-${index + 1}/SKILL.md`,
    enabled: index % 2 === 0,
    modelLabel: '当前模型'
  }));
  const first = plain(render(createSurface({skills, selectedIndex: 0}), 60, 18));

  assert.match(first[2], /1–5 \/ 12$/u);

  const last = plain(render(createSurface({skills, selectedIndex: 11}), 60, 18));
  assert.match(last[2], /8–12 \/ 12$/u);
  assert.ok(last.some((line) => line.includes('skill-12')));
  assert.ok(!last.some((line) => line.includes('skill-1 ')), '窗口外的条目不再显示');

  const fits = plain(render(createSurface(), 100, 20));
  assert.doesNotMatch(fits[2], /启用$/u, '没有溢出时不显示区间');
});

test('空态直接给说明与两个目录模板，不显示表头与计数', () => {
  const rows = plain(render(createSurface({skills: []}), 80, 16));

  assert.doesNotMatch(rows[0], /启用/u);
  assert.match(rows[2], /当前没有发现可用 skill。/u);
  assert.match(rows[3], /项目级目录：\.echo\/skills\/<name>\/SKILL\.md/u);
  assert.match(rows[4], /用户级目录：~\/\.echo\/skills\/<name>\/SKILL\.md/u);
  assert.doesNotMatch(rows.join('\n'), /Skill 预览|状态 +Skill/u);
});

test('极小终端退化为单行尺寸提示，仍占满整帧', () => {
  const layout = render(createSurface(), 29, 13);
  const rows = plain(layout);

  assert.equal(rows[0], 'Resize terminal · Esc');
  assert.equal(layout.lines.length, 13);
  assert.ok(rows.slice(1).every((line) => line === ''));
});

test('键位提示按宽度降级，最窄一档仍保留保存与退出', () => {
  assert.match(plain(render(createSurface(), 100, 20)).at(-1), /仅限slash调用/u);
  assert.match(plain(render(createSurface(), 44, 16)).at(-1), /Space 启停 · Enter 保存 · Esc 取消/u);
  assert.match(plain(render(createSurface(), 34, 15)).at(-1), /Enter 保存 · Esc 取消/u);
});

test('各尺寸下每行都不越过安全渲染宽度，行数恒等于终端行数', () => {
  const skills = Array.from({length: 9}, (_value, index) => ({
    name: `a-very-long-skill-name-${index + 1}`,
    description: '长描述用来验证折行、裁剪与右栏预算。'.repeat(2),
    sourceKind: index % 3 === 0 ? 'builtin' : 'user',
    sourcePath: `/skills/skill-${index + 1}/SKILL.md`,
    enabled: index % 2 === 0,
    modelLabel: index % 4 === 0 ? 'deep-reasoning' : '当前模型',
    modelProfileId: index % 4 === 0 ? 'deep-reasoning' : undefined
  }));
  const surface = createSurface({skills, selectedIndex: 4});

  for (const width of [30, 31, 44, 60, 70, 80, 90, 91, 100, 120, 140]) {
    for (const rows of [14, 17, 22, 30]) {
      for (const activeField of ['model', 'effort']) {
        const layout = renderSkillsPage({...surface, activeField}, {width, rows, theme, view: {focusedPane: 'list', scroll: 0}});

        assert.equal(layout.lines.length, rows, `${width}x${rows}`);
        layout.lines.forEach((line) => {
          assert.ok(displayWidth(line) <= safeRenderWidth(width), `${width}x${rows} 超宽：${strip(line)}`);
        });
      }
    }
  }
});

test('渲染只读取 surface，不改写快照', () => {
  const surface = createSurface();
  const snapshot = structuredClone(surface);

  render(surface, 100, 20);
  assert.deepEqual(surface, snapshot);
});
