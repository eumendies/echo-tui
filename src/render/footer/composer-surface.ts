import * as ansi from '../../terminal/ansi';
import { displayWidth, safeRenderWidth } from '../layout';
import { resolveFooterTheme, tokenText, type FooterTheme, type TuiTheme } from '../colors';
import { DEFAULT_RENDER_PREFERENCES } from '../../config/app-settings-config';
import { clampPlainText } from './text';
import { normalizeLineLimit } from './window';
import { renderBoxedComposer, renderConversationReferenceLines, renderPendingMessageLines, renderSlashSuggestionLines, resolveComposerTheme } from './composer-parts';
import { createLeftStatusSegments, createRightStatusSegments, type StatusSegment, type StatusSegmentKey } from './status-line-segments';

import type { ComposerState } from '../../types/composer';
import type { FooterLayout, RenderPreferences, RenderState, SlashSuggestionState, StatusLineState } from '../../types/render';
import type { StatusLineSegments } from '../../config/app-settings-config';

const MODEL_TUNING_PLACEHOLDER = 'Tab 切换字段 · ←/→ 调整 · Enter 应用 · Esc 取消';
const COMPOSER_MAX_VISIBLE_LINES = 8;
const STATUS_SEPARATOR = '│';
/** 已拼接的左右栏文本；不再参与按段丢弃，因此不携带语义身份。 */
type JoinedStatusText = {
  plain: string; // 未加样式的可见文本。
  rendered: string; // 已应用主题样式的可见文本。
};

// 宽度不足时依次放弃的展示段：模型、推理强度、运行状态与中断提示永不丢弃。
const STATUS_SEGMENT_DROP_ORDER: readonly StatusSegmentKey[] = ['rate', 'title', 'approval', 'dir', 'ctx'];

/**
 * 渲染普通输入态 surface：composer、可选 slash suggestion 和固定 status line。
 */
export function renderComposerSurface(
  composer: ComposerState,
  statusLine: StatusLineState | undefined,
  width: number,
  slashSuggestions: SlashSuggestionState | null,
  maxLines = Number.POSITIVE_INFINITY,
  tuiTheme?: TuiTheme,
  renderPreferences: RenderPreferences = DEFAULT_RENDER_PREFERENCES,
  conversationReference: RenderState['conversationReference'] = null,
  pendingMessage: RenderState['pendingMessage'] = null
): FooterLayout {
  const theme = resolveFooterTheme(tuiTheme);
  const normalizedMaxLines = normalizeLineLimit(maxLines);
  const statusLineText = renderStatusLineText(statusLine, width, theme, renderPreferences.statusLineSegments);
  const attachmentBudget = Math.max(0, normalizedMaxLines - 2);
  const pendingMessageLines = renderPendingMessageLines(pendingMessage, width, theme, Math.min(2, attachmentBudget));
  const referenceBudget = Math.max(0, attachmentBudget - pendingMessageLines.length);
  const referenceLines = renderConversationReferenceLines(conversationReference, width, theme).slice(0, referenceBudget);
  const contentBudget = Math.max(1, normalizedMaxLines - 1 - referenceLines.length - pendingMessageLines.length);
  const suggestionItemBudget = slashSuggestions ? Math.min(slashSuggestions.options.length, renderPreferences.slashSuggestionMaxVisible, Math.max(0, contentBudget - 3)) : 0;
  const suggestionSurface = slashSuggestions && suggestionItemBudget > 0
    ? renderSlashSuggestionLines(slashSuggestions, width, suggestionItemBudget, Math.max(0, contentBudget - 3), theme)
    : {lines: [], clickCandidates: []};
  const suggestionLines = suggestionSurface.lines;
  const composerBudget = Math.min(COMPOSER_MAX_VISIBLE_LINES, Math.max(1, contentBudget - suggestionLines.length));
  const composerTheme = resolveComposerTheme(statusLine, theme);
  const composerLayout = renderBoxedComposer(
    composer,
    width,
    composerBudget,
    statusLine?.model.kind === 'tuning' ? {...composerTheme, placeholder: MODEL_TUNING_PLACEHOLDER} : composerTheme
  );

  return {
    lines: [...referenceLines, ...pendingMessageLines, ...composerLayout.lines, ...suggestionLines, statusLineText],
    cursorRow: referenceLines.length + pendingMessageLines.length + composerLayout.cursorRow,
    cursorColumn: composerLayout.cursorColumn,
    showCursor: statusLine?.model.kind !== 'tuning',
    ...(suggestionSurface.clickCandidates.length > 0 ? {
      clickCandidates: suggestionSurface.clickCandidates.map((region) => ({
        ...region,
        rowStart: region.rowStart + referenceLines.length + pendingMessageLines.length + composerLayout.lines.length,
        rowEnd: region.rowEnd + referenceLines.length + pendingMessageLines.length + composerLayout.lines.length,
        target: {...region.target}
      }))
    } : {})
  };
}

/**
 * 渲染只读会话窗口的 footer 输入区：run 索引块直接贴状态行，不提供 composer 输入框，也不显示光标。
 */
export function renderSubagentViewSurface(
  statusLine: StatusLineState | undefined,
  width: number,
  viewIndexLines: string[],
  tuiTheme?: TuiTheme,
  renderPreferences: RenderPreferences = DEFAULT_RENDER_PREFERENCES
): FooterLayout {
  const theme = resolveFooterTheme(tuiTheme);
  const statusLineText = renderStatusLineText(statusLine, width, theme, renderPreferences.statusLineSegments);
  return {
    lines: [...viewIndexLines, statusLineText],
    cursorRow: viewIndexLines.length,
    cursorColumn: 0,
    showCursor: false
  };
}

/**
 * 将结构化状态栏压平成单行文本，并在加样式前按安全宽度裁剪。
 * visible 决定哪些可选 segment 参与拼接；裁剪顺序与左右对齐规则不受其影响。
 */
function renderStatusLineText(statusLine: StatusLineState | undefined, width: number, theme: FooterTheme, visible: StatusLineSegments): string {
  if (!statusLine) {
    return '';
  }

  const safeWidth = safeRenderWidth(width);
  const leftSegments = createLeftStatusSegments(statusLine, theme, visible);
  const rightSegments = createRightStatusSegments(statusLine, theme, visible);
  let leftOnlyFallback: string | null = null;

  // 宽度不足时按优先级逐段放弃展示信息，而不是把整行压成单色：
  // 模型、推理强度、运行状态与中断提示承载运行判断，始终保留。
  for (let dropCount = 0; dropCount <= STATUS_SEGMENT_DROP_ORDER.length; dropCount += 1) {
    const dropped = new Set<StatusSegmentKey>(STATUS_SEGMENT_DROP_ORDER.slice(0, dropCount));
    const left = joinStatusSegments(dropStatusSegments(leftSegments, dropped), theme);
    const right = joinStatusSegments(dropStatusSegments(rightSegments, dropped), theme);
    const leftWidth = displayWidth(left.rendered);
    const rightWidth = displayWidth(right.rendered);

    if (leftWidth === 0 && rightWidth > 0) {
      // 左侧全关时右栏独占一行，保持左对齐，避免输出以空格开头的状态行。
      return rightWidth <= safeWidth ? right.rendered : tokenText(theme, 'muted', clampPlainText(right.plain, width));
    }

    if (rightWidth > 0 && leftWidth + rightWidth + 1 <= safeWidth) {
      return `${left.rendered}${' '.repeat(safeWidth - leftWidth - rightWidth)}${right.rendered}`;
    }

    // 右栏一时放不下时先记住左栏，继续尝试丢弃低优先级段以恢复右栏运行状态。
    if (leftOnlyFallback === null && leftWidth > 0 && leftWidth <= safeWidth) {
      leftOnlyFallback = left.rendered;
    }
  }

  if (leftOnlyFallback !== null) {
    return leftOnlyFallback;
  }

  // 极端窄屏：只保留一个必要段并裁剪。已被 ui.statusLine 关闭的段不得因降级重新出现。
  const essential = statusLine.model.kind === 'tuning' || visible.model
    ? statusLine.model.label
    : visible.effort && statusLine.model.effort
      ? `effort ${statusLine.model.effort}`
      : '';

  if (essential !== '') {
    return tokenText(theme, 'accentStrong', ansi.bold(clampPlainText(essential, safeWidth)));
  }

  // 左侧必要段全被关闭：退回右侧裁剪，避免输出空行白占 footer 高度。
  const right = joinStatusSegments(rightSegments, theme);
  return tokenText(theme, 'muted', clampPlainText(right.plain, width));
}

function joinStatusSegments(segments: StatusSegment[], theme: FooterTheme): JoinedStatusText {
  const separator = ` ${STATUS_SEPARATOR} `;
  const renderedSeparator = ` ${tokenText(theme, 'frame', STATUS_SEPARATOR)} `;

  return {
    plain: segments.map((segment) => segment.plain).join(separator),
    rendered: segments.map((segment) => segment.rendered).join(renderedSeparator)
  };
}

/** 按语义身份过滤段；join 结果本身不再参与丢弃，因此 key 只作为占位。 */
function dropStatusSegments(segments: StatusSegment[], dropped: ReadonlySet<StatusSegmentKey>): StatusSegment[] {
  return dropped.size === 0 ? segments : segments.filter((segment) => !dropped.has(segment.key));
}
