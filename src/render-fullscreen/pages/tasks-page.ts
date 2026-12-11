/**
 * `/tasks` 的整屏页面呈现（fullscreen 后端）。
 *
 * 外壳：标题（右端任务总数）、规则、副标题（快照语义 + 右端运行中数量）、空行、栏头、
 * 主体、规则、状态行与键位提示。列表层在宽终端分左右两栏——左栏是任务列表，右栏是焦点
 * 任务的命令、状态与日志预览；窄终端让列表铺满宽度。详情层单栏，先给摘要与命令，剩余
 * 全部高度交给日志窗口；停止确认层复用详情主体并在末尾追加警示行。
 *
 * 领域状态全部来自 `TasksCommandSurface`：本层只决定窗口、列宽与本地化文案，因此整屏页面
 * 与 inline 卡片共享同一份快照语义、按键与停止流程。
 */
import * as ansi from '../../terminal/ansi';
import {sanitizeTerminalText} from '../../terminal/control-chars';
import {resolveFooterTheme, tokenText, type FooterTheme} from '../../render/colors';
import {
  clampCellText,
  clampStyledParts,
  composeColumns,
  remainingRowsMarker,
  renderFocusableCell
} from '../../render/footer/cells';
import {calculatePageColumns, isPageTooSmall, resolvePageMasterColumns} from '../../render/footer/page-columns';
import {surfaceHint} from '../../render/footer/surface-hints';
import {formatElapsed, taskIdOf} from '../../render/footer/tasks-surface';
import {clampPlainText, clampPlainTextKeepEnd, padVisibleText} from '../../render/footer/text';
import {calculateSelectedWindowStart} from '../../render/footer/window';
import {collapseToSingleLine, displayWidth, safeRenderWidth, wrapWordsToWidth} from '../../render/layout';
import {resolveSelectionIndex} from '../../types/command';
import {
  clipPreviewRows,
  createPageLayout,
  PAGE_PREVIEW_INDENT,
  pageAlignRow,
  pageHeading,
  pageJoinColumns,
  renderPageTitle,
  ROW_RULE_TOP,
  ROW_TITLE,
  rowHints,
  rowRuleBottom
} from './page';

import type {BackgroundTaskStopReason, BackgroundTaskView} from '../../types/background-task';
import type {TasksCommandSurface} from '../../types/command';
import type {FooterLayout} from '../../types/render';
import type {PagePreviewRow, PageSurfaceRenderOptions} from './page';

const ROW_SUBTITLE = 2; // 标题规则下的副标题行：左侧快照语义，右侧运行中数量。
const ROW_HEADS = 4; // 列表层的双栏栏头。
const PAGE_CHROME_ROWS = 7; // 标题、规则、副标题、空行、规则、状态行与提示行。
const LIST_CHROME_ROWS = 9; // 列表层多出栏头与栏头下的空行。
// 状态徽标列宽：最长的是「不可读取」（4 汉字 = 8 列），其余补空格，命令列因此不会随状态跳动。
const STATE_LABEL_WIDTH = 8;
const STATE_TO_COMMAND_GAP = 2; // 徽标与命令摘要之间的固定间隔。
const COMMAND_TO_ELAPSED_GAP = 1; // 命令摘要与耗时之间的最小间隔：耗时始终贴右。
const PREVIEW_COMMAND_ROWS = 3; // 右栏命令折行的可见上限。
const PREVIEW_LOG_ROWS = 3; // 右栏日志预览的可见行数。
const DETAIL_COMMAND_MAX_ROWS = 6; // 详情层命令正文的可见上限。
const LOG_MIN_ROWS = 2; // 日志区最小成块高度：标题行加至少一行正文。
const CONFIRM_RESERVED_ROWS = 2; // 停止确认层的空行与警示行：日志窗口必须先让出这两行。
const PAGE_TITLE = '后台任务';
const SNAPSHOT_NOTE = '快照 · r 手动刷新';
const EMPTY_NOTE = '当前会话没有后台任务。';
const MISSING_NOTE = '任务已不在当前快照中，按 r 刷新。';
const UNKNOWN_COMMAND = '(未知命令)';
const LOG_TITLE = '日志尾部';
const LOG_EMPTY_NOTE = '(日志为空)';
const CONFIRM_NOTE = '停止任务？';

type TasksPageColumns = {
  leftWidth: number; // 左栏列宽（任务列表）。
  rightWidth: number; // 右栏列宽（焦点摘要）；分栏分隔列已扣除。
};

type TasksListLayout = {
  capacity: number; // 列表一屏可见行数。
  start: number; // 列表窗口起点。
};

type TasksBodyOptions = {
  budget: number; // 主体可用行数。
  columns?: TasksPageColumns; // 列表层的分栏几何；缺省表示单栏。
  theme: FooterTheme;
  width: number; // 去掉页边距后的正文宽度。
};

type LogWindowLayout = {
  logBudget: number; // 日志正文可见行数；0 表示只放得下标题。
  showPath: boolean; // 是否还有余量画「日志」标签与路径。
  showSeparator: boolean; // 日志区前是否留一行空行。
  showTitle: boolean; // 是否还有一行放日志标题；false 表示正文区已耗尽。
};

/** 页面主体高度：终端行数减去页面固定外壳行数；列表层多让出栏头与空行两行。 */
export function tasksPageBodyHeight(surface: TasksCommandSurface, rows: number): number {
  const chromeRows = hasHeads(surface) ? LIST_CHROME_ROWS : PAGE_CHROME_ROWS;
  return Math.max(1, Math.floor(rows) - chromeRows);
}

/** 渲染后台任务页面。 */
export function renderTasksPage(surface: TasksCommandSurface, options: PageSurfaceRenderOptions): FooterLayout {
  const theme = resolveFooterTheme(options.theme);
  const rows = Math.max(1, options.rows);
  const lines = Array.from({length: rows}, () => '');

  if (isPageTooSmall(options.width, rows)) {
    lines[0] = clampPlainText('Resize terminal · Esc', Math.max(1, safeRenderWidth(options.width)));
    return createPageLayout(lines);
  }

  const {margin, contentWidth} = calculatePageColumns(options.width);
  const indent = ' '.repeat(margin);
  const capacity = tasksPageBodyHeight(surface, rows);
  const statusRow = rowRuleBottom(rows);
  const ruleRow = statusRow - 1;
  const bodyBottom = ruleRow - 1;
  const bodyTop = bodyBottom - capacity + 1;
  const columns = resolveListColumns(surface, contentWidth);
  // 栏头要报可见区间，正文要按同一个起点切片，因此窗口只推导一次。
  const layout = hasHeads(surface) ? resolveListLayout(surface, capacity) : undefined;

  lines[ROW_TITLE] = indent + renderPageTitle(theme, contentWidth, PAGE_TITLE, `${surface.tasks.length} 个任务`);
  lines[ROW_RULE_TOP] = indent + tokenText(theme, 'frame', '─'.repeat(contentWidth));
  lines[ROW_SUBTITLE] = indent + renderSubtitle(surface, contentWidth, theme);

  if (hasHeads(surface)) {
    lines[ROW_HEADS] = indent + renderHeads(surface, layout, columns, theme, contentWidth);
  }

  lines[ruleRow] = indent + tokenText(theme, 'frame', '─'.repeat(contentWidth));

  const body = projectBody(surface, {budget: capacity, ...(columns ? {columns} : {}), theme, width: contentWidth});
  const status = surface.error
    ? tokenText(theme, 'danger', clampCellText(surface.error, contentWidth))
    : '';

  if (status !== '') {
    lines[statusRow] = indent + status;
  }

  lines[rowHints(rows)] = indent + ansi.dim(clampCellText(surfaceHint(surface, {width: contentWidth}), contentWidth));

  body.forEach((cell, index) => {
    const row = bodyTop + index;

    if (row <= bodyBottom && cell !== '') {
      lines[row] = indent + cell;
    }
  });

  return createPageLayout(lines);
}

/** 只有非空列表层才有栏头：空态与详情层不占栏头那两行。 */
function hasHeads(surface: TasksCommandSurface): boolean {
  return surface.mode === 'list' && surface.tasks.length > 0;
}

/** 副标题：左侧说明快照语义，右侧在存在运行中任务时给出数量。 */
function renderSubtitle(surface: TasksCommandSurface, width: number, theme: FooterTheme): string {
  const left = tokenText(theme, 'muted', SNAPSHOT_NOTE);
  const running = countRunning(surface.tasks);

  if (running === 0) {
    return left;
  }

  return pageAlignRow(left, tokenText(theme, 'accent', `运行中 ${running}`), width);
}

/** 运行中计数与 handler 的标题口径一致：受管且仍在 running / stopping。 */
function countRunning(tasks: BackgroundTaskView[]): number {
  return tasks.filter((task) => task.managed && (task.state === 'running' || task.state === 'stopping')).length;
}

/** 分栏几何复用共享主从推导：任务行没有 `/hooks` 那种长名称的宽度下限。 */
function resolveListColumns(surface: TasksCommandSurface, contentWidth: number): TasksPageColumns | undefined {
  return hasHeads(surface) ? resolvePageMasterColumns(contentWidth) : undefined;
}

/** 列表窗口：起点让焦点行尽量居于窗口内，栏头与正文共用这一份。 */
function resolveListLayout(surface: TasksCommandSurface, bodyHeight: number): TasksListLayout {
  const capacity = Math.max(1, bodyHeight);
  const selected = resolveSelectionIndex(surface.tasks, taskIdOf, surface.selectedId);

  return {capacity, start: calculateSelectedWindowStart(surface.tasks.length, selected, capacity)};
}

/** 栏头：左栏标签与可见区间，分栏时右栏补摘要栏头。 */
function renderHeads(
  surface: TasksCommandSurface,
  layout: TasksListLayout | undefined,
  columns: TasksPageColumns | undefined,
  theme: FooterTheme,
  contentWidth: number
): string {
  const count = surface.tasks.length;
  const selected = resolveSelectionIndex(surface.tasks, taskIdOf, surface.selectedId);
  const position = positionLabel(layout, selected, count);
  const meta = position === '' ? '' : tokenText(theme, 'muted', position);

  if (!columns) {
    return pageAlignRow(pageHeading(theme, '任务', true, contentWidth), meta, contentWidth);
  }

  const left = pageAlignRow(pageHeading(theme, '任务', true, columns.leftWidth), meta, columns.leftWidth);
  return pageJoinColumns(left, pageHeading(theme, '摘要', false, columns.rightWidth), columns.leftWidth, columns.rightWidth, theme);
}

/**
 * 栏头位置：窗口溢出时给可见区间，否则给焦点行位置。
 *
 * `selectedIndex` 由 `resolveSelectionIndex()` 给出，已落在 `[0, count)` 内，这里不再钳制。
 */
function positionLabel(layout: TasksListLayout | undefined, selectedIndex: number, count: number): string {
  if (!layout || count === 0) {
    return '';
  }

  if (count > layout.capacity) {
    return `${layout.start + 1}–${Math.min(layout.start + layout.capacity, count)} / ${count}`;
  }

  return `${selectedIndex + 1} / ${count}`;
}

/** 正文投影：列表层是「列表 + 摘要」，详情与停止确认共用同一份单栏流。 */
function projectBody(surface: TasksCommandSurface, options: TasksBodyOptions): string[] {
  return surface.mode === 'list' ? projectListBody(surface, options) : projectDetailBody(surface, options);
}

/** 列表层：焦点窗口 + 可选的右侧摘要，窄终端让列表铺满宽度。 */
function projectListBody(surface: TasksCommandSurface, options: TasksBodyOptions): string[] {
  const {budget, columns, theme, width} = options;

  if (surface.tasks.length === 0) {
    return [ansi.dim(clampCellText(`${PAGE_PREVIEW_INDENT}${EMPTY_NOTE}`, width))];
  }

  const selectedIndex = resolveSelectionIndex(surface.tasks, taskIdOf, surface.selectedId);
  const layout = resolveListLayout(surface, budget);
  const leftWidth = columns ? columns.leftWidth : width;
  const rows: string[] = [];

  for (let offset = 0; offset < layout.capacity; offset += 1) {
    const index = layout.start + offset;

    if (index >= surface.tasks.length) {
      break;
    }

    rows.push(renderTaskCell(surface.tasks[index], index === selectedIndex, leftWidth, theme));
  }

  if (!columns) {
    return rows;
  }

  // 右栏按主体高度铺满：任务只有一条时摘要也不该被裁短。
  const side = projectPreviewCells(surface, columns.rightWidth, layout.capacity, theme);
  const divider = ` ${tokenText(theme, 'frame', '│')} `;
  const rowCount = Math.min(budget, Math.max(rows.length, side.length));

  return Array.from({length: rowCount}, (_unused, index) => composeColumns(
    rows[index] ?? '',
    side[index] ?? '',
    columns.leftWidth,
    columns.rightWidth,
    divider
  ));
}

/**
 * 任务行：状态徽标、折叠成单行的命令摘要与快照耗时。
 *
 * 徽标补到固定列宽，焦点竖条只占行首一列，因此聚焦不会推动正文列。
 */
function renderTaskCell(task: BackgroundTaskView, active: boolean, width: number, theme: FooterTheme): string {
  const rowWidth = Math.max(1, width - (active ? 1 : 0));
  const prefix = active ? ' ' : '  ';
  const pill = tokenText(theme, taskStateToken(task), padVisibleText(taskStateLabel(task), STATE_LABEL_WIDTH));
  const elapsed = formatElapsed(task.elapsedMs);
  const elapsedText = tokenText(theme, 'muted', elapsed);
  const summary = collapseToSingleLine(sanitizeTerminalText(task.command)) || UNKNOWN_COMMAND;
  const commandWidth = Math.max(1, rowWidth - displayWidth(prefix) - STATE_LABEL_WIDTH - STATE_TO_COMMAND_GAP - COMMAND_TO_ELAPSED_GAP - displayWidth(elapsed));
  const head = `${prefix}${pill}${' '.repeat(STATE_TO_COMMAND_GAP)}${ansi.dim(clampCellText(summary, commandWidth))}`;

  return renderFocusableCell(`${padVisibleText(head, rowWidth - displayWidth(elapsed))}${elapsedText}`, active, width, theme);
}

/** 右栏摘要：命令折行、状态与耗时、日志预览；命令上限 3 行，否则日志预览会被挤掉。 */
function projectPreviewCells(surface: TasksCommandSurface, width: number, budget: number, theme: FooterTheme): string[] {
  const selectedIndex = resolveSelectionIndex(surface.tasks, taskIdOf, surface.selectedId);
  const task = surface.tasks[selectedIndex];

  if (!task) {
    return [];
  }

  const rows: PagePreviewRow[] = [];
  const commandRows = projectCommandRows(task.command, width);

  commandRows.slice(0, PREVIEW_COMMAND_ROWS).forEach((text) => rows.push({text, token: 'white', bold: false}));

  if (commandRows.length > PREVIEW_COMMAND_ROWS) {
    rows.push({text: remainingRowsMarker(commandRows.length - PREVIEW_COMMAND_ROWS), token: 'muted', bold: false});
  }

  rows.push({text: taskSummary(task), token: 'muted', bold: false});
  rows.push({text: '', token: 'muted', bold: false});
  rows.push({text: LOG_TITLE, token: 'muted', bold: true});

  const logLines = surface.logLines ?? [];

  if (surface.logUnavailable) {
    rows.push({text: surface.logUnavailable, token: 'warning', bold: false});
  } else if (logLines.length === 0) {
    rows.push({text: LOG_EMPTY_NOTE, token: 'muted', bold: false});
  } else {
    logLines.slice(-PREVIEW_LOG_ROWS).forEach((line) => rows.push({
      text: collapseToSingleLine(sanitizeTerminalText(line)),
      token: 'muted',
      bold: false
    }));
  }

  return clipPreviewRows(rows, width, budget, theme);
}

/**
 * 详情层：摘要 → 命令 → 日志路径 → 日志窗口。
 *
 * 日志窗口吃掉扣除固定行后的全部余量。窗口不足时保留尾部并在标题行标注区间：本轮没有
 * 滚动键，被裁掉的头部比尾部更不重要，而 inline 卡片的「日志尾部」语义也不该在页面上
 * 变成「日志开头」。
 */
function projectDetailBody(surface: TasksCommandSurface, options: TasksBodyOptions): string[] {
  const {budget, theme, width} = options;
  const selectedIndex = resolveSelectionIndex(surface.tasks, taskIdOf, surface.selectedId);
  const task = surface.tasks[selectedIndex];

  if (!task) {
    return [ansi.dim(clampCellText(`${PAGE_PREVIEW_INDENT}${MISSING_NOTE}`, width))];
  }

  // 停止确认的警示行不可被日志挤掉：先从预算里扣掉，再分配正文。
  const reserve = surface.mode === 'confirmStop' ? CONFIRM_RESERVED_ROWS : 0;
  const available = Math.max(1, budget - reserve);
  const commandRows = projectCommandRows(task.command, width);
  const commandLimit = Math.min(DETAIL_COMMAND_MAX_ROWS, Math.max(1, Math.floor(available / 3)));
  const visibleCommand = commandRows.slice(0, commandLimit);
  const commandBodyWidth = Math.max(1, width - displayWidth(PAGE_PREVIEW_INDENT));
  const cells: string[] = [
    renderSummaryRow(task, theme, width),
    renderFieldLabel('命令', theme),
    ...visibleCommand.map((row) => tokenText(theme, 'muted', `${PAGE_PREVIEW_INDENT}${clampCellText(row, commandBodyWidth)}`))
  ];

  if (commandRows.length > visibleCommand.length) {
    cells.push(ansi.dim(`${PAGE_PREVIEW_INDENT}${remainingRowsMarker(commandRows.length - visibleCommand.length)}`));
  }

  // 路径与空行都是辅助行：分配器先判断「标题 + 一行正文」还放不放得下，再决定给不给它们。
  const {logBudget, showPath, showSeparator, showTitle} = allocLogWindow(available, cells.length);

  if (showPath) {
    cells.push(renderFieldLabel('日志', theme));
    cells.push(renderLogPathRow(task.reference.outputPath, width));
  }

  if (!showTitle) {
    return cells.slice(0, available);
  }

  const logLines = surface.logLines ?? [];

  if (showSeparator) {
    cells.push('');
  }

  cells.push(renderLogTitle(surface, logLines.length, logBudget, theme, width));

  if (logBudget > 0) {
    const bodyWidth = Math.max(1, width - displayWidth(PAGE_PREVIEW_INDENT));

    if (surface.logUnavailable) {
      cells.push(tokenText(theme, 'warning', `${PAGE_PREVIEW_INDENT}${clampCellText(surface.logUnavailable, bodyWidth)}`));
    } else if (logLines.length === 0) {
      cells.push(ansi.dim(`${PAGE_PREVIEW_INDENT}${LOG_EMPTY_NOTE}`));
    } else {
      logLines.slice(-logBudget).forEach((line) => cells.push(
        ansi.dim(`${PAGE_PREVIEW_INDENT}${clampCellText(collapseToSingleLine(sanitizeTerminalText(line)), bodyWidth)}`)
      ));
    }
  }

  if (surface.mode === 'confirmStop') {
    cells.push('');
    cells.push(renderConfirmRow(task, theme, width));
  }

  return cells;
}

/**
 * 命令按原始行折行：命令是详情里最关键的信息，不能压成一行丢掉后半段。
 *
 * 优先在空白处断行，长路径这类没有空白的词才退回逐字符折行。
 * 右栏摘要与详情正文共用这一份：两者的正文宽度都扣同一份预览缩进。
 */
function projectCommandRows(command: string, width: number): string[] {
  const bodyWidth = Math.max(1, width - displayWidth(PAGE_PREVIEW_INDENT));
  return wrapWordsToWidth(sanitizeTerminalText(command) || UNKNOWN_COMMAND, bodyWidth);
}

/**
 * 日志区行数分配：正文块之后的余量按「标题 + 一行正文」为单位切分。
 *
 * 判据都从同一个单位推出——路径要额外两行、空行要额外一行、其余全是正文长度，
 * 调用方因此不必分别记住 `+2` / `+1` / `-1` 三种写法。
 */
function allocLogWindow(available: number, usedRows: number): LogWindowLayout {
  const remaining = available - usedRows;
  const showPath = remaining >= LOG_MIN_ROWS + 2;
  const logSpace = remaining - (showPath ? 2 : 0);
  const showSeparator = logSpace >= LOG_MIN_ROWS + 1;

  return {
    logBudget: Math.max(0, logSpace - 1 - Number(showSeparator)),
    showPath,
    showSeparator,
    showTitle: logSpace > 0
  };
}

/** 日志路径保留尾部：项目前缀对识别文件没有帮助，文件名与任务目录才是关键。 */
function renderLogPathRow(path: string, width: number): string {
  const bodyWidth = Math.max(1, width - displayWidth(PAGE_PREVIEW_INDENT));
  return ansi.dim(`${PAGE_PREVIEW_INDENT}${clampPlainTextKeepEnd(path, bodyWidth)}`);
}

/** 日志标题行：左侧标签，右侧给出可见区间或「放不下」的说明。 */
function renderLogTitle(surface: TasksCommandSurface, lineCount: number, logBudget: number, theme: FooterTheme, width: number): string {
  const note = logNote(surface, lineCount, logBudget);
  const label = tokenText(theme, logBudget > 0 ? 'accent' : 'muted', ansi.bold(LOG_TITLE));

  return note === '' ? label : pageAlignRow(label, tokenText(theme, 'muted', note), width);
}

/**
 * 日志标题右侧的说明：窗口不足时报可见区间，日志本身被截断时报尾部行数。
 *
 * 两种说明不会同时出现：区间已经表达了「现在看到的是最后几行」。
 */
function logNote(surface: TasksCommandSurface, lineCount: number, logBudget: number): string {
  // 日志读不出来时窗口里只有一行原因说明，区间与「仅尾部」都对不上实际内容。
  if (surface.logUnavailable || lineCount === 0) {
    return '';
  }

  if (logBudget === 0) {
    return `共 ${lineCount} 行（当前高度放不下）`;
  }

  if (lineCount > logBudget) {
    return `末 ${logBudget} / ${lineCount} 行`;
  }

  return surface.logTruncated ? `仅尾部 ${lineCount} 行` : '';
}

/** 停止确认行：一句话警示加折叠命令；不画按钮，确认与取消仍交给 Enter / Esc。 */
function renderConfirmRow(task: BackgroundTaskView, theme: FooterTheme, width: number): string {
  const summary = collapseToSingleLine(sanitizeTerminalText(task.command)) || UNKNOWN_COMMAND;
  const label = tokenText(theme, 'warning', ansi.bold(CONFIRM_NOTE));
  const available = Math.max(1, width - displayWidth(CONFIRM_NOTE) - 1);

  return `${label} ${ansi.dim(clampCellText(summary, available))}`;
}

/** 详情摘要行：状态、快照耗时，终态再补退出码或停止原因。 */
function renderSummaryRow(task: BackgroundTaskView, theme: FooterTheme, width: number): string {
  const parts = [
    tokenText(theme, taskStateToken(task), ansi.bold(taskStateLabel(task))),
    tokenText(theme, 'muted', formatElapsed(task.elapsedMs))
  ];
  const outcome = taskOutcome(task);

  if (outcome !== '') {
    parts.push(tokenText(theme, 'muted', outcome));
  }

  return clampStyledParts(parts, ' · ', width);
}

function renderFieldLabel(label: string, theme: FooterTheme): string {
  return tokenText(theme, 'white', ansi.bold(label));
}

/**
 * 状态徽标：本地化，且不可读取的历史条目不得伪装成运行中。
 *
 * 不复用卡片的 `formatTaskState()`：卡片刻意保留 `[running]` / `[exited 0]` 这类原始状态名
 * 以便与 `status.json` 对齐，页面要的是给人读的中文。
 */
function taskStateLabel(task: BackgroundTaskView): string {
  if (task.unreadable) {
    return '不可读取';
  }

  switch (task.state) {
    case 'running':
      return task.managed ? '运行中' : '未托管';
    case 'stopping':
      return '停止中';
    case 'exited':
      return task.exitCode === 0 ? '已完成' : '已退出';
    case 'stopped':
      return '已停止';
    default:
      return '失败';
  }
}

/** 徽标语气：与列表、详情、通知三处的等级口径一致。 */
function taskStateToken(task: BackgroundTaskView): 'danger' | 'muted' | 'success' | 'warning' {
  if (task.unreadable) {
    return 'warning';
  }

  switch (task.state) {
    case 'running':
      return task.managed ? 'success' : 'muted';
    case 'stopping':
      return 'warning';
    case 'exited':
      return task.exitCode === 0 ? 'success' : 'danger';
    case 'stopped':
      return 'warning';
    default:
      return 'danger';
  }
}

/** 一行摘要：右栏与详情摘要行共用，避免同一条任务在两处给出不同说法。 */
function taskSummary(task: BackgroundTaskView): string {
  const outcome = taskOutcome(task);
  const base = `${taskStateLabel(task)} · ${formatElapsed(task.elapsedMs)}`;

  return outcome === '' ? base : `${base} · ${outcome}`;
}

/** 终态补充说明：退出码、停止原因，或历史条目的只读标记。 */
function taskOutcome(task: BackgroundTaskView): string {
  if (task.state === 'exited') {
    return task.exitCode === null ? '退出码未知' : `退出码 ${task.exitCode}`;
  }

  if (task.state === 'stopped' || task.state === 'failed') {
    return task.reason ? `原因 ${stopReasonLabel(task.reason)}` : '';
  }

  return !task.managed && task.state === 'running' ? '只读历史' : '';
}

/** 停止原因的中文说法；未知取值原样展示，不吞掉信息。 */
function stopReasonLabel(reason: BackgroundTaskStopReason): string {
  switch (reason) {
    case 'user_stop':
      return '用户停止';
    case 'timeout':
      return '超时';
    case 'output_limit':
      return '日志达上限';
    case 'session_cleanup':
      return '会话已离开';
    case 'app_exit':
      return '应用退出';
    case 'cleanup_timeout':
      return '清理超时';
    default:
      return '运行期故障';
  }
}

