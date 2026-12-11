import * as ansi from '../../../terminal/ansi';
import { displayWidth, safeRenderWidth } from '../../layout';
import { activeBackground, renderFocusBar, resolveFooterTheme, tokenText, type FooterTheme } from '../../colors';
import { clampPlainText, padVisibleText } from '../text';
import { createSelectedWindowRows } from '../window';
import { surfaceHint } from '../surface-hints';
import { isRowHovered, paintHoverRow, type HoverContext } from '../hover';
import {
  calculateResumePreviewMaxScroll,
  projectResumePreviewRows,
  projectResumePreviewWindow,
  resumePreviewRoleToken,
  type ResumePreviewRow
} from './preview';
import { resolveSelectionIndex } from '../../../types/command';
import type { ResumeCommandSurface, ResumeCommandSurfacePreviewRecord, ResumeCommandSurfaceSession, SurfaceContentView } from '../../../types/command';
import type { FooterClickCandidate, FooterLayout } from '../../../types/render';

type PreviewRowsOptions = {
  height: number;
  scroll?: number;
  width: number;
};

type PreviewRows = {
  rows: string[]; // 已按偏移切好并着色的可见行；不足一屏表示已到底。
  hasPrevious: boolean; // 上方还有未显示行。
  hasMore: boolean; // 下方还有未显示行。
};

type SessionListRow =
  | {
      kind: 'session'; // 标识该行承载一个可选择的会话。
      index: number; // 会话在完整 session 候选集合中的绝对索引。
      session: ResumeCommandSurfaceSession; // 左栏需要展示的会话标签。
      selected: boolean; // 指示该会话是否为当前选中项。
    }
  | {
      kind: 'more'; // 标识该行承载窗口之外的数量提示。
      count: number; // 当前方向尚未显示的会话数量。
      direction: 'up' | 'down'; // 隐藏会话相对当前窗口的方向。
    };

const RESUME_BODY_HEIGHT = 8; // 未提供 maxLines 行数预算时保持的默认主体高度。
const RESUME_FIXED_ROW_COUNT = 6; // 顶边、标题、表头、分割线、键位提示、底边的固定外壳行数。
const WIDE_BOX_HORIZONTAL_MARGIN = 4;

/**
 * 渲染 /resume 历史恢复面板；左侧是渲染层投影的候选窗口，右侧是当前选中项的多行预览。
 */
export function renderResumeSurface(commandSurface: ResumeCommandSurface, width: number, maxLines: number | undefined = Number.POSITIVE_INFINITY, theme: FooterTheme = resolveFooterTheme(undefined), view: SurfaceContentView = {focusedPane: 'list', scroll: 0}, hover?: HoverContext): FooterLayout {
  const safeWidth = safeRenderWidth(width);
  const boxWidth = calculateBoxWidth(safeWidth);
  const {bodyHeight, leftWidth, rightWidth} = createResumePanelMetrics(commandSurface, safeWidth, maxLines);
  // 渲染层把领域选中标识投影为可见下标；标识失效时回落到首个候选。
  const selectedIndex = resolveSelectionIndex(commandSurface.sessions, (session) => session.id, commandSurface.selectedId);
  const sessionRows = createSessionListRows(commandSurface, selectedIndex, bodyHeight);
  const previewStatus = commandSurface.previewStatus || 'ready';
  const previewHint = previewStatus === 'loading'
    ? '正在加载会话预览…'
    : previewStatus === 'error'
      ? commandSurface.previewError || '无法读取会话预览'
      : commandSurface.emptyPreviewHint;
  const preview = createPreviewRows(
    previewStatus === 'ready' ? commandSurface.previewRecords : [],
    previewHint,
    {width: rightWidth, height: bodyHeight, scroll: view.scroll},
    theme
  );
  const focus = view.focusedPane === 'list' ? 'list' : 'preview';
  const leftPrefix = `${tokenText(theme, 'frame', '│')} `;
  const previewHeader = commandSurface.selectedMeta ? `预览 · ${commandSurface.selectedMeta}` : '预览';
  // 溢出指示放在栏头右端，不占用正文行；两个箭头都不带计数。
  const previewOverflow = `${preview.hasPrevious ? '↑' : ''}${preview.hasMore ? '↓' : ''}`;
  const lines = [
    renderBoxTop(boxWidth, theme),
    renderFullLine(renderTitle(commandSurface.title, boxWidth - 4, theme), boxWidth, theme),
    renderSplitLine(
      renderPanelHeader('会话', focus === 'list', theme, leftWidth),
      renderPanelHeader(previewHeader, focus === 'preview', theme, rightWidth, previewOverflow),
      leftWidth,
      rightWidth,
      theme,
      leftPrefix
    ),
    renderSplitLine(
      renderPanelDivider(leftWidth, theme),
      renderPanelDivider(rightWidth, theme),
      leftWidth,
      rightWidth,
      theme,
      leftPrefix
    )
  ];
  const bodyStart = lines.length;

  for (let index = 0; index < bodyHeight; index += 1) {
    const row = sessionRows[index];
    const hovered = row?.kind === 'session' && isRowHovered(hover, {kind: 'command_resume_session', id: row.session.id});
    lines.push(renderSplitLine(
      renderSessionListRow(row, leftWidth, theme, hovered),
      preview.rows[index] || '',
      leftWidth,
      rightWidth,
      theme,
      leftPrefix
    ));
  }

  if (commandSurface.notice) {
    lines.push(renderFullLine(tokenText(theme, 'warning', clampPlainText(commandSurface.notice, boxWidth - 4)), boxWidth, theme));
  }

  lines.push(renderFullLine(ansi.dim(clampPlainText(surfaceHint(commandSurface), boxWidth - 4)), boxWidth, theme));
  lines.push(renderBoxBottom(boxWidth, theme));
  const leftColumnStart = displayWidth(leftPrefix) + 1;
  const clickCandidates: FooterClickCandidate[] = sessionRows.flatMap((row, visualIndex) => row.kind === 'session' ? [{
    // 未选中的会话行点击只切换选中与预览；恢复仍要求点在同一行上第二次。
    target: {kind: 'command_resume_session' as const, id: row.session.id},
    rowStart: bodyStart + visualIndex,
    rowEnd: bodyStart + visualIndex,
    columnStart: leftColumnStart,
    columnEnd: leftColumnStart + leftWidth - 1
  }] : []);

  return {
    lines,
    cursorRow: lines.length - 1,
    cursorColumn: 0,
    showCursor: false,
    clickCandidates,
    // 两栏各有一条滚轮区域：左栏逐项移动当前会话，右栏只滚预览。
    wheelCandidates: [
      ...(sessionRows.some((row) => row.kind === 'session') ? [{ pane: 'list' as const, rowStart: bodyStart, rowEnd: bodyStart + bodyHeight - 1, columnStart: leftColumnStart, columnEnd: leftColumnStart + leftWidth - 1}] : []),
      { pane: 'secondary' as const, rowStart: bodyStart, rowEnd: bodyStart + bodyHeight - 1, columnStart: leftColumnStart + leftWidth + 3, columnEnd: leftColumnStart + leftWidth + 2 + rightWidth}
    ].filter((region) => region.columnEnd <= safeWidth),
    hover: 'highlight'
  };
}

/**
 * 用渲染层窗口投影左栏候选；以选中项为中心，more 提示计入主体高度预算。
 */
function createSessionListRows(commandSurface: ResumeCommandSurface, selectedIndex: number, height: number): SessionListRow[] {
  return createSelectedWindowRows(commandSurface.sessions, selectedIndex, height).map((row) => row.kind === 'more'
    ? {kind: 'more' as const, count: row.count, direction: row.direction}
    : {kind: 'session' as const, index: row.index, session: row.item, selected: row.index === selectedIndex});
}

/**
 * 根据终端安全宽度计算面板宽度，避免写满最后一列。
 */
function calculateBoxWidth(safeWidth: number): number {
  if (safeWidth >= 64) {
    return Math.max(4, safeWidth - WIDE_BOX_HORIZONTAL_MARGIN);
  }

  return Math.max(4, safeWidth);
}

/**
 * 计算左栏宽度；窄终端时给 preview 保留最小可读空间。
 */
function calculateLeftWidth(splitWidth: number): number {
  if (splitWidth < 30) {
    return Math.max(1, Math.floor(splitWidth / 2));
  }

  return Math.min(38, Math.max(22, Math.floor(splitWidth * 0.38)), Math.max(1, splitWidth - 12));
}

/**
 * 计算双栏主体高度：footer 的 maxLines 行数预算扣除固定外壳及可选提示；无预算时保持默认 8 行。
 */
function calculateBodyHeight(maxLines: number | undefined, hasNotice: boolean): number {
  if (maxLines === undefined || !Number.isFinite(maxLines)) {
    return RESUME_BODY_HEIGHT;
  }

  return Math.max(1, Math.floor(Number(maxLines)) - RESUME_FIXED_ROW_COUNT - (hasNotice ? 1 : 0));
}

type ResumePanelMetrics = {
  bodyHeight: number; // 预览/列表主体可用行数，已扣除面板外壳和可选提示行。
  leftWidth: number; // 左栏会话列表列宽。
  rightWidth: number; // 右栏预览列宽。
};

/**
 * 汇总 /resume 双栏布局派生值；渲染与滚轮滚动上限共用同一套列宽和行预算。
 */
function createResumePanelMetrics(commandSurface: ResumeCommandSurface, safeWidth: number, maxLines: number | undefined): ResumePanelMetrics {
  const splitWidth = Math.max(2, calculateBoxWidth(safeWidth) - 7);
  const leftWidth = calculateLeftWidth(splitWidth);
  return {
    bodyHeight: calculateBodyHeight(maxLines, Boolean(commandSurface.notice)),
    leftWidth,
    rightWidth: Math.max(1, splitWidth - leftWidth)
  };
}

/**
 * 按 renderer 的实际宽高约束计算预览最大滚动位置，供滚轮 handler 提前钳制。
 */
export function calculateResumePanelPreviewMaxScroll(commandSurface: ResumeCommandSurface, width: number, maxLines: number | undefined = Number.POSITIVE_INFINITY): number {
  const {bodyHeight, rightWidth} = createResumePanelMetrics(commandSurface, safeRenderWidth(width), maxLines);
  const records = (commandSurface.previewStatus || 'ready') === 'ready' ? commandSurface.previewRecords : [];
  const rows = projectResumePreviewRows(records, {width: rightWidth, mode: 'single-line'}).length;
  return calculateResumePreviewMaxScroll(rows, bodyHeight);
}

/**
 * 修正选中索引，renderer 只投影当前快照，不改变 command data。
 */
/**
 * 渲染恢复面板标题。
 */
function renderTitle(title: string, width: number, theme: FooterTheme): string {
  return ansi.bold(tokenText(theme, 'accentStrong', clampPlainText(title, width)));
}

/**
 * 渲染栏标题；当前焦点栏使用统一粗竖条提示方向键作用对象。
 *
 * 传入 `suffix` 时右对齐到栏宽，用于承载不带计数的溢出指示。
 */
function renderPanelHeader(label: string, active: boolean, theme: FooterTheme, maxWidth?: number, suffix = ''): string {
  const prefix = active ? `${renderFocusBar(theme)} ` : '  ';
  const suffixWidth = displayWidth(suffix);
  const reserved = suffixWidth > 0 ? suffixWidth + 1 : 0;
  // 栏头必须留在自己的列宽内：右侧元数据在窄终端按裁剪省略，不能挤掉预览列。
  const available = maxWidth === undefined ? undefined : Math.max(1, maxWidth - displayWidth(prefix) - reserved);
  const content = available === undefined ? label : clampPlainText(label, available);
  const text = `${prefix}${content}`;
  const styled = tokenText(theme, active ? 'accentStrong' : 'accent', active ? ansi.bold(text) : text);

  if (suffix === '' || maxWidth === undefined) {
    return styled;
  }

  const pad = Math.max(1, maxWidth - displayWidth(text) - suffixWidth);

  return `${styled}${' '.repeat(pad)}${tokenText(theme, 'frame', suffix)}`;
}

/**
 * 渲染栏标题下方的分割线，让 header 和内容区域边界更清晰。
 */
function renderPanelDivider(width: number, theme: FooterTheme): string {
  return tokenText(theme, 'frame', '─'.repeat(Math.max(0, width)));
}

/**
 * 渲染左侧会话或窗口提示行，选中会话使用整行背景突出显示。
 */
function renderSessionListRow(row: SessionListRow | undefined, width: number, theme: FooterTheme, hovered: boolean): string {
  if (!row) {
    return '';
  }

  if (row.kind === 'more') {
    return ansi.dim(clampPlainText(`${row.direction === 'up' ? '↑' : '↓'} ${row.count} 更多`, width));
  }

  const text = clampPlainText(row.session.label, Math.max(1, width - 2));

  if (row.selected) {
    const contentWidth = Math.max(1, width - 1);
    const body = padVisibleText(` ${tokenText(theme, 'accentStrong', ansi.bold(text))}`, contentWidth);
    return `${renderFocusBar(theme)}${activeBackground(theme, body)}`;
  }

  const line = ansi.dim(`  ${text}`);
  // 悬停只铺一档底色；选中会话的焦点配色优先。
  return hovered ? paintHoverRow(theme, line, width) : line;
}

/**
 * 把预览行渲染为带角色配色的可见行；投影本身由 `resume-preview` 提供，两个后端共用。
 */
function renderPreviewRow(row: ResumePreviewRow, theme: FooterTheme): string {
  if (row.kind === 'blank') {
    return '';
  }

  if (row.kind === 'role') {
    return styleRole(row.role, row.label, theme);
  }

  return `${styleRole(row.role, `${row.label} `, theme)}${row.text}`;
}

/**
 * 把预览记录投影为单行摘要，只折到窗口末尾，并回报两侧是否还有内容。
 *
 * 溢出指示不覆盖正文行：盖住首行会让滚到底部时那一行永久不可见。
 */
function createPreviewRows(records: ResumeCommandSurfacePreviewRecord[], emptyPreviewHint: string, options: PreviewRowsOptions, theme: FooterTheme): PreviewRows {
  const {height, scroll, width} = options;
  const window = projectResumePreviewWindow(records, {width, mode: 'single-line', start: scroll ?? 0, height});

  if (window.rows.length === 0) {
    return {rows: [ansi.dim(clampPlainText(emptyPreviewHint, width))], hasPrevious: false, hasMore: false};
  }

  return {rows: window.rows.map((row) => renderPreviewRow(row, theme)), hasPrevious: window.hasPrevious, hasMore: window.hasMore};
}

/**
 * 根据 role 选择预览前缀色，保持 cyan 主视觉。
 */
function styleRole(role: string, text: string, theme: FooterTheme): string {
  return tokenText(theme, resumePreviewRoleToken(role), ansi.bold(text));
}

/**
 * 渲染面板顶部边框。
 */
function renderBoxTop(width: number, theme: FooterTheme): string {
  return tokenText(theme, 'frame', `╭${'─'.repeat(Math.max(0, width - 2))}╮`);
}

/**
 * 渲染面板底部边框。
 */
function renderBoxBottom(width: number, theme: FooterTheme): string {
  return tokenText(theme, 'frame', `╰${'─'.repeat(Math.max(0, width - 2))}╯`);
}

/**
 * 渲染占满整行的内容行。
 */
function renderFullLine(content: string, width: number, theme: FooterTheme): string {
  const bar = tokenText(theme, 'frame', '│');
  return `${bar} ${padVisibleText(content, Math.max(1, width - 4))} ${bar}`;
}

/**
 * 渲染左右两栏内容行。
 */
function renderSplitLine(left: string, right: string, leftWidth: number, rightWidth: number, theme: FooterTheme, leftPrefix: string): string {
  const bar = tokenText(theme, 'frame', '│');
  return `${leftPrefix}${padVisibleText(left, leftWidth)} ${bar} ${padVisibleText(right, rightWidth)} ${bar}`;
}
