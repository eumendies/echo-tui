import {DEFAULT_RENDER_PREFERENCES} from '../../config/app-settings-config';
import {resolveFooterTheme} from '../../render/colors';
import {renderBoxedComposer, renderConversationReferenceLines, renderPendingMessageLines, renderSlashSuggestionLines, resolveComposerTheme} from '../../render/footer/composer-parts';
import {offsetCandidates} from '../../render/footer-layout-utils';
import {attachStatusLineActivity} from '../../render/footer/status-line-segments';
import {renderSubagentViewPresentation} from '../../render/subagent-renderer';
import {renderFullscreenStatusLine} from './status-line';

import type {PointerRegion} from '../../types/pointer';
import type {FooterLayout, FullscreenRenderState} from '../../types/render';

const COMPOSER_MAX_VISIBLE_LINES = 8;
const MODEL_TUNING_PLACEHOLDER = 'Tab 切换字段 · ←/→ 调整 · Enter 应用 · Esc 取消';

export type FullscreenComposerSurface = FooterLayout & {
  composerTopRow?: number; // 输入框首行，含前置引用与排队提示的偏移；只读视图没有输入框。
  regions: PointerRegion[]; // 自绘控件区域，行相对本 surface；命令候选仍由既有流程绑定 owner。
};

/** 组合全屏编辑区或只读子 Agent 状态栏；maxRows 已扣除帧的首行槽位。 */
export function renderFullscreenComposerSurface(state: FullscreenRenderState, maxRows: number, pickerOpen: boolean): FullscreenComposerSurface {
  const width = state.width || 80;
  const theme = resolveFooterTheme(state.theme);
  const preferences = state.renderPreferences ?? DEFAULT_RENDER_PREFERENCES;
  const view = state.subagentView ? renderSubagentViewPresentation(state.subagentView, state.statusLine, width, state.theme) : null;
  const status = attachStatusLineActivity(view?.statusLine ?? state.statusLine, state.pending, state.working);
  const maxLines = Math.max(1, maxRows);
  const readOnly = status?.mode === 'subagent_view';
  // 保持只读视图原有预算：索引之外给状态栏与会话窗口各留一行。
  const viewIndexLines = readOnly ? (view?.indexLines ?? []).slice(0, Math.max(0, maxRows - 2)) : [];
  const tuning = status?.model.kind === 'tuning';
  let composerTopRow: number | undefined;
  let cursorRow = viewIndexLines.length;
  let cursorColumn = 0;
  let clickCandidates: FooterLayout['clickCandidates'];
  let lines = viewIndexLines;

  if (!readOnly) {
    const attachmentBudget = Math.max(0, maxLines - 2);
    const pendingLines = renderPendingMessageLines(state.pendingMessage, width, theme, Math.min(2, attachmentBudget));
    const referenceLines = renderConversationReferenceLines(state.conversationReference, width, theme)
      .slice(0, attachmentBudget - pendingLines.length);
    composerTopRow = referenceLines.length + pendingLines.length;

    const contentBudget = Math.max(1, maxLines - 1 - composerTopRow);
    const suggestionBudget = Math.max(0, contentBudget - 3);
    const suggestionItemBudget = Math.min(preferences.slashSuggestionMaxVisible, suggestionBudget);
    const suggestions = state.slashSuggestions && suggestionItemBudget > 0
      ? renderSlashSuggestionLines(state.slashSuggestions, width, suggestionItemBudget, suggestionBudget, theme)
      : {lines: [], clickCandidates: []};
    const composerTheme = resolveComposerTheme(status, theme);
    const composer = renderBoxedComposer(
      state.composer,
      width,
      Math.min(COMPOSER_MAX_VISIBLE_LINES, Math.max(1, contentBudget - suggestions.lines.length)),
      tuning ? {...composerTheme, placeholder: MODEL_TUNING_PLACEHOLDER} : composerTheme
    );
    lines = [...referenceLines, ...pendingLines, ...composer.lines, ...suggestions.lines];
    cursorRow = composerTopRow + composer.cursorRow;
    cursorColumn = composer.cursorColumn;
    clickCandidates = offsetCandidates(suggestions.clickCandidates, composerTopRow + composer.lines.length);
  }

  const statusRow = lines.length;
  const statusLine = renderFullscreenStatusLine(status, width, theme, preferences.statusLineSegments, {
    hoveredRegionId: state.hoveredRegionId,
    mouseInteractionEnabled: state.mouseInteractionEnabled === true && !readOnly,
    pickerOpen,
    fits: statusRow < maxRows
  });

  return {
    lines: [...lines, statusLine.line],
    cursorRow,
    cursorColumn,
    showCursor: !readOnly && !tuning,
    composerTopRow,
    clickCandidates,
    regions: offsetCandidates(statusLine.regions, statusRow) ?? []
  };
}
