/**
 * fullscreen `/status` 的全宽贴底 footer surface。
 *
 * 投影与 command 层滚动 metrics 必须共用同一份正文窗口计算；这里不读取
 * status session 内部状态，只消费 `StatusCommandSurface`。
 */
import * as ansi from '../../terminal/ansi';
import {DEFAULT_TUI_THEME, type TuiTheme} from '../../config/theme-config';
import {displayWidth, safeRenderWidth} from '../../render/layout';
import {resolveFooterTheme, tokenText, type FooterTheme} from '../../render/colors';
import {renderMarkdownLinesWithOptions} from '../../render/markdown';
import {renderStyledLine} from '../../render/markdown/styled-line';
import {clampPlainText, padVisibleText} from '../../render/footer/text';
import {calculateFooterMaxLines} from '../../render/footer-layout-utils';
import {paintSurfaceRow} from './choice-surface/row';
import {
  formatCompactionSummary,
  formatOpencodeWindowLabel,
  formatPercent,
  formatResetAt,
  formatSandboxState,
  formatStatusTimestamp,
  formatTodoSummary
} from '../../render/footer/status-surface';

import type {
  CommandCodexUsageWindow,
  CommandStatusSnapshot,
  StatusCommandPage,
  StatusCommandSurface
} from '../../types/command';
import type {FooterClickCandidate, FooterLayout, FooterWheelCandidate} from '../../types/render';

export const STATUS_SURFACE_MAX_ROWS = 18;
const STATUS_SURFACE_MIN_COLUMNS = 28;
const STATUS_SURFACE_MIN_ROWS = 6;
const STATUS_SURFACE_WIDE_COLUMNS = 88;
const STATUS_SURFACE_GAP = 5;

type StatusSurfaceView = {
  scroll: number; // 当前页面内容域的视觉行偏移。
};

type StatusSurfaceOptions = {
  maxLines: number; // surface 最多占用的 footer 行数。
  theme: TuiTheme;
  view: StatusSurfaceView;
  width: number; // 终端列数。
};

type StatusSurfaceProjection = {
  bodyHeight: number; // 当前窗口实际可见的正文行数。
  bodyLines: string[]; // 当前页面完整正文视觉行（含样式）。
  clickCandidates: FooterClickCandidate[]; // 页签点击候选，行相对 footer。
  gutter: number; // 左右留白宽度。
  innerWidth: number; // surface 内容宽度。
  maxScroll: number; // 正文最大滚动偏移。
  rows: string[]; // surface 逐行内容（未铺背景）。
  safeWidth: number; // 包含最后一列安全边界的宽度。
  wheelCandidates?: FooterWheelCandidate[]; // 正文可滚时的滚轮候选。
  windowSize: number; // 一屏正文行数，供 PageUp/PageDown 使用。
};

/** status surface 的行数上限：组装层、投影层与 SurfacePolicy 共用同一份封顶。 */
export function clampStatusSurfaceLines(maxLines: number): number {
  return Math.max(1, Math.min(STATUS_SURFACE_MAX_ROWS, Math.floor(maxLines)));
}

/**
 * status surface 的正文预算：内容驱动但不超过固定上限，并让出会话窗口保底行。
 *
 * 渲染器、`SurfacePolicy.bodyHeight` 与滚动上界共用这一份推导。
 */
export function statusSurfaceBodyHeight(rows: number, reservedRows: number): number {
  return clampStatusSurfaceLines(calculateFooterMaxLines(rows, reservedRows));
}

/** command view port 消费的滚动上界；与 `projectStatusSurface` 使用同一份窗口推导。 */
export function calculateStatusSurfaceScrollMetrics(
  surface: StatusCommandSurface,
  viewport: {bodyHeight: number; width: number},
  options: {theme?: TuiTheme} = {}
): {domain: StatusCommandPage; maxScroll: number; windowSize: number} {
  const navigation = calculateStatusSurfaceNavigation(surface, viewport.width, viewport.bodyHeight, options.theme);
  return {domain: surface.page, ...navigation};
}

type HeaderProjection = {
  row: string;
  clicks: FooterClickCandidate[];
};

/**
 * 投影 status surface；renderer 与 `calculateStatusSurfaceNavigation` 共用。
 */
export function projectStatusSurface(surface: StatusCommandSurface, options: StatusSurfaceOptions): StatusSurfaceProjection {
  const safeWidth = Math.max(1, safeRenderWidth(options.width));
  const gutter = safeWidth >= 72 ? 3 : 1;
  const innerWidth = Math.max(1, safeWidth - gutter * 2);
  const maxLines = clampStatusSurfaceLines(options.maxLines);
  const theme = resolveFooterTheme(options.theme);
  const padding = maxLines >= 18 ? 1 : 0;
  const hintGap = padding;
  const rule = maxLines >= 14 ? 1 : 0;
  const meta = surface.page === 'overview' ? 0 : 1;
  const fixedRows = padding + 1 + rule + meta + hintGap + 1;
  const capacity = Math.max(0, maxLines - fixedRows);
  const bodyLines = renderBodyLines(surface, innerWidth, theme, options.theme);
  const maxScroll = Math.max(0, bodyLines.length - capacity);
  const scroll = clampScroll(options.view.scroll, maxScroll);
  const visibleBody = bodyLines.slice(scroll, scroll + capacity);
  const header = renderHeader(surface, innerWidth, theme, gutter, padding);
  const bodyStart = padding + 1 + rule + meta;
  const hint = renderHint(innerWidth, theme, scroll, visibleBody.length, bodyLines.length);
  const rows: string[] = [
    ...(padding ? [''] : []),
    header.row,
    ...(rule ? [tokenText(theme, 'frame', ansi.dim('─'.repeat(innerWidth)))] : []),
    ...(meta ? [renderMetaLine(surface, innerWidth, theme)] : []),
    ...visibleBody,
    ...(hintGap ? [''] : []),
    hint,
  ];
  const bodyHeight = visibleBody.length;
  const wheelCandidates = capacity > 0 && bodyLines.length > capacity && visibleBody.length > 0
    ? [{
        pane: 'secondary' as const,
        rowStart: bodyStart,
        rowEnd: bodyStart + visibleBody.length - 1,
        columnStart: 1,
        columnEnd: safeWidth
      }]
    : undefined;

  return {
    bodyHeight,
    bodyLines,
    clickCandidates: header.clicks,
    gutter,
    innerWidth,
    maxScroll,
    rows,
    safeWidth,
    ...(wheelCandidates ? {wheelCandidates} : {}),
    windowSize: Math.max(1, Math.min(bodyLines.length, capacity))
  };
}

/**
 * 计算 command view port 需要的上界；tile 分支与 renderer 使用同一份投影。
 */
export function calculateStatusSurfaceNavigation(
  surface: StatusCommandSurface,
  width: number,
  maxLines: number,
  theme: TuiTheme = DEFAULT_TUI_THEME
): {maxScroll: number; windowSize: number} {
  const safeWidth = safeRenderWidth(width);
  if (safeWidth < STATUS_SURFACE_MIN_COLUMNS || maxLines < STATUS_SURFACE_MIN_ROWS) {
    return {maxScroll: 0, windowSize: 1};
  }

  const projection = projectStatusSurface(surface, {
    maxLines,
    theme,
    view: {scroll: 0},
    width
  });

  return {maxScroll: projection.maxScroll, windowSize: projection.windowSize};
}

/**
 * 渲染 status surface；极小终端只保留一行尺寸提示。
 */
export function renderFullscreenStatusSurface(
  surface: StatusCommandSurface,
  width: number,
  maxLines: number,
  theme: TuiTheme,
  view: StatusSurfaceView,
  mouseInteractionEnabled = true
): FooterLayout {
  const safeWidth = safeRenderWidth(width);
  const footerTheme = resolveFooterTheme(theme);
  if (safeWidth < STATUS_SURFACE_MIN_COLUMNS || maxLines < STATUS_SURFACE_MIN_ROWS) {
    return {
      lines: [tokenText(footerTheme, 'muted', clampPlainText('窗口太小 · Esc 返回', safeWidth))],
      cursorRow: 0,
      cursorColumn: 0,
      showCursor: false
    };
  }

  const projection = projectStatusSurface(surface, {
    maxLines,
    theme,
    view,
    width
  });

  return {
    lines: projection.rows.map((row) => paintSurfaceRow({content: row}, projection.gutter, projection.innerWidth, footerTheme, projection.safeWidth)),
    cursorRow: projection.rows.length - 1,
    cursorColumn: 0,
    showCursor: false,
    clickCandidates: mouseInteractionEnabled ? projection.clickCandidates : [],
    ...(mouseInteractionEnabled && projection.wheelCandidates ? {wheelCandidates: projection.wheelCandidates} : {})
  };
}

function renderHeader(
  surface: StatusCommandSurface,
  width: number,
  theme: FooterTheme,
  gutter: number,
  row: number
): HeaderProjection {
  const labels = pageLabels(surface, width);
  const title = '/status';
  const separator = '  ';
  const active = labels.find((item) => item.page === surface.page) ?? labels[0];
  const fullPlain = `${title}${separator}${labels.map((item) => item.label).join(separator)}`;

  if (displayWidth(fullPlain) > width) {
    return {
      row: `${tokenText(theme, 'text', ansi.bold(title))}${tokenText(theme, 'muted', separator)}${tokenText(theme, 'accentStrong', ansi.bold(active.label))}`,
      clicks: []
    };
  }

  let plain = title;
  let content = tokenText(theme, 'text', ansi.bold(title));
  const clicks: FooterClickCandidate[] = [];

  for (const item of labels) {
    plain += separator;
    content += tokenText(theme, 'muted', separator);
    const start = displayWidth(plain);
    plain += item.label;
    content += item.page === surface.page
      ? tokenText(theme, 'accentStrong', ansi.bold(item.label))
      : tokenText(theme, 'muted', item.label);
    clicks.push({
      target: {kind: 'command_status_page', page: item.page},
      rowStart: row,
      rowEnd: row,
      columnStart: 1 + gutter + start,
      columnEnd: 1 + gutter + displayWidth(plain) - 1
    });
  }

  return {row: content, clicks};
}

function pageLabels(surface: StatusCommandSurface, width: number): Array<{page: StatusCommandPage; label: string}> {
  const items = surface.snapshot.todoState.items;
  const open = items.filter((item) => item.status === 'open').length;

  return [
    {page: 'overview', label: '概览'},
    {page: 'compaction', label: width < 48 ? '摘要' : '压缩摘要'},
    {page: 'todos', label: `Todo ${open}/${items.length}`}
  ];
}

function renderMetaLine(surface: StatusCommandSurface, width: number, theme: FooterTheme): string {
  const snapshot = surface.snapshot;

  if (surface.page === 'compaction') {
    return tokenText(theme, 'muted', clampPlainText(snapshot.compaction
      ? `摘要 · ${formatStatusTimestamp(snapshot.compaction.createdAt)} · 前 ${snapshot.compaction.activeStartIndex} 条记录`
      : '当前会话尚未生成压缩摘要', width));
  }

  const items = snapshot.todoState.items;
  const completed = items.filter((item) => item.status === 'completed').length;
  const updated = snapshot.todoState.updatedAt.trim() === '' ? '未更新' : formatStatusTimestamp(snapshot.todoState.updatedAt);
  return tokenText(theme, 'muted', clampPlainText(`${items.length - completed} 待办 · ${completed} 完成 · ${updated}`, width));
}

function renderHint(
  width: number,
  theme: FooterTheme,
  scroll: number,
  visible: number,
  total: number
): string {
  const position = total > visible ? `${scroll + 1}–${scroll + visible}/${total}` : '';
  const compactPosition = total > visible ? `${scroll + visible}/${total}` : '';
  const available = Math.max(1, width - 1);
  const hints = [
    {hint: 'Tab / Shift+Tab 切换   ↑↓ / PgUp PgDn 滚动   r 刷新本地   Esc 返回', position},
    {hint: 'Tab 切换  ↑↓ 滚动  r 刷新  Esc 返回', position},
    {hint: 'Tab ↑↓ r Esc', position},
    {hint: 'Tab ↑↓ r Esc', position: compactPosition}
  ];
  const choice = hints.find((item) => displayWidth(item.hint) + (item.position ? displayWidth(item.position) + 2 : 0) <= available)
    ?? hints[hints.length - 1];
  const content = choice.position
    ? `${choice.hint}${' '.repeat(Math.max(1, available - displayWidth(choice.hint) - displayWidth(choice.position)))}${choice.position}`
    : choice.hint;

  return tokenText(theme, 'muted', clampPlainText(content, width));
}

function renderBodyLines(surface: StatusCommandSurface, width: number, theme: FooterTheme, tuiTheme: TuiTheme): string[] {
  if (surface.page === 'compaction') {
    return renderCompactionBody(surface, width, theme, tuiTheme);
  }

  if (surface.page === 'todos') {
    return renderTodoBody(surface, width, theme, tuiTheme);
  }

  return renderOverviewBody(surface, width, theme, tuiTheme);
}

function renderOverviewBody(surface: StatusCommandSurface, width: number, theme: FooterTheme, _tuiTheme: TuiTheme): string[] {
  const runtime = renderRuntimeRows(surface.snapshot, width, theme);
  const accounts = renderAccountRows(surface, width, theme);
  if (accounts.length === 0 || width < STATUS_SURFACE_WIDE_COLUMNS) {
    return [...runtime, ...(accounts.length > 0 ? ['', ...accounts] : [])];
  }

  const leftWidth = Math.floor((width - STATUS_SURFACE_GAP) * 0.52);
  const rightWidth = Math.max(1, width - leftWidth - STATUS_SURFACE_GAP);
  const left = renderRuntimeRows(surface.snapshot, leftWidth, theme);
  const right = renderAccountRows(surface, rightWidth, theme);

  return combineColumns(left, right, leftWidth);
}

function renderRuntimeRows(snapshot: CommandStatusSnapshot, width: number, theme: FooterTheme): string[] {
  const labelWidth = width < 34 ? 10 : 13;
  const valueWidth = Math.max(1, width - labelWidth - 2);
  const instructions = snapshot.agentInstructions.map((source) => source.sourceKind);
  const catalogs = snapshot.agentMemoryCatalogs.map((catalog) => `${catalog.scope}:${catalog.name}`);
  const model = snapshot.model;
  const fields: Array<[string, string, keyof FooterTheme['colors']]> = [
    ['目录', snapshot.cwd, 'text'],
    ['模型', model?.model || '不可用', 'text'],
    ['Provider', model ? `${model.provider} (${model.agentType})` : '不可用', 'text'],
    ['Session', snapshot.sessionId || '未创建', 'text'],
    ['Instructions', `${snapshot.agentInstructionFileName} · ${instructions.length > 0 ? instructions.join(' + ') : '无'}`, 'text'],
    ['Memory', `用户 ${snapshot.userMemoryCount} · ${catalogs.length > 0 ? catalogs.join(', ') : '无'}`, 'text'],
    ['沙箱', formatSandboxState(snapshot.sandbox), snapshot.sandbox.available || snapshot.sandbox.mode === 'off' ? 'text' : 'warning'],
    ['压缩摘要', formatCompactionSummary(snapshot.compaction), snapshot.compaction ? 'accent' : 'muted'],
    ['Todo', formatTodoSummary(snapshot.todoState), snapshot.todoState.items.length > 0 ? 'text' : 'muted']
  ];
  const rows = [tokenText(theme, 'text', ansi.bold('运行信息'))];

  for (const [label, value, token] of fields) {
    const name = width < 34 && label === 'Instructions' ? '指令来源' : label;
    rows.push(`${tokenText(theme, 'muted', padVisibleText(clampPlainText(name, labelWidth), labelWidth))}  ${tokenText(theme, token, clampPlainText(value, valueWidth))}`);
  }

  if (snapshot.diagnostics.length > 0) {
    rows.push(tokenText(theme, 'warning', clampPlainText(`状态提示  ${snapshot.diagnostics.join(' · ')}`, width)));
  }

  return rows;
}

function renderAccountRows(surface: StatusCommandSurface, width: number, theme: FooterTheme): string[] {
  const rows: string[] = [];

  if (surface.usage.status !== 'not_applicable') {
    rows.push(tokenText(theme, 'text', ansi.bold('Codex 配额')));
    if (surface.usage.status === 'available') {
      rows.push(...renderUsageWindow('5 小时', surface.usage.primary, width, theme));
      if (surface.usage.secondary) {
        rows.push(...renderUsageWindow('每周', surface.usage.secondary, width, theme));
      } else {
        rows.push(tokenText(theme, 'muted', '每周  暂无数据'));
      }
    } else if (surface.usage.status === 'loading') {
      rows.push(tokenText(theme, 'accent', '查询中…'));
    } else {
      rows.push(tokenText(theme, 'warning', clampPlainText(`不可用 · ${surface.usage.error}`, width)));
    }
  }

  if (surface.deepseekBalance.status !== 'not_applicable') {
    appendSectionGap(rows);
    rows.push(tokenText(theme, 'text', ansi.bold('DeepSeek 余额')));
    if (surface.deepseekBalance.status === 'available') {
      if (surface.deepseekBalance.balanceInfos.length === 0) {
        rows.push(tokenText(theme, 'muted', '暂无余额数据'));
      } else {
        for (const info of surface.deepseekBalance.balanceInfos) {
          rows.push(tokenText(theme, 'text', clampPlainText(`${info.currency}  总额 ${info.totalBalance} · 充值 ${info.toppedUpBalance} · 赠送 ${info.grantedBalance}`, width)));
        }
      }
      if (!surface.deepseekBalance.isAvailable) {
        rows.push(tokenText(theme, 'warning', '账户不可用，请检查余额或充值'));
      }
    } else if (surface.deepseekBalance.status === 'loading') {
      rows.push(tokenText(theme, 'accent', '查询中…'));
    } else {
      rows.push(tokenText(theme, 'warning', clampPlainText(`不可用 · ${surface.deepseekBalance.error}`, width)));
    }
  }

  if (surface.opencodeUsage.status !== 'not_applicable') {
    appendSectionGap(rows);
    rows.push(tokenText(theme, 'text', ansi.bold('OpenCode Go 配额')));
    if (surface.opencodeUsage.status === 'available') {
      if (surface.opencodeUsage.windows.length === 0) {
        rows.push(tokenText(theme, 'muted', '暂无窗口数据'));
      } else {
        for (const window of surface.opencodeUsage.windows) {
          rows.push(...renderUsageWindow(formatOpencodeWindowLabel(window.name), {resetAt: window.resetsAtMs, usedPercent: window.percent}, width, theme));
        }
      }
    } else if (surface.opencodeUsage.status === 'loading') {
      rows.push(tokenText(theme, 'accent', '查询中…'));
    } else {
      rows.push(tokenText(theme, 'warning', clampPlainText(`不可用 · ${surface.opencodeUsage.error}`, width)));
    }
  }

  return rows;
}

function appendSectionGap(rows: string[]): void {
  if (rows.length > 0) {
    rows.push('');
  }
}

function renderUsageWindow(label: string, usage: CommandCodexUsageWindow, width: number, theme: FooterTheme): string[] {
  const percent = Math.min(100, Math.max(0, usage.usedPercent));
  const reset = `${formatResetAt(usage.resetAt)} 重置`;
  const barWidth = Math.max(4, Math.min(12, width - 16 - displayWidth(reset)));
  const filled = Math.round(percent * barWidth / 100);
  const labelText = padVisibleText(clampPlainText(label, 9), 9);
  const main = [
    tokenText(theme, 'text', labelText),
    tokenText(theme, 'accent', '█'.repeat(filled)),
    tokenText(theme, 'rail', '░'.repeat(Math.max(0, barWidth - filled))),
    tokenText(theme, 'text', ` ${formatPercent(percent)}%`),
    ...(displayWidth(reset) + 3 <= width - 16 - barWidth ? [tokenText(theme, 'muted', `   ${reset}`)] : [])
  ].join('');
  const rows = [clampPlainText(main, width)];

  if (displayWidth(reset) + 3 > width - 16 - barWidth) {
    rows.push(tokenText(theme, 'muted', clampPlainText(`         ${reset}`, width)));
  }

  return rows;
}

function renderCompactionBody(surface: StatusCommandSurface, width: number, theme: FooterTheme, tuiTheme: TuiTheme): string[] {
  const compaction = surface.snapshot.compaction;
  if (!compaction) {
    return [tokenText(theme, 'muted', clampPlainText('当前会话尚未生成压缩摘要。', width))];
  }

  const summary = compaction.summaryText.trim();
  if (summary === '') {
    return [tokenText(theme, 'muted', clampPlainText('当前压缩摘要为空。', width))];
  }

  return renderMarkdownLinesWithOptions(summary, {width, prefix: '', theme: tuiTheme});
}

function renderTodoBody(surface: StatusCommandSurface, width: number, theme: FooterTheme, tuiTheme: TuiTheme): string[] {
  const items = surface.snapshot.todoState.items;
  if (items.length === 0) {
    return [tokenText(theme, 'muted', clampPlainText('当前会话暂无待办。', width))];
  }

  return items.flatMap((item) => {
    const completed = item.status === 'completed';
    const marker = completed ? '● 已完成  ' : '○ 待办    ';
    const styledMarker = tokenText(theme, completed ? 'muted' : 'accent', marker);
    const continuation = ' '.repeat(displayWidth(marker));
    return renderStyledLine({
      prefix: '',
      contentPrefix: styledMarker,
      continuationPrefix: continuation,
      spans: [{text: item.text || '（空任务）'}],
      width,
      theme: tuiTheme,
      ...(completed ? {lineStyle: (value: string) => tokenText(theme, 'muted', value)} : {})
    });
  });
}

function combineColumns(left: string[], right: string[], leftWidth: number): string[] {
  const rows: string[] = [];
  const count = Math.max(left.length, right.length);

  for (let index = 0; index < count; index += 1) {
    const a = left[index] ?? '';
    const b = right[index] ?? '';
    rows.push(`${padVisibleText(clampPlainText(a, leftWidth), leftWidth)}${' '.repeat(STATUS_SURFACE_GAP)}${b}`);
  }

  return rows;
}

function clampScroll(value: number, maxScroll: number): number {
  const normalized = Number.isFinite(value) ? Math.floor(value) : 0;
  return Math.max(0, Math.min(maxScroll, normalized));
}
