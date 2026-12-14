/** 维护全屏主会话的过程折叠。只读原始行，向视口、选区和鼠标提供同一份可见行。 */
import {renderAssistantMessageLines} from '../../render/blocks/message-renderer';
import {paintHoverSegment} from '../../render/footer/hover';
import {createPointerRegionKey} from '../../render/pointer-frame';
import type {PointerRegion} from '../../types/pointer';
import type {BufferAppendResult, IndexedWindow, LineBuffer} from './line-buffer';
import type {FullscreenOverlay} from '../frame-layout';
import {resolveFooterTheme, tokenText} from '../../render/colors';
import {displayWidth, safeRenderWidth} from '../../render/layout';
import type {FullscreenRenderState, PendingState} from '../../types/render';
import type {TranscriptRecord} from '../../types/transcript';
import {TurnRanges, type TurnRange} from './turn-ranges';

const CLOSE = '▴ 收起运行过程';

type FoldControl = {
  range: TurnRange; // 由原行区间确定所属过程，不用标题文本作身份。
  titleRow: number; // 两个入口都将收起后的标题对齐到点击位置。
  key: string; // 本次行映射中的唯一入口，重排后不可复用。
  width: number; // 文案实际占用的终端列数，不包括右侧空白。
};

type FoldedLines = {
  lines: string[]; // 可见行引用，与原行共用未折叠的正文字符串。
  controlsByRow: Map<number, FoldControl>; // 按完整投影的行号索引控件，窗口外不发布热区。
};

/** 每个渲染器独享。只返回行号变化和点击锚点，不操作视口、选区或终端。 */
export class TurnFoldingController {
  private readonly turns = new TurnRanges();
  private folded: FoldedLines | null = null;
  private revision = 0;
  private readonly visibleFoldControls = new Map<number, FoldControl>();

  constructor(private readonly buffer: Readonly<LineBuffer>) {}

  /** 重建会替换缓冲中的数组，未折叠时始终读取最新原行。 */
  get visibleLines(): string[] {
    return this.folded?.lines ?? this.buffer.lines;
  }

  /** 旧坐标和点击键失效，同一驻留记录的手动开合选择仍可用于重排。 */
  reset(): void {
    this.turns.reset();
    this.folded = null;
    this.visibleFoldControls.clear();
  }

  /** 用原始驻留数组定位本轮起点。只有实际排版的块计入行号，回调不跨帧保留。 */
  beginReplay(state: FullscreenRenderState, records: TranscriptRecord[], mainTurnStartIndex?: number) {
    this.reset();
    if (!state.mainTranscript) return;
    const activeQuestion = state.mainTurnActive && mainTurnStartIndex !== undefined
      ? records[mainTurnStartIndex - state.mainTranscript.baseRecordIndex] : undefined;
    let row = 0;
    return (record: TranscriptRecord, lines: string[]) => {
      // 只发布本轮提问之前的历史。提问被预算裁掉时，留下的后缀全部属于当前轮。
      if (record === activeQuestion) this.turns.finish();
      this.turns.append(record, row, row + lines.length);
      row += lines.length;
    };
  }

  /** 缓冲替换后按实际保留的前缀和流式尾部对齐历史范围，包含头部硬裁剪。 */
  endReplay(state: FullscreenRenderState, historyRows: number, liveRows: number): void {
    if (!state.mainTranscript) return;
    const liveStart = this.buffer.lines.length - liveRows;
    this.turns.shift(liveStart - historyRows);
    this.markReasoningPrefix(state, Math.max(0, liveStart));
  }

  /** 批内所有块共用追加前的坐标，写入后再统一处理头部裁剪。 */
  trackBlock(record: TranscriptRecord, rows: number, batchOffset = 0): void {
    const start = this.buffer.lines.length + batchOffset;
    this.turns.append(record, start, start + rows);
  }

  /** 流式提交也按裁剪前的坐标标记推理，连续正文帧不重算前缀。 */
  trackStream(state: FullscreenRenderState, {added, trimmed}: BufferAppendResult, previous: PendingState | null | undefined,
    finalizeRecord?: Extract<TranscriptRecord, {role: 'assistant' | 'reasoning_summary'}>): void {
    if (!state.mainTranscript || !this.turns.open) return;
    if (state.pending?.kind !== 'streaming' || previous?.kind !== 'streaming') {
      const end = this.buffer.lines.length + trimmed;
      this.markReasoningPrefix(state, end - added, end, finalizeRecord?.role === 'reasoning_summary');
    }
  }

  /**
   * 一帧只处理一次裁剪、过程收尾和可见行更新。返回旧选区的行偏移；
   * 只有开关变化或新过程收起导致行号不能整体平移时才返回 null，要求清空选区。
   */
  sync(state: FullscreenRenderState, reading: boolean, delta?: BufferAppendResult): number | null {
    const added = delta?.added ?? 0;
    const trimmed = delta?.trimmed ?? 0;
    if (trimmed) this.turns.shift(-trimmed);

    // 当前是主会话; 模型已经结束; 用户没有拖选或翻阅历史。
    const published = state.mainTranscript && !state.mainTurnActive && !reading && this.turns.finish();

    const enabled = canFold(state);
    const showNewRanges = enabled && this.turns.ranges.length > 0 && (!this.folded || published);
    if (showNewRanges || (!enabled && this.folded)) {
      this.refresh(state);
      return null;
    }
    if (!this.folded) return trimmed ? -trimmed : 0;
    if (trimmed) {
      // 裁掉的原行可能只占一个标题及留白，也可能连最后一个入口都被裁掉。
      const oldSize = this.folded.lines.length;
      this.refresh(state);
      return this.visibleLines.length - oldSize - added;
    }
    const {lines} = this.buffer;
    for (let i = lines.length - added; i < lines.length; i++) this.folded.lines.push(lines[i]);
    return 0;
  }

  /** 只为实际露出的控件文字登记点击键，悬停色只写到本帧窗口切片。 */
  renderFoldControls(window: IndexedWindow, topRow: number, state: FullscreenRenderState, overlay?: FullscreenOverlay): PointerRegion[] {
    this.visibleFoldControls.clear();
    const regions: PointerRegion[] = [];
    if (!this.folded || overlay?.takesFocus) return regions;
    for (let row = 0; row < window.committedCount; row++) {
      const control = this.folded.controlsByRow.get(window.firstIndex + row);
      if (!control) continue;
      const region = {
        kind: 'click', space: 'screen', owner: 'transcript-fold', hover: 'highlight',
        target: {kind: 'transcript', action: 'toggle_collapse', key: control.key},
        rowStart: topRow + row, rowEnd: topRow + row, columnStart: 1, columnEnd: control.width
      } as const;
      const cover = overlay?.lines[row - overlay.topRow];
      if (overlay && cover !== undefined) {
        const left = overlay.columnStart;
        const right = left + displayWidth(cover);
        if (left <= 1 && right > control.width) continue;
        if (left > 1) regions.push({...region, columnEnd: Math.min(left - 1, control.width)});
        if (right <= control.width) regions.push({...region, columnStart: right});
      } else {
        regions.push(region);
      }
      this.visibleFoldControls.set(row, control);
      if (state.hoveredRegionId === createPointerRegionKey(region)) {
        window.lines[row] = paintHoverSegment(resolveFooterTheme(state.theme), window.lines[row]);
      }
    }
    return regions;
  }

  /** 仅接受当前窗口的键。两个入口都以标题为锚，尽量对齐原点击行。 */
  toggle(key: string, state: FullscreenRenderState) {
    for (const [row, control] of this.visibleFoldControls) {
      if (control.key !== key) continue;
      const {identity} = control.range;
      identity.expanded = !identity.expanded;
      this.refresh(state);
      return {titleRow: control.titleRow, row};
    }
    return null;
  }

  /** 只在范围、开合状态或可用性变化时重建；旧窗口的键不能复用。 */
  private refresh(state: FullscreenRenderState): void {
    this.visibleFoldControls.clear();
    const ranges = this.turns.ranges;
    this.folded = ranges.length && canFold(state)
      ? projectTurns(this.buffer.lines, ranges, state, ++this.revision) : null;
  }

  /** 同帧提交的摘要与正文只折前者；迟到的摘要没有新增行，不回溯已提交的正文。 */
  private markReasoningPrefix(state: FullscreenRenderState, start: number, end = this.buffer.lines.length, finalized = false): void {
    const pending = state.pending;
    if (!state.renderPreferences.showReasoningSummary) return;
    if (pending?.kind === 'streaming') {
      if (!pending.reasoningText) return;
      const bodyRows = pending.historyText ? renderAssistantMessageLines(pending.historyText, state.width, state.theme).length : 0;
      this.turns.markReasoning(start, Math.max(0, end - bodyRows));
    } else if (pending?.kind === 'reasoning_streaming' || (finalized && end > start)) {
      this.turns.markReasoning(start, end);
    }
  }
}

/** 缺少可用的收起入口时两种状态都回退原文。 */
export function canFold(state: FullscreenRenderState): boolean {
  return Boolean(state.mainTranscript && state.mouseInteractionEnabled && safeRenderWidth(state.width) >= displayWidth(CLOSE));
}

/** 在原始行上插入弱化标题，用同一逻辑位置的原文替代收起内容。 */
export function projectTurns(raw: string[], ranges: TurnRange[],
  state: FullscreenRenderState, revision: number): FoldedLines {
  const controlsByRow = new Map<number, FoldControl>();
  const lines: string[] = [];
  const theme = resolveFooterTheme(state.theme);
  const width = safeRenderWidth(state.width);

  // 两个入口共用相同的间距，空行不进入点击热区。
  function appendControl(range: TurnRange, titleRow: number, key: string, label: string): void {
    controlsByRow.set(lines.length, {range, titleRow, key, width: displayWidth(label)});
    lines.push(tokenText(theme, 'muted', label), '');
  }

  let cursor = 0;
  for (const range of ranges) {
    while (cursor < range.start) lines.push(raw[cursor++]);
    const titleRow = lines.length;
    const open = range.identity.expanded;
    const title = `${open ? '▾' : '▸'} 运行过程`;
    const count = range.calls.length;
    const stats = count ? ` · ${count} 次工具调用` : '';
    const label = displayWidth(title + stats) <= width ? title + stats : title;
    const key = `${revision}:${titleRow}`;
    appendControl(range, titleRow, key, label);
    if (open) {
      while (cursor < range.end) lines.push(raw[cursor++]);
      appendControl(range, titleRow, `${key}:end`, CLOSE);
    }
    cursor = range.end;
  }
  while (cursor < raw.length) lines.push(raw[cursor++]);
  return {lines, controlsByRow};
}
