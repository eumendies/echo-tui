/**
 * status line 浮层族的通用列表渲染器：用通栏布局贴住输入区。
 *
 * 模型、推理强度与会话切换共用同一份实现；标题、右栏信息与「当前」徽标由快照给出，
 * 渲染器不感知菜单语义。
 */
import * as ansi from '../../terminal/ansi';
import { colorBackground, colorToRgb, mixRgb, renderFocusBar, resolveFooterTheme, tokenText, type ThemeColor } from '../../render/colors';
import { collapseToSingleLine, displayWidth, safeRenderWidth } from '../../render/layout';
import { sanitizeTerminalText } from '../../terminal/control-chars';
import { clampPlainText, padVisibleText } from '../../render/footer/text';
import { createPointerRegionKey } from '../../render/pointer-frame';

import type { PointerRegion } from '../../types/pointer';
import type { FullscreenRenderState } from '../../types/render';
import type { ListPopoverSnapshot } from '../../types/fullscreen-popover';
import type { FullscreenOverlay } from '../frame-layout';

export type StatusLinePopoverRender = {
  overlay: FullscreenOverlay; // 浮层矩形。
  regions: PointerRegion[]; // 点击区域仍是遮罩在前、菜单项在后；溢出时另加滚轮区域。
};

const PROVIDER_GAP = 3;
const BADGE_GAP = 2;
const MAX_POPOVER_ROWS = 12;

/**
 * 从输入区上沿向上铺开通栏，列表容量仍按会话窗口高度计算。
 * 空间不足时优先保留键盘焦点，内边距、标题留白与 provider 列可降级。
 */
export function renderStatusLinePopover(options: {
  state: Pick<FullscreenRenderState, 'theme' | 'width' | 'hoveredRegionId' | 'mouseInteractionEnabled'>; // 只读终端宽度、主题和鼠标渲染态。
  snapshot: ListPopoverSnapshot; // 仲裁选定的一份列表快照。
  owner: string; // 命中区域所属的输入消费者。
  rows: number; // 屏幕总行数，用于遮罩命中。
  windowRows: number; // 会话窗口高度，用于维持列表容量。
  anchorRow: number; // 屏幕内 0-based 锚点，浮层不覆盖此行。
}): StatusLinePopoverRender | null {
  const {snapshot: popover, owner} = options;
  if (popover.items.length === 0 || options.windowRows <= 0) {
    return null;
  }

  const theme = resolveFooterTheme(options.state.theme);
  const width = Math.max(1, options.state.width);
  const boxWidth = safeRenderWidth(width);
  const title = collapseToSingleLine(sanitizeTerminalText(popover.title));
  const items = popover.items.map(({label, meta, badge}) => ({
    label: collapseToSingleLine(sanitizeTerminalText(label)),
    meta: meta ? collapseToSingleLine(sanitizeTerminalText(meta)) : '',
    badge: badge ? collapseToSingleLine(sanitizeTerminalText(badge)) : ''
  }));
  // 右栏信息（provider / 更新时间）只在够宽时出现，窄卡片优先保全主文本。
  const showMeta = boxWidth >= 44;
  const gutter = boxWidth >= 18 ? '  ' : boxWidth >= 8 ? ' ' : '';
  const innerWidth = boxWidth - 2 * gutter.length;
  // 焦点行与普通行占用同样的前缀列；极窄时留至少一列给选项文本。
  const barWidth = displayWidth(theme.focusBar);
  const markerWidth = barWidth > 0 && innerWidth >= Math.max(4, barWidth + 2) ? barWidth + 1 : 0;
  const blankMarker = ' '.repeat(markerWidth);
  // 复用主题的局部底色；悬停向正文色略微靠拢，深浅主题都比选中带克制。
  const background = theme.colors.codeBackground;
  const hoverBackground: ThemeColor = {
    kind: 'rgb', value: mixRgb(colorToRgb(background), colorToRgb(theme.colors.text), 0.10)
  };
  const paintRow = (content: string, fill = background) => fill === background
    ? colorBackground(background, `${gutter}${padVisibleText(content, innerWidth)}${gutter}`)
    : `${colorBackground(background, gutter)}${colorBackground(fill, padVisibleText(content, innerWidth))}${colorBackground(background, gutter)}`;
  const selectedIndex = Math.max(0, Math.min(popover.selectedIndex, popover.items.length - 1));
  const reserve = options.windowRows >= 7 ? 2 : 0;
  const capacity = Math.min(options.windowRows - reserve, MAX_POPOVER_ROWS);
  const hasHeader = innerWidth >= 12 && (capacity >= 5 || items.length < capacity);
  const hasPadding = hasHeader && capacity >= 8;
  const optionCapacity = capacity - Number(hasHeader) - (hasPadding ? 3 : 0);
  // 列表溢出时底部换成一整行可见区间，替代只报剩余数量的旧提示。
  const hasRange = items.length > optionCapacity && optionCapacity > 1;
  const visibleRows = Math.min(items.length, optionCapacity - Number(hasRange));
  const start = Math.min(Math.max(0, selectedIndex - visibleRows + 1), Math.max(0, popover.items.length - visibleRows));
  const visibleItems = items.slice(start, start + visibleRows);
  const hoveredIndex = hoveredPopoverIndex(options.state.hoveredRegionId, owner, start, visibleRows);
  const lines: string[] = [];

  if (hasPadding) lines.push(paintRow(''));
  if (hasHeader) {
    const label = padVisibleText(ansi.bold(tokenText(theme, 'text', title)), innerWidth - 3);
    lines.push(paintRow(`${label}${tokenText(theme, 'muted', 'Esc')}`));
  }
  if (hasPadding) lines.push(paintRow(''));
  const firstItemOffset = lines.length;

  visibleItems.forEach((item, index) => {
    const itemIndex = start + index;
    const selected = itemIndex === selectedIndex;
    const hovered = itemIndex === hoveredIndex;
    const marker = selected && markerWidth > 0 ? `${renderFocusBar(theme)} ` : blankMarker;
    // clampPlainText 自行预留一列；这里计算的是卡片内已扣过终端末列的预算。
    const label = clampPlainText(item.label, innerWidth - markerWidth + 1);
    const labelToken = selected ? 'white' : 'text';
    const styledLabel = tokenText(theme, labelToken, selected ? ansi.bold(label) : label);
    // 同一行先保全主文本，再把剩余列给右对齐的徽标与次要信息；长标题不挤压其它行。
    const badgeWidth = item.badge ? displayWidth(item.badge) + BADGE_GAP : 0;
    const metaBudget = innerWidth - markerWidth - displayWidth(label) - PROVIDER_GAP - badgeWidth;
    const meta = showMeta && metaBudget > 0 ? clampPlainText(item.meta, metaBudget + 1) : '';
    const tailWidth = badgeWidth + (meta ? displayWidth(meta) : 0);
    const inner = tailWidth > 0
      ? `${padVisibleText(`${marker}${styledLabel}`, Math.max(1, innerWidth - tailWidth))}${item.badge ? `${tokenText(theme, 'success', item.badge)}${' '.repeat(BADGE_GAP)}` : ''}${meta ? tokenText(theme, selected ? 'text' : 'muted', meta) : ''}`
      : `${marker}${styledLabel}`;

    if (selected) {
      lines.push(paintRow(inner, theme.colors.selectionBackground));
      return;
    }
    lines.push(paintRow(inner, hovered ? hoverBackground : background));
  });

  if (hasRange) {
    const range = `${start + 1}–${start + visibleItems.length} / ${items.length}`;
    lines.push(paintRow(tokenText(theme, 'muted', clampPlainText(range, innerWidth + 1))));
  }
  if (hasPadding) lines.push(paintRow(''));

  const topRow = options.anchorRow - lines.length;
  const regions: PointerRegion[] = [{
    kind: 'click',
    space: 'screen',
    owner,
    target: {kind: 'popover', action: 'dismiss'},
    rowStart: 1,
    rowEnd: Math.max(1, options.rows),
    columnStart: 1,
    columnEnd: width
  }];

  visibleItems.forEach((_item, index) => {
    const row = topRow + firstItemOffset + index + 1;
    regions.push({
      kind: 'click',
      space: 'screen',
      owner,
      target: {kind: 'popover', action: 'select', index: start + index},
      rowStart: row,
      rowEnd: row,
      columnStart: 1,
      columnEnd: boxWidth,
      hover: 'highlight'
    });
  });

  // 滚轮使用整个浮层矩形，不依赖鼠标是否正好压着某个选项。
  if (options.state.mouseInteractionEnabled && visibleRows < items.length) {
    regions.push({
      kind: 'wheel',
      space: 'screen',
      owner,
      target: {pane: 'popover'},
      rowStart: topRow + 1,
      rowEnd: options.anchorRow,
      columnStart: 1,
      columnEnd: boxWidth
    });
  }

  // 通栏接管：卡片补齐到安全渲染宽度，从第 1 列起整行覆盖，并压暗会话。
  return {
    overlay: {topRow, columnStart: 1, lines, takesFocus: true, dimsTranscript: true},
    regions
  };
}

/** 当前被 hover 的菜单项绝对下标；未命中菜单项时返回 -1。 */
function hoveredPopoverIndex(hovered: string | undefined, owner: string, start: number, count: number): number {
  if (!hovered) {
    return -1;
  }

  for (let offset = 0; offset < count; offset += 1) {
    const index = start + offset;
    const key = createPointerRegionKey({
      owner,
      kind: 'click',
      target: {kind: 'popover', action: 'select', index}
    });
    if (key === hovered) {
      return index;
    }
  }

  return -1;
}
