/**
 * `/skills` 的整屏页面呈现（fullscreen 后端）。
 *
 * 外壳：标题（右对齐启用计数）、规则、副标题（策略说明 + 列表可见区间）、空行、表头、
 * 主体、下规则与末行键位提示。宽终端分左右两栏——左栏是五列表格，右栏是焦点 skill 的
 * 预览与显式策略；窄终端退回单栏表格，并把预览压到列表下方。
 *
 * 领域状态全部来自 `SkillsCommandSurface`：本层只决定窗口、列宽与本地化文案，
 * 因此整屏页面与 inline 卡片的启停草稿、模型策略与按键语义完全一致。
 */
import * as ansi from '../../terminal/ansi';
import { resolveFooterTheme, tokenText, type FooterTheme } from '../../render/colors';
import { formatSource } from '../../render/footer/agents-surface/status';
import { budgetRows, clampCellText, composeColumns, remainingRowsMarker, renderFocusableCell } from '../../render/footer/cells';
import { calculatePageColumns, isPageTooSmall } from '../../render/footer/page-columns';
import { SKILL_EFFORT_DEFAULT_LABEL, renderSkillPolicyValue, skillStateLabel } from '../../render/footer/skills-surface';
import { surfaceHint } from '../../render/footer/surface-hints';
import { clampPlainText, padVisibleText } from '../../render/footer/text';
import { calculateSelectedWindowStart, clampIndex } from '../../render/footer/window';
import { displayWidth, safeRenderWidth, wrapWordsToWidth } from '../../render/layout';
import { createPageLayout, pageAlignRow, pageHeading, pageJoinColumns, renderPageTitle, ROW_RULE_TOP, ROW_TITLE, rowHints, rowRuleBottom } from './page';

import type { CommandSkillSurfaceInfo, SkillsCommandActiveField, SkillsCommandSurface } from '../../types/command';
import type { FooterLayout } from '../../types/render';
import type { PageSurfaceRenderOptions } from './page';

const ROW_SUBTITLE = 2; // 标题规则下的副标题行：左侧策略说明，右侧列表可见区间。
const ROW_HEADS = 4; // 表格栏头；与主体之间保留一行空白。
const PAGE_CHROME_ROWS = 7; // 标题、规则、副标题、空行、栏头、下规则与提示行。
const SPLIT_PAGE_DIVIDER_WIDTH = 3; // 两栏之间的 ` │ ` 固定占 3 列。
const SPLIT_MIN_CONTENT_WIDTH = 91; // 五列表格（≥59 列）与预览（≥20 列）并排所需的最小正文宽度。
const SPLIT_LIST_MIN_WIDTH = 59; // 左栏下限：五列表格最紧凑的可用宽度。
const SPLIT_LIST_MAX_WIDTH = 84; // 左栏上限：宽终端里表格不该被拉得过长。
const SPLIT_LIST_RATIO = 0.63; // 左栏占正文宽度的比例。
const STATE_WIDTH = 6; // `● 启用` 的可见宽度。
const COMPACT_STATE_WIDTH = 2; // 窄屏只留圆点，来源与另一策略列让位给名称。
const SOURCE_WIDTH = 4; // `内置` / `项目` / `用户` 的统一列宽。
const MODEL_WIDTH = 12; // 固定表格列宽：`‹当前模型›` 需要 10 列，留 2 列余量给 profile id。
const EFFORT_WIDTH = 11; // `‹模型默认›` 需要 10 列，`renderSkillPolicyValue` 再让出一列安全宽度。
const PREVIEW_INDENT = '  '; // 预览列内容与栏头同一起点。
const COLUMN_GAP = 2; // 表格列间距；栏头与数据行共用。
const CELL_PREFIX = '  '; // 行首留白（两列）：栏头与所有数据行共用，焦点竖条占用其中一列。
const CELL_PREFIX_WIDTH = 2; // `CELL_PREFIX` 的可见列数。
const COMPACT_FIELD_MIN_WIDTH = 10;
const COMPACT_FIELD_MAX_WIDTH = 16;
const COMPACT_FIELD_RATIO = 0.38;
const STACKED_PREVIEW_MIN_ROWS = 3;
const STACKED_PREVIEW_MAX_ROWS = 5;
const STACKED_PREVIEW_SWITCH_ROWS = 11; // 主体高度低于此值时预览只留 3 行，把行数让给列表。
const STACKED_LIST_MIN_ROWS = 3; // 堆叠时列表至少保留的行数，预览不得把列表挤成一行。
const POLICY_NOTE = '策略仅用于显式 /<skill-name> 调用';
const EMPTY_NOTE = '当前没有发现可用 skill。';

type SkillsPageColumns = {
  leftWidth: number; // 左栏列宽（表格）。
  rightWidth: number; // 右栏列宽（预览）；分栏分隔列已扣除。
};

type TableColumns = {
  compact: boolean; // 窄屏表格：只有启停圆点、名称与活动字段三列。
  effort: number; // effort 列宽；窄屏为 0。
  field: number; // 窄屏活动字段列宽；宽屏为 0。
  model: number; // 模型列宽；窄屏为 0。
  name: number; // skill 名称列宽，吃掉其余预算。
  source: number; // 来源列宽；窄屏为 0。
  state: number; // 启停列宽。
};

type HeadCell = {
  focused: boolean; // 活动字段所在列：加粗高亮，其余列弱化。
  label: string; // 列标题；窄屏的启停列没有标题，只占位。
  width: number; // 列宽，与数据行同源。
};

type ListLayout = {
  capacity: number; // 列表一屏可见行数。
  previewRows: number; // 堆叠模式下列表下方的预览行数；分栏模式为 0。
  start: number; // 列表窗口起点。
};

type PreviewRow = {
  bold: boolean; // 是否加粗。
  text: string; // 未着色文本；超出列宽时按可见字符截断。
  token: 'white' | 'muted' | 'accent' | 'accentStrong'; // 主题语气。
};

/** 页面主体高度：终端行数减去页面固定外壳行数。 */
export function skillsPageBodyHeight(rows: number): number {
  return Math.max(1, Math.floor(rows) - PAGE_CHROME_ROWS);
}

/** 渲染 skill 管理页面。 */
export function renderSkillsPage(surface: SkillsCommandSurface, options: PageSurfaceRenderOptions): FooterLayout {
  const theme = resolveFooterTheme(options.theme);
  const rows = Math.max(1, options.rows);
  const lines = Array.from({length: rows}, () => '');

  if (isPageTooSmall(options.width, rows)) {
    lines[0] = clampPlainText('Resize terminal · Esc', Math.max(1, safeRenderWidth(options.width)));
    return createPageLayout(lines);
  }

  const {margin, contentWidth} = calculatePageColumns(options.width);
  const indent = ' '.repeat(margin);
  const capacity = skillsPageBodyHeight(rows);
  const bodyBottom = rowRuleBottom(rows) - 1;
  const skills = surface.skills;
  // 空态没有栏头：说明块直接从副标题行开始，不然主体上方会空出三行。
  const bodyTop = skills.length === 0 ? ROW_SUBTITLE : bodyBottom - capacity + 1;
  const selectedIndex = clampIndex(surface.selectedIndex, skills.length);
  const columns = skills.length === 0 ? undefined : resolveListColumns(contentWidth);
  const layout = resolveListLayout(skills.length, selectedIndex, capacity, columns !== undefined);
  const enabledCount = skills.filter((skill) => skill.enabled).length;
  const titleSuffix = skills.length === 0 ? '' : `${enabledCount}/${skills.length} 启用`;
  // 可见区间只在列表溢出时出现；分母是该窗口的可见行数，不是终端高度。
  const range = skills.length > layout.capacity
    ? `${layout.start + 1}–${Math.min(layout.start + layout.capacity, skills.length)} / ${skills.length}`
    : '';

  lines[ROW_TITLE] = indent + renderPageTitle(theme, contentWidth, surface.title, titleSuffix);
  lines[ROW_RULE_TOP] = indent + tokenText(theme, 'frame', '─'.repeat(contentWidth));
  if (skills.length !== 0) {
    // 空态没有可调策略，说明行整段省略，主体首行直接进入目录模板。
    const note = tokenText(theme, 'muted', clampPlainText(POLICY_NOTE, contentWidth));
    lines[ROW_SUBTITLE] = indent + (range === '' ? note : pageAlignRow(note, tokenText(theme, 'muted', range), contentWidth));

    if (columns) {
      lines[ROW_HEADS] = indent + renderHeads(surface.activeField, columns, theme);
    } else {
      lines[ROW_HEADS] = indent + renderCompactHeads(surface.activeField, contentWidth, theme);
    }
  }

  lines[rowRuleBottom(rows)] = indent + tokenText(theme, 'frame', '─'.repeat(contentWidth));
  // 提示已经按可用列数选过一档，这里只做精确裁剪；再走 `clampPlainText` 会多让一列安全宽度，
  // 把刚好放下的那一档尾巴切掉。
  lines[rowHints(rows)] = indent + ansi.dim(clampCellText(surfaceHint(surface, {width: contentWidth}), contentWidth));

  const body = skills.length === 0
    ? projectEmptyBody(surface.emptyLines, capacity, contentWidth, theme)
    : projectBody(skills, selectedIndex, surface.activeField, layout, columns, contentWidth, theme);

  body.forEach((cell, index) => {
    const row = bodyTop + index;

    if (row <= bodyBottom && cell !== '') {
      lines[row] = indent + cell;
    }
  });

  return createPageLayout(lines);
}

/** 分栏几何：五列表格与名称列表的判据不同，因此不复用主从双栏的固定比例。 */
function resolveListColumns(contentWidth: number): SkillsPageColumns | undefined {
  if (contentWidth < SPLIT_MIN_CONTENT_WIDTH) {
    return undefined;
  }

  const leftWidth = Math.min(
    SPLIT_LIST_MAX_WIDTH,
    Math.max(SPLIT_LIST_MIN_WIDTH, Math.floor(contentWidth * SPLIT_LIST_RATIO))
  );

  // 断点已经保证右栏宽度：91 列时右栏仍有 29 列，不需要再判一次下限。
  return {leftWidth, rightWidth: contentWidth - leftWidth - SPLIT_PAGE_DIVIDER_WIDTH};
}

/**
 * 列表窗口与预览行数：分栏时列表吃满主体高度；堆叠时先让出预览块与一行分隔，
 * 但列表至少保留 {@link STACKED_LIST_MIN_ROWS} 行，避免窄屏只剩一行可选。
 */
function resolveListLayout(count: number, selectedIndex: number, bodyHeight: number, split: boolean): ListLayout {
  const preferred = bodyHeight < STACKED_PREVIEW_SWITCH_ROWS ? STACKED_PREVIEW_MIN_ROWS : STACKED_PREVIEW_MAX_ROWS;
  const previewRows = split ? 0 : Math.min(preferred, Math.max(0, bodyHeight - STACKED_LIST_MIN_ROWS - 1));
  const capacity = Math.max(1, bodyHeight - (split ? 0 : previewRows + 1));

  return {capacity, previewRows, start: calculateSelectedWindowStart(count, selectedIndex, capacity)};
}

/**
 * 表格列预算：`rowWidth` 是给各列单元格的宽度。
 *
 * 行首不占用这部分预算：焦点竖条与行首留白由 {@link projectRow} 的前缀补上，
 * 栏头用等宽的 `'  '`，因此焦点行与非焦点行的第一列落在同一列。
 */
function resolveTableColumns(rowWidth: number, compact: boolean): TableColumns {
  if (compact) {
    const field = Math.min(
      COMPACT_FIELD_MAX_WIDTH,
      Math.max(COMPACT_FIELD_MIN_WIDTH, Math.floor(rowWidth * COMPACT_FIELD_RATIO))
    );
    const fixed = COMPACT_STATE_WIDTH + COLUMN_GAP * 2 + field;

    return {compact, effort: 0, field, model: 0, name: Math.max(1, rowWidth - fixed), source: 0, state: COMPACT_STATE_WIDTH};
  }

  const fixed = STATE_WIDTH + COLUMN_GAP * 4 + SOURCE_WIDTH + MODEL_WIDTH + EFFORT_WIDTH;

  return {
    compact,
    effort: EFFORT_WIDTH,
    field: 0,
    model: MODEL_WIDTH,
    name: Math.max(1, rowWidth - fixed),
    source: SOURCE_WIDTH,
    state: STATE_WIDTH
  };
}

/** 栏头：列标题与数据行逐列对齐，活动字段的列标题加粗高亮。 */
function renderHeads(activeField: SkillsCommandActiveField, columns: SkillsPageColumns, theme: FooterTheme): string {
  const table = resolveTableColumns(columns.leftWidth - CELL_PREFIX_WIDTH, false);
  const head = renderHeadRow([
    {focused: false, label: '状态', width: table.state},
    {focused: false, label: 'Skill', width: table.name},
    {focused: false, label: '来源', width: table.source},
    {focused: activeField === 'model', label: '模型', width: table.model},
    {focused: activeField === 'effort', label: 'effort', width: table.effort}
  ], columns.leftWidth, theme);
  const preview = pageHeading(theme, 'Skill 预览', false, columns.rightWidth);

  return pageJoinColumns(head, preview, columns.leftWidth, columns.rightWidth, theme);
}

/** 窄屏栏头：只保留名称与活动字段两列，第二列的标题随 Tab 变化。 */
function renderCompactHeads(activeField: SkillsCommandActiveField, contentWidth: number, theme: FooterTheme): string {
  const table = resolveTableColumns(contentWidth - CELL_PREFIX_WIDTH, true);

  return renderHeadRow([
    {focused: false, label: '', width: table.state},
    {focused: false, label: 'Skill', width: table.name},
    {focused: true, label: `${activeField === 'model' ? '模型' : 'effort'} ↔`, width: table.field}
  ], contentWidth, theme);
}

/**
 * 栏头行：行首留白 + 逐列标题。
 *
 * 行首留白与列间距必须只有这一处：数据行按同一组宽度拼接，
 * 两边各写一份 `'  ' + join(GAP)` 时最容易出现焦点行错位的回归。
 */
function renderHeadRow(cells: HeadCell[], width: number, theme: FooterTheme): string {
  const parts = cells.map((cell) => headCell(cell.label, cell.width, cell.focused, theme));

  return padVisibleText(`${CELL_PREFIX}${parts.join(' '.repeat(COLUMN_GAP))}`, width);
}

function headCell(label: string, width: number, focused: boolean, theme: FooterTheme): string {
  // 窄屏的启停列只放圆点，没有列标题：留空而不是输出一段空着色序列。
  if (label === '') {
    return ' '.repeat(width);
  }

  const text = clampCellText(label, width);
  return padVisibleText(tokenText(theme, focused ? 'accentStrong' : 'muted', focused ? ansi.bold(text) : text), width);
}

/** 主体投影：分栏是「表格 + 预览」，堆叠是「表格 + 空行 + 预览」。 */
function projectBody(
  skills: CommandSkillSurfaceInfo[],
  selectedIndex: number,
  activeField: SkillsCommandActiveField,
  layout: ListLayout,
  columns: SkillsPageColumns | undefined,
  contentWidth: number,
  theme: FooterTheme
): string[] {
  const width = columns ? columns.leftWidth : contentWidth;
  const table = resolveTableColumns(width - CELL_PREFIX_WIDTH, columns === undefined);
  const rows = skills
    .slice(layout.start, layout.start + layout.capacity)
    .map((skill, offset) => projectRow(skill, table, activeField, layout.start + offset === selectedIndex, width, theme));
  const selected = skills[selectedIndex];

  if (!columns || !selected) {
    if (layout.previewRows === 0 || !selected) {
      return rows;
    }

    return [...rows, '', ...projectStackedPreview(selected, layout.previewRows, contentWidth, theme)];
  }

  // 右栏按主体高度铺满：表格行数少时预览不被截断，多时仍以列表行数为准。
  const side = projectWidePreview(selected, columns.rightWidth, layout.capacity, theme);
  const divider = ` ${tokenText(theme, 'frame', '│')} `;
  const rowCount = Math.max(rows.length, side.length);

  return Array.from({length: rowCount}, (_unused, index) => composeColumns(
    rows[index] ?? '',
    side[index] ?? '',
    columns.leftWidth,
    columns.rightWidth,
    divider
  ));
}

/**
 * 数据行：行首前缀随聚焦状态变化（焦点行让出一列给 `▌`），活动字段的取值在这行用 `‹ ›` 强调。
 *
 * 前缀必须随聚焦变化：`renderFocusableCell()` 对焦点行加一列竖条、对非焦点行直接补齐，
 * 若两态都用同一段前缀，正文会差一列。
 */
function projectRow(
  skill: CommandSkillSurfaceInfo,
  table: TableColumns,
  activeField: SkillsCommandActiveField,
  active: boolean,
  width: number,
  theme: FooterTheme
): string {
  const prefix = active ? ' ' : CELL_PREFIX;
  const marker = skill.enabled ? '●' : '○';
  // 窄屏只留圆点：来源与另一策略列已经让位给名称，状态文字再占 4 列会挤掉 skill 名称。
  const stateText = table.compact ? marker : `${marker} ${skillStateLabel(skill.enabled)}`;
  const state = padVisibleText(tokenText(theme, skill.enabled ? 'success' : 'off', stateText), table.state);
  const nameText = clampCellText(skill.name, table.name);
  const name = padVisibleText(
    tokenText(theme, active ? 'accentStrong' : skill.enabled ? 'accent' : 'muted', active ? ansi.bold(nameText) : nameText),
    table.name
  );

  if (table.compact) {
    const fixed = activeField === 'model' ? Boolean(skill.modelProfileId) : skill.reasoningEffortOverride !== undefined;
    const value = activeField === 'model'
      ? skill.modelLabel
      : skill.reasoningEffortOverride ?? SKILL_EFFORT_DEFAULT_LABEL;
    const field = padVisibleText(renderSkillPolicyValue(value, table.field, fixed, active, theme), table.field);

    return renderFocusableCell(`${prefix}${[state, name, field].join(' '.repeat(COLUMN_GAP))}`, active, width, theme);
  }

  const source = padVisibleText(tokenText(theme, 'muted', clampCellText(formatSource(skill.sourceKind), table.source)), table.source);
  const model = padVisibleText(
    renderSkillPolicyValue(skill.modelLabel, table.model, Boolean(skill.modelProfileId), active && activeField === 'model', theme),
    table.model
  );
  const effortValue = skill.reasoningEffortOverride ?? SKILL_EFFORT_DEFAULT_LABEL;
  const effort = padVisibleText(
    renderSkillPolicyValue(effortValue, table.effort, skill.reasoningEffortOverride !== undefined, active && activeField === 'effort', theme),
    table.effort
  );

  return renderFocusableCell(`${prefix}${[state, name, source, model, effort].join(' '.repeat(COLUMN_GAP))}`, active, width, theme);
}

/** 分栏预览：名称、来源与状态、折行描述，以及两条显式策略取值。 */
function projectWidePreview(skill: CommandSkillSurfaceInfo, width: number, budget: number, theme: FooterTheme): string[] {
  const rows: PreviewRow[] = [
    {text: skill.name, token: 'white', bold: true},
    {text: `${formatSource(skill.sourceKind)} · ${skillStateLabel(skill.enabled)}`, token: 'muted', bold: false},
    {text: '', token: 'muted', bold: false}
  ];

  if (skill.description !== '') {
    // 折行宽度必须与裁剪宽度一致：预览列统一带缩进，按整列宽折行会让每行都被再截一次。
    wrapWordsToWidth(skill.description, Math.max(1, width - displayWidth(PREVIEW_INDENT)))
      .forEach((text) => rows.push({text, token: 'accent', bold: false}));
  }

  rows.push({text: '', token: 'muted', bold: false});
  rows.push({text: `模型：${policySummary(skill, 'model')}`, token: 'muted', bold: false});
  rows.push({text: `effort：${policySummary(skill, 'effort')}`, token: 'muted', bold: false});

  return clipPreviewRows(rows, width, budget, theme);
}

/** 堆叠预览：一行「名称 · 来源 · 状态」加折行描述；策略列已经在表格里，不重复。 */
function projectStackedPreview(skill: CommandSkillSurfaceInfo, budget: number, width: number, theme: FooterTheme): string[] {
  const summary = `${skill.name} · ${formatSource(skill.sourceKind)} · ${skillStateLabel(skill.enabled)}`;
  const rows: PreviewRow[] = [{text: summary, token: 'accentStrong', bold: true}];

  if (skill.description !== '') {
    wrapWordsToWidth(skill.description, Math.max(1, width - displayWidth(PREVIEW_INDENT)))
      .forEach((text) => rows.push({text, token: 'accent', bold: false}));
  }

  return clipPreviewRows(rows, width, budget, theme);
}

/** 策略取值：固定的覆盖注明「（固定）」，未覆盖的沿用动态默认值。 */
function policySummary(skill: CommandSkillSurfaceInfo, field: SkillsCommandActiveField): string {
  if (field === 'model') {
    return skill.modelProfileId ? `${skill.modelLabel}（固定）` : skill.modelLabel;
  }

  return skill.reasoningEffortOverride ? `${skill.reasoningEffortOverride}（固定）` : SKILL_EFFORT_DEFAULT_LABEL;
}

/** 预览按预算裁剪：统一补预览列缩进，超出时末行换成剩余行数，避免静默截断。 */
function clipPreviewRows(rows: PreviewRow[], width: number, budget: number, theme: FooterTheme): string[] {
  const textWidth = Math.max(1, width - displayWidth(PREVIEW_INDENT));
  const {hidden, visible} = budgetRows(rows, budget);
  const cells = visible.map((row) => {
    if (row.text === '') {
      return '';
    }

    const text = clampCellText(row.text, textWidth);
    return `${PREVIEW_INDENT}${tokenText(theme, row.token, row.bold ? ansi.bold(text) : text)}`;
  });

  if (hidden > 0) {
    cells.push(ansi.dim(`${PREVIEW_INDENT}${clampCellText(remainingRowsMarker(hidden), textWidth)}`));
  }

  return cells;
}

/** 空态：surface 给出的说明与两个目录模板，首行正文语气、其余弱化。 */
function projectEmptyBody(lines: string[] | undefined, capacity: number, width: number, theme: FooterTheme): string[] {
  const source = lines && lines.length > 0 ? lines : [EMPTY_NOTE];
  const cells: string[] = [];

  source.forEach((line, index) => {
    wrapWordsToWidth(line, Math.max(1, width - 2)).forEach((text) => {
      if (cells.length < capacity) {
        cells.push(tokenText(theme, index === 0 ? 'text' : 'muted', clampCellText(`  ${text}`, width)));
      }
    });
  });

  return cells;
}
