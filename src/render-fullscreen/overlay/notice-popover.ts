/**
 * 瞬时通知卡片：贴住会话窗口右下角，只覆盖显示，不参与输入与指针。
 *
 * 与 status line 菜单不同，卡片只占右侧列区间：左侧会话行由帧层按显示列截断后保留。
 * 空间不足时先丢上下内边距、再丢说明行、最后按行截断正文，主行文本永远优先。
 */
import * as ansi from '../../terminal/ansi';
import {colorBackground, resolveFooterTheme, tokenText, type FooterTheme} from '../../render/colors';
import {displayWidth, safeRenderWidth, wrapTextToWidth} from '../../render/layout';
import {sanitizeTerminalText} from '../../terminal/control-chars';
import {clampPlainText, padVisibleText} from '../../render/footer/text';

import type {NoticeLevel} from '../../types/notice';
import type {FullscreenRenderState} from '../../types/render';
import type {NoticePopoverSnapshot} from '../../types/fullscreen-popover';
import type {FullscreenOverlay} from '../frame-layout';

export type NoticePopoverRender = {
  overlay: FullscreenOverlay; // 瞬态浮层矩形：右下角卡片。
};

const MAX_CARD_WIDTH = 44;
// 卡片至少要放得下竖条、图标列和几个正文字符，否则只能整块省略。
const MIN_CARD_WIDTH = 8;
const MAX_TITLE_ROWS = 2;
const MAX_DETAIL_ROWS = 3;

const LEVEL_STYLE: Record<NoticeLevel, {icon: string; token: keyof FooterTheme['colors']}> = {
  success: {icon: '✓', token: 'success'},
  info: {icon: '●', token: 'accent'},
  warning: {icon: '!', token: 'warning'},
  error: {icon: '✕', token: 'danger'}
};

/**
 * 生成通知卡片；没有可用会话窗口行或宽度不足时返回 null。
 * `columnStart` 由安全渲染宽度反推，保证卡片右边界与其它整行渲染对齐。
 */
export function renderNoticePopover(options: {
  state: Pick<FullscreenRenderState, 'theme' | 'width'>; // 只读主题与终端宽度。
  snapshot: NoticePopoverSnapshot; // 仲裁选定的通知内容。
  windowRows: number; // 会话窗口行数，卡片的垂直预算。
}): NoticePopoverRender | null {
  // 行数与宽度都由帧布局给出（`windowRows` 已钳到非负、`width` 来自终端尺寸），这里不做二次归一化。
  const windowRows = options.windowRows;
  const safeWidth = safeRenderWidth(options.state.width);
  const cardWidth = Math.min(MAX_CARD_WIDTH, safeWidth);

  if (windowRows <= 0 || cardWidth < MIN_CARD_WIDTH) {
    return null;
  }

  const theme = resolveFooterTheme(options.state.theme);
  const style = LEVEL_STYLE[options.snapshot.level];
  const background = theme.colors.codeBackground;
  const bar = displayWidth(theme.focusBar) > 0 ? theme.focusBar : '▌';
  // 图标列宽按图标自身宽度推导，不同等级的图标不会让正文起点错位。
  const iconWidth = displayWidth(style.icon) + 1;
  const indent = displayWidth(bar) + 1 + iconWidth;
  const bodyWidth = cardWidth - indent;
  const blankIcon = ' '.repeat(iconWidth);

  // 主题竖条异常宽时正文列会被挤成 0；此时宁可整块省略也不输出错行。
  if (bodyWidth < 1) {
    return null;
  }

  // 一帧的顶级合成只做整行替换或左侧截断，因此每行都要自行补齐到卡片宽度。
  const paint = (prefix: string, content: string): string =>
    colorBackground(background, padVisibleText(`${prefix}${content}`, cardWidth));
  const blankRow = (): string => colorBackground(background, ' '.repeat(cardWidth));
  const barCell = `${tokenText(theme, style.token, bar)} `;
  const titleRows = clampRows(
    wrapTextToWidth(sanitizeTerminalText(options.snapshot.text), bodyWidth),
    Math.min(MAX_TITLE_ROWS, windowRows),
    bodyWidth
  );
  const detailText = options.snapshot.detail ? sanitizeTerminalText(options.snapshot.detail) : '';
  const detailBudget = Math.max(0, Math.min(MAX_DETAIL_ROWS, windowRows - titleRows.length));
  const detailRows = detailText !== '' && detailBudget > 0
    ? clampRows(wrapTextToWidth(detailText, bodyWidth), detailBudget, bodyWidth)
    : [];
  // 内边距只在正文排好后还有余量时出现：矮窗口优先保住文本，而不是先留白。
  const hasPadding = titleRows.length + detailRows.length + 2 <= windowRows;
  const lines: string[] = [];

  if (hasPadding) lines.push(blankRow());
  titleRows.forEach((row, index) => {
    const icon = index === 0 ? `${tokenText(theme, style.token, style.icon)} ` : blankIcon;
    lines.push(paint(barCell, `${icon}${ansi.bold(tokenText(theme, 'text', row))}`));
  });
  detailRows.forEach((row) => {
    lines.push(paint(barCell, `${blankIcon}${tokenText(theme, 'muted', row)}`));
  });
  if (hasPadding) lines.push(blankRow());

  return {
    overlay: {
      topRow: windowRows - lines.length,
      columnStart: safeWidth - cardWidth + 1,
      lines,
      // 通知只覆盖显示：不接管焦点（选区与视口滚轮照常可用），也不压暗会话。
      takesFocus: false,
      dimsTranscript: false
    }
  };
}

/** 折行结果超过行预算时，用省略号标记被截断的最后一行。 */
function clampRows(rows: string[], maxRows: number, width: number): string[] {
  if (maxRows <= 0) {
    return [];
  }

  if (rows.length <= maxRows) {
    return rows;
  }

  // clampPlainText 自行预留一列省略号；这里传入的是卡片内的精确可见列，因此 +1。
  return rows.slice(0, maxRows).map((row, index) => index === maxRows - 1 ? clampPlainText(`${row}…`, width + 1) : row);
}
