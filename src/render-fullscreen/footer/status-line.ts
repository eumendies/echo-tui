import * as ansi from '../../terminal/ansi';
import {displayWidth, safeRenderWidth} from '../../render/layout';
import {tokenText, type FooterTheme} from '../../render/colors';
import {clampPlainText} from '../../render/footer/text';
import {createPointerRegionKey} from '../../render/pointer-frame';
import {createLeftStatusSegments, createRightStatusSegments, type StatusSegment, type StatusSegmentKey} from '../../render/footer/status-line-segments';

import type {StatusLineSegments} from '../../config/app-settings-config';
import type {PointerClickTarget, PointerRegion} from '../../types/pointer';
import type {StatusLineState} from '../../types/render';

type StatusLineSegmentSpan = {
  key: StatusSegmentKey; // 段的语义身份，分隔符不属于任何段。
  columnStart: number; // 1-based 起始显示列，含端点。
  columnEnd: number; // 1-based 结束显示列，含端点。
};

type StatusLineOptions = {
  mouseInteractionEnabled: boolean; // 关闭时既不产出可点区域，也不响应 hover。
  hoveredRegionId?: string; // 当前帧用于决定字色的区域身份。
  pickerOpen: boolean; // 浮层接管焦点时降低模型相关段的强调色。
  fits: boolean; // 极小终端裁去输入区上沿时，仅保留状态行展示。
};

const STATUS_SEPARATOR = '│';
const STATUS_LINE_TARGETS = {
  model: {kind: 'composer', control: 'model'},
  effort: {kind: 'composer', control: 'effort'},
  // `ctx` 段是 context 用量卡的入口，会话标题段是会话切换浮层的入口；
  // 区域与模型段共用同一条鼠标门控。
  ctx: {kind: 'composer', control: 'context'},
  title: {kind: 'composer', control: 'session'},
  // 目录段是目录浏览浮层的入口；只给主会话，`/btw` 视图见下方 controls 过滤。
  dir: {kind: 'composer', control: 'dir'}
} as const satisfies Partial<Record<StatusSegmentKey, PointerClickTarget>>;
const STATUS_LINE_OWNER = 'composer';
const STATUS_LINE_CONTROLS = Object.entries(STATUS_LINE_TARGETS).map(([key, target]) => ({
  key: key as keyof typeof STATUS_LINE_TARGETS,
  target,
  regionId: createPointerRegionKey({kind: 'click', owner: STATUS_LINE_OWNER, target})
}));

type FooterRegion = PointerRegion & {space: 'footer'};

/** 状态栏在自身行（局部坐标 0）同时返回显示文本与命中区域；调用方只负责放置。 */
export function renderFullscreenStatusLine(
  statusLine: StatusLineState | undefined,
  width: number,
  theme: FooterTheme,
  visible: StatusLineSegments,
  options: StatusLineOptions
): {line: string; regions: FooterRegion[]} {
  const mouseEnabled = options.mouseInteractionEnabled && Boolean(statusLine);
  // `/btw` 视图复用同一份 status line 投影，但切换目录会迁移主会话 journal 并整屏重建，
  // 与旁路会话的隔离语义冲突，因此该视图不提供目录段入口（也不产生 hover 高亮）。
  const controls = statusLine?.mode === 'btw'
    ? STATUS_LINE_CONTROLS.filter((control) => control.key !== 'dir')
    : STATUS_LINE_CONTROLS;
  const highlight = mouseEnabled && !options.pickerOpen
    ? controls.find((control) => control.regionId === options.hoveredRegionId)?.key
    : undefined;
  const {line, spans} = renderStatusLineText(statusLine, width, theme, visible, highlight, options.pickerOpen);
  const regions: FooterRegion[] = [];
  if (mouseEnabled && options.fits) {
    for (const {key, columnStart, columnEnd} of spans) {
      const control = controls.find((entry) => entry.key === key);
      if (!control || columnEnd < columnStart) continue;
      regions.push({
        kind: 'click',
        space: 'footer',
        owner: STATUS_LINE_OWNER,
        target: control.target,
        rowStart: 0,
        rowEnd: 0,
        columnStart,
        columnEnd,
        hover: 'highlight'
      });
    }
  }
  return {line, regions};
}

/** 已拼接的文本与各段的可见列区间；区间用于让 status line 变成可交互控件。 */
type JoinedStatusText = {
  plain: string; // 未加样式的可见文本。
  rendered: string; // 已应用主题样式的可见文本。
  spans: StatusLineSegmentSpan[]; // 各段的 1-based 列区间，含端点。
};

// 宽度不足时依次放弃的展示段：模型、推理强度、运行状态与中断提示永不丢弃。
// 两个浮层入口排在最后：`ctx` 是信息入口，会话标题段是导航入口，
// 宁可先收起目录与速率，也不让可点控制在 agent loop 期间无声消失。
const STATUS_SEGMENT_DROP_ORDER: readonly StatusSegmentKey[] = ['rate', 'approval', 'dir', 'ctx', 'title'];

/**
 * 将结构化状态栏压平成单行文本，并在加样式前按安全宽度裁剪。
 * visible 决定可选段；全屏的悬停字色与退焦配色不改变裁剪与列区间。
 */
function renderStatusLineText(
  statusLine: StatusLineState | undefined,
  width: number,
  theme: FooterTheme,
  visible: StatusLineSegments,
  highlight: StatusSegmentKey | undefined,
  pickerOpen: boolean
): {line: string; spans: StatusLineSegmentSpan[]} {
  if (!statusLine) {
    return {line: '', spans: []};
  }

  const safeWidth = safeRenderWidth(width);
  /** hover 只换字色：model 段保持自身粗体，其余段整段转白；`ctx` 位于右栏，同样适用。 */
  const highlightSegment = (segment: StatusSegment): StatusSegment => {
    if (segment.key !== highlight) {
      return segment;
    }

    const text = segment.key === 'model' ? ansi.bold(segment.plain) : segment.plain;
    return {...segment, rendered: tokenText(theme, 'white', text)};
  };
  const leftSegments = createLeftStatusSegments(statusLine, theme, visible).map((segment) =>
    pickerOpen && (segment.key === 'model' || segment.key === 'effort' || segment.key === 'title')
      ? {...segment, rendered: tokenText(theme, 'muted', segment.plain)}
      : highlightSegment(segment));
  const rightSegments = createRightStatusSegments(statusLine, theme, visible).map(highlightSegment);
  let leftOnlyFallback: JoinedStatusText | null = null;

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
      return rightWidth <= safeWidth
        ? {line: right.rendered, spans: right.spans}
        : {line: tokenText(theme, 'muted', clampPlainText(right.plain, width)), spans: clipSpans(right.spans, safeWidth)};
    }

    if (rightWidth > 0 && leftWidth + rightWidth + 1 <= safeWidth) {
      const gap = safeWidth - leftWidth - rightWidth;
      return {
        line: `${left.rendered}${' '.repeat(gap)}${right.rendered}`,
        spans: [...left.spans, ...shiftSpans(right.spans, leftWidth + gap)]
      };
    }

    // 右栏一时放不下时先记住左栏，继续尝试丢弃低优先级段以恢复右栏运行状态。
    // 左栏已落在安全宽度内，各段区间必然整段可见，不需要再裁剪。
    if (leftOnlyFallback === null && leftWidth > 0 && leftWidth <= safeWidth) {
      leftOnlyFallback = left;
    }
  }

  if (leftOnlyFallback !== null) {
    return {line: leftOnlyFallback.rendered, spans: leftOnlyFallback.spans};
  }

  // 极端窄屏：只保留一个必要段并裁剪。已被 ui.statusLine 关闭的段不得因降级重新出现。
  // 段身份与文本一并产出，开关只判断一次，标签为空串时同样退回右侧兜底。
  const essential: {key: StatusSegmentKey; text: string} | null = visible.model
    ? {key: 'model', text: statusLine.model.label}
    : visible.effort && statusLine.model.effort
      ? {key: 'effort', text: `effort ${statusLine.model.effort}`}
      : null;

  if (essential !== null && essential.text !== '') {
    const text = clampPlainText(essential.text, safeWidth);
    return {
      line: pickerOpen
        ? tokenText(theme, 'muted', text)
        : tokenText(theme, essential.key === highlight ? 'white' : 'accentStrong', ansi.bold(text)),
      spans: [{key: essential.key, columnStart: 1, columnEnd: Math.max(1, displayWidth(text))}]
    };
  }

  // 左侧必要段全被关闭：退回右侧裁剪，避免输出空行白占 footer 高度。
  const right = joinStatusSegments(rightSegments, theme);
  return {line: tokenText(theme, 'muted', clampPlainText(right.plain, width)), spans: clipSpans(right.spans, safeWidth)};
}

/** 按显示列记录各段的可交互范围，不包含分隔符。 */
function joinStatusSegments(segments: StatusSegment[], theme: FooterTheme): JoinedStatusText {
  const separator = ` ${STATUS_SEPARATOR} `;
  const renderedSeparator = ` ${tokenText(theme, 'frame', STATUS_SEPARATOR)} `;
  const plainParts: string[] = [];
  const renderedParts: string[] = [];
  const spans: StatusLineSegmentSpan[] = [];
  let column = 1;

  segments.forEach((segment, index) => {
    if (index > 0) {
      plainParts.push(separator);
      renderedParts.push(renderedSeparator);
      column += separator.length;
    }

    const width = displayWidth(segment.plain);
    spans.push({key: segment.key, columnStart: column, columnEnd: column + width - 1});
    plainParts.push(segment.plain);
    renderedParts.push(segment.rendered);
    column += width;
  });

  return {
    plain: plainParts.join(''),
    rendered: renderedParts.join(''),
    spans
  };
}

/** 平移段区间，用于把右栏段对齐到拼好的整行。 */
function shiftSpans(spans: StatusLineSegmentSpan[], offset: number): StatusLineSegmentSpan[] {
  return spans.map((span) => ({...span, columnStart: span.columnStart + offset, columnEnd: span.columnEnd + offset}));
}

/** 裁掉超出可见宽度的段尾部；被裁剪的段只剩前缀，仍可命中。 */
function clipSpans(spans: StatusLineSegmentSpan[], maxWidth: number): StatusLineSegmentSpan[] {
  return spans
    .filter((span) => span.columnStart <= maxWidth)
    .map((span) => ({...span, columnEnd: Math.min(span.columnEnd, maxWidth)}));
}

/** 按语义身份过滤段；join 结果本身不再参与丢弃，因此 key 只作为占位。 */
function dropStatusSegments(segments: StatusSegment[], dropped: ReadonlySet<StatusSegmentKey>): StatusSegment[] {
  return dropped.size === 0 ? segments : segments.filter((segment) => !dropped.has(segment.key));
}
