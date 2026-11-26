/**
 * status line 的模型与推理强度选择器：用通栏布局贴住输入区。
 */
import * as ansi from '../../terminal/ansi';
import { colorBackground, colorToRgb, mixRgb, renderFocusBar, resolveFooterTheme, tokenText, type ThemeColor } from '../../render/colors';
import { collapseToSingleLine, displayWidth, safeRenderWidth } from '../../render/layout';
import { sanitizeTerminalText } from '../../terminal/control-chars';
import { clampPlainText, padVisibleText } from '../../render/footer/text';
import { createPointerRegionKey } from '../../render/pointer-frame';

import type { PointerRegion } from '../../types/pointer';
import type { RenderState } from '../../types/render';
import type { StatusLinePopoverSnapshot } from '../../types/fullscreen-popover';
import type { FullscreenOverlay } from '../frame-layout';

export type StatusLinePopoverRender = {
  overlay: FullscreenOverlay; // 浮层矩形。
  regions: PointerRegion[]; // 点击区域仍是遮罩在前、菜单项在后；溢出时另加滚轮区域。
};

const PROVIDER_GAP = 3;
const MAX_POPOVER_ROWS = 12;

/**
 * 从输入区上沿向上铺开通栏，列表容量仍按会话窗口高度计算。
 * 空间不足时优先保留键盘焦点，内边距、标题留白与 provider 列可降级。
 */
export function renderStatusLinePopover(options: {
  state: Pick<RenderState, 'theme' | 'width' | 'hoveredRegionId' | 'mouseInteractionEnabled'>; // 只读终端宽度、主题和鼠标渲染态。
  snapshot: StatusLinePopoverSnapshot; // 仲裁选定的一份菜单快照。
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
  const isModel = popover.menu === 'model';
  const title = isModel ? '选择模型' : '推理强度';
  const items = popover.items.map(({label, provider}) => ({
    label: collapseToSingleLine(sanitizeTerminalText(label)),
    provider: provider ? collapseToSingleLine(sanitizeTerminalText(provider)) : ''
  }));
  const showProviders = isModel && boxWidth >= 44;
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
  const hasRemainingHint = items.length > optionCapacity && optionCapacity > 1;
  const visibleRows = Math.min(items.length, optionCapacity - Number(hasRemainingHint));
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
    // 同一行先保全模型名，再把剩余列给右对齐的 provider；长模型名不挤压其它行。
    const providerBudget = innerWidth - markerWidth - displayWidth(label) - PROVIDER_GAP;
    const provider = showProviders && providerBudget > 0 ? clampPlainText(item.provider, providerBudget + 1) : '';
    const inner = provider
      ? `${padVisibleText(`${marker}${styledLabel}`, innerWidth - displayWidth(provider))}${tokenText(theme, selected ? 'text' : 'muted', provider)}`
      : `${marker}${styledLabel}`;

    if (selected) {
      lines.push(paintRow(inner, theme.colors.selectionBackground));
      return;
    }
    lines.push(paintRow(inner, hovered ? hoverBackground : background));
  });

  if (hasRemainingHint) {
    const remaining = items.length - visibleItems.length;
    lines.push(paintRow(tokenText(theme, 'muted', clampPlainText(`还有 ${remaining} 项`, innerWidth + 1))));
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

  return {overlay: {kind: 'blocking', topRow, lines}, regions};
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
