/**
 * fullscreen `/effort` 的全宽贴底 footer surface。
 *
 * command 层只给出 applied/selected 两个下标与档位选项；这里负责渐变轨道、标签、
 * 说明行和鼠标预览区域，不读取配置或终端光标。
 */
import * as ansi from '../../terminal/ansi';
import {
  colorBackground,
  colorText,
  colorToRgb,
  mixRgb,
  resolveFooterTheme,
  tokenText,
  type FooterTheme
} from '../../render/colors';
import {displayWidth, safeRenderWidth} from '../../render/layout';
import {clampPlainText, padVisibleText} from '../../render/footer/text';
import {surfaceHint} from '../../render/footer/surface-hints';
import {clampIndex} from '../../render/footer/window';
import {truncateStyledLine} from '../overlay/line-slice';

import type {TuiTheme} from '../../config/theme-config';
import type {EffortCommandOption, EffortCommandSurface} from '../../types/command';
import type {FooterClickCandidate, FooterLayout} from '../../types/render';

const EFFORT_SURFACE_MIN_COLUMNS = 28;
const EFFORT_SURFACE_MIN_ROWS = 5;
const EFFORT_TRACK_MAX_WIDTH = 60;
const EFFORT_TRACK_PREFIX = '◂ ';
const EFFORT_TRACK_SUFFIX = ' ▸';

/**
 * 渲染 effort surface；低于最小宽高时退化为一行尺寸提示。
 *
 * `maxRows` 由 footer 预算传入，已经为 transcript 保留最小行数；surface 自身最多使用
 * 7 行，因此不会把 footer 撑满。
 */
export function renderFullscreenEffortSurface(
  surface: EffortCommandSurface,
  width: number,
  maxRows: number,
  tuiTheme: TuiTheme,
  mouseInteractionEnabled: boolean
): FooterLayout {
  const columns = Math.max(1, Math.floor(width));
  const safeWidth = Math.max(1, safeRenderWidth(columns));
  const theme = resolveFooterTheme(tuiTheme);
  const budget = Math.max(1, Math.floor(maxRows));

  if (columns < EFFORT_SURFACE_MIN_COLUMNS || budget < EFFORT_SURFACE_MIN_ROWS || surface.options.length === 0) {
    return tinyEffortSurface(safeWidth, theme);
  }

  const options = surface.options;
  const appliedIndex = clampIndex(surface.appliedIndex, options.length);
  const selectedIndex = clampIndex(surface.selectedIndex, options.length);
  const gutter = safeWidth >= 42 ? 2 : 1;
  const innerWidth = Math.max(1, safeWidth - gutter * 2);
  const padding = budget >= 7 ? 1 : 0;
  const trackWidth = Math.min(EFFORT_TRACK_MAX_WIDTH, Math.max(10, innerWidth - displayWidth(EFFORT_TRACK_PREFIX + EFFORT_TRACK_SUFFIX)));
  const positions = calculateTrackPositions(options.length, trackWidth);
  const titleRow = padding;
  const trackRow = titleRow + 1;
  const labelsRow = trackRow + 1;
  const rows: string[] = [];

  if (padding) rows.push('');
  rows.push(renderTitle(surface, options[appliedIndex], innerWidth, theme));
  rows.push(renderTrack(positions, selectedIndex, trackWidth, theme));
  const labels = renderLabels(options, positions, trackWidth, selectedIndex, theme, gutter, labelsRow);
  rows.push(labels.content);
  rows.push(tokenText(theme, 'muted', clampPlainText(options[selectedIndex].description, innerWidth)));
  rows.push(tokenText(theme, 'muted', clampPlainText(surfaceHint(surface), innerWidth)));
  if (padding) rows.push('');

  const clickCandidates = mouseInteractionEnabled
    ? [
        ...renderTrackCandidates(positions, trackWidth, trackRow, gutter),
        ...labels.candidates
      ]
    : undefined;

  return {
    lines: rows.map((row) => paintSurfaceRow(row, gutter, innerWidth, safeWidth, theme)),
    cursorRow: rows.length - 1,
    cursorColumn: 0,
    showCursor: false,
    ...(clickCandidates ? {clickCandidates} : {})
  };
}

/** 极小终端只保留一行提示；surface 不输出半截布局。 */
function tinyEffortSurface(width: number, theme: FooterTheme): FooterLayout {
  return {
    lines: [tokenText(theme, 'muted', clampPlainText('窗口太小 · Esc 取消', width))],
    cursorRow: 0,
    cursorColumn: 0,
    showCursor: false
  };
}

/** 标题左侧是命令/模型，右侧只显示已应用档位；宽度不足时只保留左侧。 */
function renderTitle(surface: EffortCommandSurface, applied: EffortCommandOption, width: number, theme: FooterTheme): string {
  const tag = `当前 ${applied.label}`;
  const rawTitle = width >= 38 ? `/effort · ${surface.modelLabel}` : '/effort';
  const tagWidth = displayWidth(tag);
  const title = displayWidth(rawTitle) + tagWidth + 2 <= width
    ? rawTitle
    : clampPlainText(rawTitle, Math.max(1, width - tagWidth - 2));
  const gap = width - displayWidth(title) - tagWidth;
  const renderedTitle = tokenText(theme, 'text', ansi.bold(title));

  return gap >= 2
    ? `${renderedTitle}${' '.repeat(gap)}${tokenText(theme, 'muted', tag)}`
    : renderedTitle;
}

/** 已走过轨道用 accent 渐变，未走过轨道使用 railOff；`◉` 永远表示当前预览 knob。 */
function renderTrack(positions: number[], selectedIndex: number, trackWidth: number, theme: FooterTheme): string {
  const knob = positions[selectedIndex] ?? 0;
  const start = colorToRgb(theme.colors.accentDeep);
  const end = colorToRgb(theme.colors.accentStrong);
  const chars = Array.from({length: trackWidth}, (_value, index) => {
    if (index === knob) {
      return ansi.bold(tokenText(theme, 'accentStrong', '◉'));
    }

    const stop = positions.includes(index);
    if (index < knob) {
      const color = mixRgb(start, end, index / Math.max(1, trackWidth - 1));
      return colorText({kind: 'rgb', value: color}, stop ? '●' : '━');
    }

    return stop ? tokenText(theme, 'railOff', '●') : ansi.dim(tokenText(theme, 'railOff', '─'));
  });

  return `${tokenText(theme, 'accent', EFFORT_TRACK_PREFIX)}${chars.join('')}${tokenText(theme, 'accent', EFFORT_TRACK_SUFFIX)}`;
}

/**
 * 标签行：全部标签放得下时完整显示，否则只显示当前预览档位。
 * 标签起点相对轨道，候选列再补上 gutter 与轨道前缀。
 */
function renderLabels(
  options: EffortCommandOption[],
  positions: number[],
  trackWidth: number,
  selectedIndex: number,
  theme: FooterTheme,
  gutter: number,
  row: number
): {content: string; candidates: FooterClickCandidate[]} {
  const labels = options.map((option, index) => ({
    index,
    label: option.label,
    start: Math.max(0, Math.min(trackWidth - displayWidth(option.label), (positions[index] ?? 0) - Math.floor(displayWidth(option.label) / 2)))
  }));
  const allVisible = labels.every((item, index) => index === 0
    || item.start > labels[index - 1].start + displayWidth(labels[index - 1].label));
  const visible = allVisible ? labels : [labels[selectedIndex]];
  const parts = [`${' '.repeat(displayWidth(EFFORT_TRACK_PREFIX))}`];
  const candidates: FooterClickCandidate[] = [];
  let cursor = 0;

  for (const item of visible) {
    parts.push(' '.repeat(Math.max(0, item.start - cursor)));
    parts.push(item.index === selectedIndex
      ? ansi.bold(tokenText(theme, 'accentStrong', item.label))
      : ansi.dim(item.label));
    cursor = item.start + displayWidth(item.label);
    candidates.push({
      target: {kind: 'command_effort_index', index: item.index},
      rowStart: row,
      rowEnd: row,
      columnStart: 1 + gutter + displayWidth(EFFORT_TRACK_PREFIX) + item.start,
      columnEnd: 1 + gutter + displayWidth(EFFORT_TRACK_PREFIX) + item.start + displayWidth(item.label) - 1
    });
  }

  return {content: parts.join(''), candidates};
}

/** 轨道按档位中点切段；每一段都能把预览 knob 移到对应档位。 */
function renderTrackCandidates(positions: number[], trackWidth: number, row: number, gutter: number): FooterClickCandidate[] {
  const candidates: FooterClickCandidate[] = [];
  let left = 0;

  positions.forEach((stop, index) => {
    const right = index + 1 === positions.length
      ? trackWidth
      : Math.floor((stop + positions[index + 1]) / 2) + 1;

    if (right > left) {
      candidates.push({
        target: {kind: 'command_effort_index', index},
        rowStart: row,
        rowEnd: row,
        columnStart: 1 + gutter + displayWidth(EFFORT_TRACK_PREFIX) + left,
        columnEnd: 1 + gutter + displayWidth(EFFORT_TRACK_PREFIX) + right - 1
      });
      left = right;
    }
  });

  return candidates;
}

/** 档位均匀投影到轨道列；单档位放在中点。 */
function calculateTrackPositions(count: number, trackWidth: number): number[] {
  if (count <= 1) {
    return [Math.floor(trackWidth / 2)];
  }

  return Array.from({length: count}, (_value, index) => Math.round(index * (trackWidth - 1) / (count - 1)));
}

/** 用主题 code background 铺满整行，并保留左右 gutter。 */
function paintSurfaceRow(content: string, gutter: number, innerWidth: number, safeWidth: number, theme: FooterTheme): string {
  const clipped = displayWidth(content) > innerWidth ? truncateStyledLine(content, innerWidth) : content;
  const gutterCell = colorBackground(theme.colors.codeBackground, ' '.repeat(gutter));
  const inner = colorBackground(theme.colors.codeBackground, padVisibleText(clipped, innerWidth));
  const line = `${gutterCell}${inner}${gutterCell}`;

  return displayWidth(line) > safeWidth ? truncateStyledLine(line, safeWidth) : line;
}
