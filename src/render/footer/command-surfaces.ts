import * as ansi from '../../terminal/ansi';
import { wrapText } from '../layout';
import { renderChoiceSurface } from './choice-surface/renderer';
import { renderConfigSurface } from './config-surface';
import { renderContextSurface } from './context-surface/renderer';
import { renderCopySurface } from './copy-surface/renderer';
import { renderDiffSurface } from './diff-surface/renderer';
import { renderFilePickerSurface } from './file-picker-surface';
import { renderHooksSurface } from './hooks-surface';
import { renderAgentsSurface } from './agents-surface/renderer';
import { renderMcpSurface } from './mcp-surface';
import { renderMemorySurface } from './memory-surface';
import { renderPromptsSurface } from './prompts-surface';
import { renderResumeSurface } from './resume-surface/renderer';
import { renderScaleSurface } from './scale-surface';
import { renderSkillsSurface } from './skills-surface';
import { renderTasksSurface } from './tasks-surface';
import { renderStatusSurface } from './status-surface';
import { renderUsageSurface } from './usage-surface/renderer';
import { isPermissionReaderSurface, renderPermissionReaderCard } from './choice-surface/reader';
import { activeBackground, renderFocusBar, resolveFooterTheme, tokenText, type TuiTheme, type FooterTheme } from '../colors';
import { clampPlainText, formatSelectOptionText, padVisibleText } from './text';
import { constrainLayoutTail, createSelectedWindowRows } from './window';
import { surfaceScrollDomain } from './surface-metrics';
import { surfaceHint } from './surface-hints';
import type { HoverContext } from './hover';
import type {
  CommandSurface,
  ConfirmCommandSurface,
  InfoCommandSurface,
  SelectCommandSurface,
  SurfaceContentView,
  SurfaceViewSnapshot
} from '../../types/command';
import type { FooterClickCandidate, FooterLayout } from '../../types/render';

type CommandSurfaceRenderOptions = {
  maxLines?: number;
  theme?: TuiTheme;
  view?: SurfaceViewSnapshot; // 当前 command session 的视图态；缺省为初始态。
  owner?: string | null; // command 区域的归属身份；可选中列表行据此判定 hover。
  hoveredRegionId?: string; // 当前帧被悬停的区域身份；列表行据此加高亮。
};

/**
 * 根据统一 surface kind 渲染命令面板，而不是读取具体命令名。
 */
export function renderCommandSurface(commandSurface: CommandSurface, width: number, options: CommandSurfaceRenderOptions = {}): FooterLayout {
  const theme = resolveFooterTheme(options.theme);
  const domain = surfaceScrollDomain(commandSurface);
  const view: SurfaceContentView = {
    focusedPane: options.view?.focusedPane || 'list',
    scroll: Math.max(0, Math.floor(Number(options.view?.scroll[domain]) || 0)),
    diffView: options.view?.diffView
  };
  // 可选中列表行的 hover 判定与底色在面板渲染器里完成；其余 surface 不读取该上下文。
  const hover: HoverContext = {
    owner: options.owner ?? null,
    ...(options.hoveredRegionId ? {hoveredRegionId: options.hoveredRegionId} : {})
  };

  if (commandSurface.kind === 'info') {
    return renderInfoSurface(commandSurface, width, options.maxLines, theme);
  }

  if (commandSurface.kind === 'select') {
    return renderSelectSurface(commandSurface, width, options.maxLines, theme);
  }

  if (commandSurface.kind === 'resume') {
    return constrainLayoutTail(renderResumeSurface(commandSurface, width, options.maxLines, theme, view, hover), options.maxLines);
  }

  if (commandSurface.kind === 'skills') {
    return constrainLayoutTail(renderSkillsSurface(commandSurface, width, theme), options.maxLines);
  }

  if (commandSurface.kind === 'mcp') {
    return renderMcpSurface(commandSurface, width, theme, options.maxLines);
  }

  if (commandSurface.kind === 'memory') {
    return constrainLayoutTail(renderMemorySurface(commandSurface, width, theme), options.maxLines);
  }

  if (commandSurface.kind === 'prompts') {
    // 列表与表单都按语义窗口排版，行数不足时由统一尾部裁剪兜底。
    return constrainLayoutTail(renderPromptsSurface(commandSurface, width, theme), options.maxLines);
  }

  if (commandSurface.kind === 'hooks') {
    // 正文按内容域偏移切窗口；这里只兜底「固定行都放不下」的极端预算，避免超出 footer 行数。
    return constrainLayoutTail(renderHooksSurface(commandSurface, width, theme, options.maxLines, view.scroll), options.maxLines);
  }

  if (commandSurface.kind === 'agents') {
    return renderAgentsSurface(commandSurface, width, options.maxLines, theme);
  }

  if (commandSurface.kind === 'tasks') {
    return constrainLayoutTail(renderTasksSurface(commandSurface, width, theme), options.maxLines);
  }

  if (commandSurface.kind === 'scale') {
    return constrainLayoutTail(renderScaleSurface(commandSurface, width, theme), options.maxLines);
  }

  if (commandSurface.kind === 'effort') {
    // fullscreen 专属 surface 不应出现在 inline；若被复用，退回等价 scale 卡片以保持联合类型完整。
    return constrainLayoutTail(renderScaleSurface({
      kind: 'scale',
      title: `/effort · ${commandSurface.modelLabel}`,
      leftLabel: 'fast',
      rightLabel: 'deep',
      options: commandSurface.options.map((option) => ({label: option.value, description: option.label})),
      selectedIndex: commandSurface.selectedIndex
    }, width, theme), options.maxLines);
  }

  if (commandSurface.kind === 'choice') {
    // 阅读卡片就是一个 footer 面板：只需要预算、主题与阅读位置，不需要后端组合层的额外几何。
    return isPermissionReaderSurface(commandSurface)
      ? renderPermissionReaderCard(commandSurface, width, options.maxLines ?? Number.POSITIVE_INFINITY, options.theme, view.scroll)
      : renderChoiceSurface(commandSurface, width, options.maxLines, theme, hover);
  }

  if (commandSurface.kind === 'confirm') {
    return renderConfirmSurface(commandSurface, width, options.maxLines, theme);
  }

  if (commandSurface.kind === 'config') {
    return renderConfigSurface(commandSurface, width, {contentScroll: view.scroll, maxLines: options.maxLines, theme: options.theme});
  }

  if (commandSurface.kind === 'context') {
    return renderContextSurface(commandSurface, width, options.maxLines, theme);
  }

  if (commandSurface.kind === 'usage') {
    return renderUsageSurface(commandSurface, width, options.maxLines, theme);
  }

  if (commandSurface.kind === 'status') {
    return renderStatusSurface(commandSurface, width, options.maxLines, theme, options.theme, view);
  }

  if (commandSurface.kind === 'copy') {
    return renderCopySurface(commandSurface, width, options.maxLines, options.theme, view, hover);
  }

  if (commandSurface.kind === 'file_picker') {
    return renderFilePickerSurface(commandSurface, width, options.maxLines, options.theme, view, hover);
  }

  if (commandSurface.kind === 'diff') {
    return renderDiffSurface(commandSurface, width, options.maxLines, theme, view, hover);
  }

  if (commandSurface.kind === 'btw') {
    // BTW 兜底渲染复用 info 版式，但退出键位仍是「返回主会话」，需显式传入自身提示。
    return renderInfoSurface({kind: 'info', title: commandSurface.title, lines: []}, width, options.maxLines, theme, surfaceHint(commandSurface));
  }

  const unsupported: never = commandSurface;
  return unsupported;
}

/**
 * 渲染只读信息面板，用于命令错误、安全提示和纯说明内容。
 */
function renderInfoSurface(commandSurface: InfoCommandSurface, width: number, maxLines: number | undefined, theme: FooterTheme, hint: string = surfaceHint(commandSurface)): FooterLayout {
  const titleLines = wrapText(commandSurface.title, width).map((line) => ansi.bold(tokenText(theme, 'accentStrong', line)));
  const bodyLines = commandSurface.lines.flatMap((line) => wrapText(line, width, '  '));
  const dismissLine = ansi.dim(hint);
  const bodyBudget = calculateBodyBudget(maxLines, titleLines.length, 1);
  const lines = [...titleLines, ...bodyLines, dismissLine];
  const visibleLines = bodyBudget === null ? lines : [...titleLines, ...bodyLines.slice(0, bodyBudget), dismissLine];

  return {
    lines: visibleLines,
    cursorRow: visibleLines.length - 1,
    cursorColumn: 0,
    showCursor: false
  };
}

/**
 * 渲染单选列表面板；选中项只影响可见高亮，不在渲染层产生业务副作用。
 */
function renderSelectSurface(commandSurface: SelectCommandSurface, width: number, maxLines: number | undefined, theme: FooterTheme): FooterLayout {
  const titleLines = wrapText(commandSurface.title, width).map((line) => ansi.bold(tokenText(theme, 'accentStrong', line)));
  const optionLines: string[] = [];
  const clickCandidates: FooterClickCandidate[] = [];
  const options = commandSurface.options;
  const selectedIndex = commandSurface.selectedIndex;
  const optionBudget = calculateBodyBudget(maxLines, titleLines.length, 1);
  const visibleRows = optionBudget === null
    ? options.map((option, index) => ({kind: 'item' as const, item: option, index}))
    : createSelectedWindowRows(options, selectedIndex, optionBudget);

  for (const row of visibleRows) {
    if (row.kind === 'more') {
      optionLines.push(ansi.dim(`  ${row.direction === 'up' ? '↑' : '↓'} ${row.count} 更多`));
      continue;
    }

    const option = row.item;
    const originalIndex = row.index;
    const optionText = formatSelectOptionText(option.label, option.description);
    const rowIndex = titleLines.length + optionLines.length;

    clickCandidates.push({
      target: {kind: 'command_select_option', index: originalIndex},
      rowStart: rowIndex,
      rowEnd: rowIndex,
      columnStart: 1,
      columnEnd: Math.max(1, width)
    });

    if (originalIndex === selectedIndex) {
      optionLines.push(renderFocusedPlainOption(optionText, width, theme));
    } else {
      optionLines.push(`  ${clampPlainText(optionText, Math.max(1, width - 2))}`);
    }
  }

  const dismissLine = ansi.dim(surfaceHint(commandSurface));
  const lines = [...titleLines, ...optionLines, dismissLine];

  return {
    lines,
    cursorRow: lines.length - 1,
    cursorColumn: 0,
    showCursor: false,
    clickCandidates
  };
}

/**
 * 渲染确认面板；Enter/Esc 的语义由 command runtime 处理。
 */
function renderConfirmSurface(commandSurface: ConfirmCommandSurface, width: number, maxLines: number | undefined, theme: FooterTheme): FooterLayout {
  const titleLines = wrapText(commandSurface.title, width).map((line) => ansi.bold(tokenText(theme, 'accentStrong', line)));
  const bodyLines = commandSurface.bodyLines.flatMap((line) => wrapText(line, width, '  '));
  const confirmLabel = commandSurface.confirmLabel;
  const cancelLabel = commandSurface.cancelLabel;
  const actionText = tokenText(theme, 'accentStrong', ansi.bold(` Enter ${confirmLabel} `));
  const actionLine = `${activeBackground(theme, actionText)}  ${ansi.dim(`Esc ${cancelLabel}`)}`;
  const bodyBudget = calculateBodyBudget(maxLines, titleLines.length, 1);
  const lines = bodyBudget === null ? [...titleLines, ...bodyLines, actionLine] : [...titleLines, ...bodyLines.slice(0, bodyBudget), actionLine];

  return {
    lines,
    cursorRow: lines.length - 1,
    cursorColumn: 0,
    showCursor: false
  };
}

/**
 * 渲染普通列表当前项：粗竖条只表达焦点，不为无 toggle 语义的 select 强加状态 marker。
 */
function renderFocusedPlainOption(optionText: string, width: number, theme: FooterTheme): string {
  const rowWidth = Math.max(1, width - 1);
  const text = tokenText(theme, 'accentStrong', ansi.bold(clampPlainText(optionText, Math.max(1, rowWidth - 1))));
  return `${renderFocusBar(theme)}${activeBackground(theme, padVisibleText(` ${text}`, rowWidth))}`;
}

function calculateBodyBudget(maxLines: number | undefined, leadingCount: number, trailingCount: number): number | null {
  if (!Number.isFinite(maxLines)) {
    return null;
  }

  return Math.max(0, Math.floor(Number(maxLines)) - leadingCount - trailingCount);
}
