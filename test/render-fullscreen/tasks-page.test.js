'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {stripVTControlCharacters: strip} = require('node:util');

const {createTuiTheme} = require('../../src/config/theme-config');
const {displayWidth, safeRenderWidth} = require('../../src/render/layout');
const {calculatePageColumns} = require('../../src/render/footer/page-columns');
const {surfaceHint} = require('../../src/render/footer/surface-hints');
const {surfaceScrollMetrics} = require('../../src/render/footer/surface-metrics');
const {tasksPageBodyHeight, renderTasksPage} = require('../../src/render-fullscreen/pages/tasks-page');
const {isPageSurface, pageSurfaceBodyHeight, renderPageSurface} = require('../../src/render-fullscreen/pages');

const theme = createTuiTheme({});

const LOG_LINES = Array.from({length: 12}, (_value, index) => `10:42:${String(index).padStart(2, '0')}  hmr update /src/tasks/file-${index + 1}.ts`);
const LONG_COMMAND = 'npm run build -- --mode production --workspace apps/web --report=artifacts/reports/frontend-production-build.json && node scripts/check-build.js --strict';

/** 一条受管任务：状态按索引循环，覆盖字段用于构造终态与历史条目。 */
function createTask(index, overrides = {}) {
  const taskId = `bash-${index + 1}`;
  const state = ['running', 'exited', 'stopped', 'failed'][index % 4];

  return {
    reference: {
      taskId,
      sessionId: 'session-fixture',
      ownerInstanceId: 'instance-fixture',
      outputPath: `/demo/echo-tui/background-tasks/${taskId}/output.log`,
      statusPath: `/demo/echo-tui/background-tasks/${taskId}/status.json`
    },
    managed: true,
    state,
    command: ['npm run dev', 'npm run build -- --mode production --workspace api', 'npm run test:watch', 'node scripts/watch-assets.js --theme=default'][index % 4],
    startedAt: null,
    finishedAt: null,
    exitCode: state === 'exited' ? 0 : null,
    reason: state === 'stopped' ? 'user_stop' : null,
    elapsedMs: (index + 1) * 18_000,
    outputTruncated: false,
    ...overrides
  };
}

function createTasks(count = 8) {
  return Array.from({length: count}, (_value, index) => createTask(index));
}

function createListSurface(overrides = {}) {
  const tasks = createTasks();

  return {
    kind: 'tasks',
    title: `/tasks 后台任务 (${tasks.length})`,
    mode: 'list',
    tasks,
    selectedId: 'bash-1',
    logLines: LOG_LINES,
    ...overrides
  };
}

function createDetailSurface(overrides = {}) {
  return createListSurface({mode: 'detail', ...overrides});
}

function render(surface, {width = 100, rows = 20} = {}) {
  return renderTasksPage(surface, {width, rows, theme, view: {focusedPane: 'list', scroll: {}}});
}

function plain(layout) {
  return layout.lines.map((line) => strip(line).replace(/\s+$/u, ''));
}

test('tasks 走整屏页面分派，主体高度与页面预算同源且不接入滚动', () => {
  const list = createListSurface();
  const detail = createDetailSurface();
  const confirmStop = createDetailSurface({mode: 'confirmStop'});

  assert.equal(isPageSurface('tasks'), true);
  assert.equal(pageSurfaceBodyHeight(list, 20), tasksPageBodyHeight(list, 20));
  assert.equal(pageSurfaceBodyHeight(detail, 20), tasksPageBodyHeight(detail, 20));
  assert.notEqual(renderPageSurface(list, {width: 100, rows: 20, theme, view: {focusedPane: 'list', scroll: {}}}), null);

  // 列表层多出栏头与栏头下的空行，详情与停止确认把这些行还给主体。
  assert.equal(tasksPageBodyHeight(list, 20), 11);
  assert.equal(tasksPageBodyHeight(detail, 20), 13);
  assert.equal(tasksPageBodyHeight(confirmStop, 20), 13);

  // 空列表没有栏头，因此与详情层同高。
  assert.equal(tasksPageBodyHeight(createListSurface({tasks: []}), 20), 13);

  // 本轮不引入滚动：页面呈现下滚动上界恒为 0。
  const metrics = surfaceScrollMetrics(detail, {width: 100, bodyHeight: 13, presentation: 'page'}, {theme});
  assert.equal(metrics.maxScroll, 0);

  const layout = render(list, {rows: 20});
  assert.equal(layout.lines.length, 20);
  assert.equal(layout.showCursor, false);
});

test('页面外壳给出标题、快照副标题与两处计数', () => {
  const rows = plain(render(createListSurface(), {width: 100, rows: 20}));
  const indent = ' '.repeat(calculatePageColumns(100).margin);

  // 标题不读 surface.title：它已含 `(8)`，页面再给一次会让同一个数字出现两次。
  assert.equal(rows[0], `${indent}后台任务${' '.repeat(calculatePageColumns(100).contentWidth - 8 - 8)}8 个任务`);
  assert.match(rows[2], /快照 · r 手动刷新 +运行中 2$/u);
  assert.doesNotMatch(rows[0], /\(8\)|后台任务 \(/u);

  const empty = plain(render(createListSurface({tasks: [], selectedId: ''}), {width: 100, rows: 20}));
  assert.match(empty[0], /0 个任务$/u);
  assert.deepEqual(empty[2], `${indent}快照 · r 手动刷新`);
  // 空态没有栏头，主体首行直接是中文空态。
  assert.deepEqual(empty[4], `${indent}  当前会话没有后台任务。`);
  assert.doesNotMatch(empty.join('\n'), /个任务.*个任务/u);
});

test('宽屏列表分栏给出任务行与焦点摘要', () => {
  const rows = plain(render(createListSurface(), {width: 120, rows: 24}));
  const {leftWidth} = {leftWidth: calculatePageColumns(120).contentWidth};

  assert.ok(leftWidth > 0);
  assert.match(rows[4], /▌ 任务 +1 \/ 8 │ +摘要$/u);
  // 左栏：状态徽标、折叠后的命令与贴右的耗时。
  assert.match(rows[6], /▌ 运行中 +npm run dev +18s │/u);
  assert.match(rows[7], /已完成 +npm run build -- --mode … 36s │/u);
  // 右栏：焦点任务（bash-1）的命令、状态耗时与日志预览。
  assert.match(rows[6], /│ +npm run dev$/u);
  assert.match(rows[7], /│ +运行中 · 18s$/u);
  assert.match(rows[9], /│ +日志尾部$/u);
  assert.match(rows[10], /│ +10:42:09 hmr update \/src\/tasks\/file-10\.ts$/u);
  assert.match(rows[12], /│ +10:42:11 hmr update \/src\/tasks\/file-12\.ts$/u);
});

test('焦点按任务身份解析，右栏随选中项切换且分隔列不动', () => {
  const first = plain(render(createListSurface({selectedId: 'bash-1'}), {width: 120, rows: 24}));
  const third = plain(render(createListSurface({selectedId: 'bash-3'}), {width: 120, rows: 24}));
  const dividerColumn = (line) => displayWidth(line.slice(0, line.indexOf('│')));

  // bash-3 是第三条：左栏竖条与右栏摘要必须同时跟着换，栏头位置同步。
  assert.match(first[6], /^ +▌ 运行中/u);
  assert.match(first[6], /│ +npm run dev$/u);
  assert.match(first[7], /│ +运行中 · 18s$/u);
  assert.match(third[6], /^ +运行中 +npm run dev/u);
  assert.match(third[6], /│ +npm run test:watch$/u);
  assert.match(third[7], /│ +已停止 · 54s · 原因 用户停止$/u);
  assert.match(third[8], /^ +▌ 已停止 +npm run test:watch/u);
  assert.match(third[4], /3 \/ 8/u);
  assert.equal(dividerColumn(third[6]), dividerColumn(third[8]));
  assert.equal(dividerColumn(first[6]), dividerColumn(third[6]));
});

test('窄屏让列表铺满宽度，不渲染摘要列', () => {
  const width = 60;
  const rows = plain(render(createListSurface({spec: undefined}), {width, rows: 20}));
  const {contentWidth} = calculatePageColumns(width);

  assert.doesNotMatch(rows.join('\n'), /│/u);
  assert.match(rows[4], /▌ 任务 +1 \/ 8$/u);
  assert.match(rows[6], /▌ 运行中 +npm run dev +18s$/u);
  // 单栏时命令摘要吃掉徽标与耗时之外的全部列。
  assert.ok(displayWidth(rows[6]) <= safeRenderWidth(width));
  assert.ok(displayWidth(rows[6]) > contentWidth, '行宽应含页边距，命令摘要吃满正文宽度');
  assert.match(rows[7], /已完成 +npm run build -- --mode production --w… 36s$/u);
});

test('列表窗口溢出时栏头给出可见区间', () => {
  const surface = createListSurface({tasks: createTasks(12), selectedId: 'bash-12'});
  const rows = plain(render(surface, {width: 100, rows: 20}));

  // 一屏 11 行：焦点在最后一条，窗口滚到末尾，被挡住的第一条必须能被感知。
  assert.equal(tasksPageBodyHeight(surface, 20), 11);
  assert.match(rows[4], /2–12 \/ 12/u);
  assert.match(rows[6], /已完成 +npm run build/u);
  assert.match(rows[16], /▌ 失败 +node scripts\/w… 3m 36s │$/u);

  // 未溢出时给焦点行位置，而不是区间。
  const fitted = plain(render(createListSurface({tasks: createTasks(3), selectedId: 'bash-2'}), {width: 100, rows: 20}));
  assert.match(fitted[4], /2 \/ 3/u);
});

test('详情层给出摘要、命令与吃满余量的日志窗口', () => {
  const surface = createDetailSurface({selectedId: 'bash-1'});
  const layout = render(surface, {width: 100, rows: 24});
  const rows = plain(layout);
  const indent = ' '.repeat(calculatePageColumns(100).margin);

  assert.equal(rows[4], `${indent}运行中 · 18s`);
  assert.equal(rows[5], `${indent}命令`);
  assert.equal(rows[6], `${indent}  npm run dev`);
  assert.equal(rows[7], `${indent}日志`);
  assert.equal(rows[8], `${indent}  /demo/echo-tui/background-tasks/bash-1/output.log`);
  assert.deepEqual(rows[9], '');
  assert.match(rows[10], /日志尾部 +末 10 \/ 12 行$/u);

  // 日志窗口一直铺到主体末行：12 行日志里显示最后 10 行，最后一行必然是 file-12。
  const bodyBottom = layout.lines.length - 3 - 1;
  assert.match(rows[bodyBottom], /10:42:11 hmr update \/src\/tasks\/file-12\.ts$/u);
  assert.match(rows[layout.lines.length - 3], /^ +─+$/u);
});

test('日志窗口不足时保留尾部并标注可见区间', () => {
  const rows = plain(render(createDetailSurface(), {width: 100, rows: 18}));

  // 18 行终端只剩 4 行日志窗口：保留尾部而不是头部，区间落在标题行右侧。
  assert.match(rows[10], /日志尾部 +末 4 \/ 12 行$/u);
  assert.match(rows[11], /10:42:08 hmr update \/src\/tasks\/file-9\.ts$/u);
  assert.match(rows[14], /10:42:11 hmr update \/src\/tasks\/file-12\.ts$/u);
  assert.doesNotMatch(rows.join('\n'), /file-1\.ts|file-2\.ts/u);
});

test('长命令让出日志，极矮终端先放弃日志路径', () => {
  const surface = createDetailSurface({tasks: [createTask(0, {command: LONG_COMMAND})]});
  const wide = plain(render(surface, {width: 100, rows: 24}));

  // 命令按词折行，不会把 `--report=…json` 拦腰折断。
  assert.match(wide[6], /--workspace apps\/web$/u);
  assert.match(wide[7], /^ +--report=artifacts\/reports\/frontend-production-build\.json/u);
  assert.match(wide[12], /日志尾部 +末 8 \/ 12 行$/u);

  // 30 行的命令只留上限行数，其余换成剩余行数说明。
  const long = createDetailSurface({
    tasks: [createTask(0, {command: Array.from({length: 30}, (_value, index) => `echo line ${index + 1}`).join('\n')})]
  });
  const capped = plain(render(long, {width: 100, rows: 24}));
  assert.equal(capped[10], `${' '.repeat(calculatePageColumns(100).margin)}  echo line 5`);
  assert.match(capped[11], /… 还有 25 行$/u);

  // 14 行终端放不下「标题 + 一行正文」之外的路径行：先放弃路径，日志仍可读。
  const cramped = plain(render(surface, {width: 100, rows: 14}));
  assert.match(cramped[9], /日志尾部 +末 1 \/ 12 行$/u);
  assert.match(cramped[10], /10:42:11 hmr update \/src\/tasks\/file-12\.ts$/u);
  assert.doesNotMatch(cramped.join('\n'), /\/demo\/echo-tui\/background-tasks/u);
});

test('停止确认层复用详情主体并追加警示行', () => {
  const detail = plain(render(createDetailSurface(), {width: 100, rows: 22}));
  const confirmStop = plain(render(createDetailSurface({mode: 'confirmStop'}), {width: 100, rows: 22}));

  assert.match(confirmStop[18], /^ +停止任务？ npm run dev$/u);
  assert.match(confirmStop[21], /^ +Enter 确认停止 · Esc 取消$/u);
  // 警示行占掉两行，日志窗口因此比详情层少两行。
  assert.match(detail[10], /日志尾部 +末 8 \/ 12 行$/u);
  assert.match(confirmStop[10], /日志尾部 +末 6 \/ 12 行$/u);
  // 不画按钮条：确认与取消仍是 Enter / Esc，没有需要左右选择的焦点。
  assert.doesNotMatch(confirmStop.join('\n'), /取消 +确认停止|▌ 取消/u);
});

test('状态行只承载操作失败说明，日志不可读留在日志区', () => {
  const failure = plain(render(createDetailSurface({error: '任务未能停止或已经结束。'}), {width: 100, rows: 18}));
  const unreadable = plain(render(createDetailSurface({logUnavailable: '日志文件不可读取。'}), {width: 100, rows: 18}));

  assert.match(failure[16], /任务未能停止或已经结束。$/u);
  assert.match(unreadable[10], /日志尾部$/u);
  assert.match(unreadable[11], /日志文件不可读取。$/u);
  assert.doesNotMatch(unreadable[16], /日志文件不可读取/u);
});

test('不可读取的历史条目不得伪装成运行中', () => {
  const surface = createListSurface({
    tasks: [createTask(0, {managed: false, state: 'failed', unreadable: '任务文件缺失或已损坏。'})],
    selectedId: 'bash-1'
  });
  const rows = plain(render(surface, {width: 100, rows: 18}));

  assert.match(rows[6], /▌ 不可读取 +npm run dev/u);
  assert.doesNotMatch(rows.join('\n'), /▌ 运行中/u);
  assert.match(rows[7], /不可读取 · 18s/u);
});

test('键位提示按宽度降级，inline 卡片仍拿到完整文案', () => {
  const list = createListSurface();
  const detail = createDetailSurface();
  const confirmStop = createDetailSurface({mode: 'confirmStop'});

  assert.match(surfaceHint(list), /r 刷新/u);
  assert.match(surfaceHint(detail), /s 停止\(仅运行中\)/u);
  assert.match(surfaceHint(confirmStop), /Enter 确认停止/u);

  assert.equal(surfaceHint(list, {width: 100}), surfaceHint(list));
  assert.match(surfaceHint(list, {width: 12}), /^Esc 关闭$/u);
  assert.match(surfaceHint(detail, {width: 10}), /^Esc 返回$/u);
  assert.match(surfaceHint(confirmStop, {width: 10}), /^Esc 取消$/u);

  const narrow = plain(render(list, {width: 44, rows: 18}));
  assert.match(narrow[17], /↑↓ 选择 · Enter 查看 · r 刷新 · Esc 关闭/u);
});

test('极小终端只保留一行尺寸提示，帧长仍等于终端行数', () => {
  const tooNarrow = render(createListSurface(), {width: 28, rows: 24});
  const tooShort = render(createListSurface(), {width: 100, rows: 10});

  assert.equal(strip(tooNarrow.lines[0]), 'Resize terminal · Esc');
  assert.equal(strip(tooShort.lines[0]), 'Resize terminal · Esc');
  assert.equal(tooNarrow.lines.length, 24);
  assert.equal(tooShort.lines.length, 10);
  assert.ok(tooNarrow.lines.slice(1).every((line) => strip(line) === ''));
});

test('所有尺寸下帧长等于终端行数且不越安全渲染宽度', () => {
  const surfaces = {
    list: createListSurface(),
    empty: createListSurface({tasks: [], selectedId: ''}),
    detail: createDetailSurface(),
    confirmStop: createDetailSurface({mode: 'confirmStop'}),
    longCommand: createDetailSurface({
      tasks: [createTask(0, {command: Array.from({length: 30}, (_value, index) => `echo line ${index + 1}`).join('\n')})]
    })
  };

  for (const [name, surface] of Object.entries(surfaces)) {
    for (const width of [30, 44, 60, 93, 100, 120, 200]) {
      for (const rows of [14, 18, 24, 40]) {
        const layout = renderTasksPage(surface, {width, rows, theme, view: {focusedPane: 'list', scroll: {}}});
        const limit = safeRenderWidth(width);

        assert.equal(layout.lines.length, rows, `${name} ${width}x${rows} 帧长`);
        assert.equal(layout.showCursor, false, `${name} ${width}x${rows} 不显示光标`);
        assert.ok(layout.cursorRow >= 0 && layout.cursorRow < rows, `${name} ${width}x${rows} 光标行在界内`);
        layout.lines.forEach((line, index) => {
          assert.ok(displayWidth(line) <= limit, `${name} ${width}x${rows} 第 ${index} 行宽 ${displayWidth(line)} > ${limit}`);
        });
      }
    }
  }
});
