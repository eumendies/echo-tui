/** 各视图共用的记录窗口。取行、滚动和手动开合都从内容位置出发，不累计距底偏移。 */
import {displayWidth, stripAnsi} from '../../render/layout';
import {paintHoverSegment} from '../../render/footer/hover';
import {createPointerRegionKey} from '../../render/pointer-frame';
import {resolveFooterTheme} from '../../render/colors';
import type {PointerRegion} from '../../types/pointer';
import type {FullscreenRenderState} from '../../types/render';
import type {FullscreenOverlay} from '../frame-layout';
import type {TranscriptRecord} from '../../types/transcript';
import {positionKey, type ContentPosition, type RenderRecord, type VisibleLine} from './record';
import {type MissingHistory, type DisplayItem, type TraversalOptions, TranscriptPager} from './pager';
import type {TranscriptSelectionController} from './selection-controller';
import type {TranscriptStream} from './stream';
import type {TurnProcess} from './turn';

type WindowRow = VisibleLine & {
  process?: TurnProcess; // 只有控件行需要保留边界和统计。
};
type ScrollOrigin = {
  from?: ContentPosition; // 滚动请求的原始内容行，不随补读进度移动。
  skip: number; // 从起点起还需跳过的行数，包含起点行。
  scanIndex?: number; // 下一条待扫描的正式位置，也用于固定首次上翻的起点。
  first?: ContentPosition; // 下翻时已命中的目标首行，补齐窗口前不发布。
  collected?: number; // 下翻已确认的可见行数，不缓存这些行的正文。
};
type ScrollRequest = {
  up: boolean; // 同向合并，反向取消。
  controller: AbortController; // 旧请求不得发布画面或失败通知。
};

export class TranscriptWindow {
  lines: WindowRow[] = [];
  private anchor?: ContentPosition;
  private banner: string[] = [];
  private hint: string[] = [];
  private height = 0;
  private pendingRows = 0;
  private streamRevision = 0;
  private foldRevision = 0;
  private request?: ScrollRequest;
  private revision = 0;
  private readonly controls = new Map<string, number>();
  private dirty = true;

  constructor(private pager: TranscriptPager, private stream: TranscriptStream,
    private selection: TranscriptSelectionController) {}

  get following(): boolean {
    return !this.anchor;
  }

  reset(banner: string[] = this.banner, hint: string[] = []): void {
    this.cancelScroll();
    this.banner = banner;
    this.hint = hint;
    this.lines = [];
    this.anchor = undefined;
    this.controls.clear();
    this.revision++;
    this.selection.clearSelection();
    this.stream.reset();
    this.dirty = true;
  }

  cancelScroll(): void {
    if (this.request) {
      this.request.controller.abort();
      this.request = undefined;
      this.trimCacheIfFollowing();
    }
  }

  /** 首次上翻尚未产生锚点时也在回看。挂起和后台刷新不能裁掉途中取得的来源。 */
  trimCacheIfFollowing(): void {
    if (this.following && !this.request) {
      this.pager.trimCache(this.lines);
    }
  }

  /** 只把与正式前缀逐行一致的临时位置交给正式来源。 */
  settleStreamSegment(segment: DisplayItem, record?: TranscriptRecord): void {
    // 没有位置需要交接时，正式消息仍由窗口按需排版（后台标签尤其如此）。
    let item: DisplayItem | undefined;
    let common = 0;
    const map = (point: ContentPosition) => {
      if (point.source !== segment.source) {
        return point;
      }
      if (!record) {
        return;
      }
      item ??= this.pager.getSettledItem(record);
      if (!item) {
        return;
      }
      while (common <= point.row && common < segment.renderedLines.length &&
        segment.renderedLines[common] === item.renderedLines[common]) {
        common++;
      }
      return point.row < common ? {source: item.source, row: point.row} : undefined;
    };
    if (this.lines.some(line => line.source === segment.source)) {
      this.dirty = true;
    }
    this.selection.remap(map);
    if (this.anchor?.source === segment.source) {
      this.anchor = map(this.anchor);
      this.dirty = true;
    }
  }

  /** 同一运行追加会重排整个过程栏。按原行定位，并逐行核验已选文本（包括离屏部分）。 */
  refreshRun(changed?: ReadonlyMap<number, RenderRecord>): void {
    // 刚按下鼠标时选区尚为空，起点仍需迁移到新版过程栏。
    if (!this.anchor && !this.selection.hasSelection() && !this.selection.isDragging()) {
      return;
    }
    // 独立视图只有一个运行；主会话只重排实际关联锚点或选区的运行，不读盘。
    const updated = new Map<number, DisplayItem | undefined>();
    const runAt = (index: number) => {
      if (updated.has(index)) {
        return updated.get(index);
      }
      const old = changed?.get(index)?.records[0];
      if (changed && old?.role !== 'subagent') {
        return;
      }
      const run = this.pager.getRunItem(index, old?.role === 'subagent' ? old.runId : undefined);
      updated.set(index, run);
      return run;
    };
    this.selection.remap((point, text) => {
      const {source, row} = point;
      if (changed && (!('id' in source) || !changed.has(source.id.index))) {
        return point;
      }
      if (source.kind !== 'record') {
        return changed ? undefined : point;
      }
      const item = runAt(source.id.index);
      const line = item?.renderedLines[row];
      return item && line !== undefined && stripAnsi(line) === text ? {source: item.source, row} : undefined;
    });
    if (this.anchor?.source.kind === 'record') {
      const {source, row} = this.anchor;
      if (changed && !changed.has(source.id.index)) {
        return;
      }
      const item = runAt(source.id.index);
      if (!changed) {
        this.anchor = item && {source: item.source, row: Math.min(row, item.renderedLines.length - 1)};
      } else if (item && item.renderedLines[row] !== undefined &&
        changed.get(source.id.index)?.renderedLines?.[row] === item.renderedLines[row]) {
        this.anchor = {source: item.source, row};
      }
    }
  }

  /** BTW 不可恢复的前缀不再是有效内容；仍可定位的后缀不因数组左移而变号。 */
  releasePrefix(): void {
    const released = (p: ContentPosition) => 'id' in p.source && p.source.id.index < this.pager.firstRecordIndex;
    this.selection.remap(p => released(p) ? undefined : p);
    if (this.anchor && (released(this.anchor) || this.anchor.source.kind === 'decoration')) {
      // 跳过不可见记录。只剩 banner 时恢复跟随，避免后续输出停在页首。
      const previous = this.anchor;
      this.anchor = undefined;
      const next = this.pager.openCursor(this.pager.firstRecordIndex, false, {read: false});
      for (let item = next(); item && 'source' in item; item = next()) {
        if (!item.renderedLines.length) {
          continue;
        }
        this.anchor = released(previous) ? {source: {kind: 'decoration', key: 'banner'}, row: 0} : previous;
        break;
      }
    }
    this.dirty = true;
  }

  invalidateWindow(layout: boolean, appended: readonly TranscriptRecord[], structure: boolean): void {
    if (structure || (appended.length && (this.following || this.lines.length < this.height))) {
      this.dirty = true;
    }
    if (layout) {
      this.cancelScroll();
      this.revision++;
      this.dirty = true;
      this.selection.remap(p => p.source.kind === 'process' ? undefined : p);
    }
    if (appended.length) {
      this.revision++;
      if (this.hint.length && this.anchor?.source.kind === 'decoration') {
        this.dropHint();
      }
      const changed = this.pager.invalidateDependencies(appended);
      if (changed.size) {
        const affected = ({source}: ContentPosition) => 'id' in source && changed.has(source.id.index);
        if (this.lines.some(affected)) {
          this.dirty = true;
        }
        this.refreshRun(changed);
      }
    }
  }

  private dropHint(): void {
    this.hint = [];
    const hint = (p: ContentPosition) => p.source.kind === 'decoration' && p.source.key === 'hint';
    this.selection.remap(p => hint(p) ? undefined : p);
    if (this.anchor && hint(this.anchor)) {
      const first = this.lines.find(line => line.source.kind === 'record');
      this.anchor = first && {source: first.source, row: first.row};
      this.dirty = true;
    }
  }

  /** 按遍历方向收集行。向上时先返回较晚的行，跟随末屏由调用方恢复为显示顺序。 */
  private collectRows(from: ContentPosition | undefined, up: boolean, skip: number, limit: number,
    visit: TraversalOptions, scanIndex?: number) {
    const lines: WindowRow[] = [];
    let lastSkipped: ContentPosition | undefined;
    const {pager} = this;
    // 已跨过起点后按扫描位置继续，不能再消费锚点行、提示或流式尾部。
    let seek = scanIndex === undefined ? from : undefined;
    const source = seek?.source;
    const control = source?.kind === 'process' ? pager.controlIndex(source.id.index, source.edge) : undefined;
    // 只处理当前块：定位起始行，整块跳过或截取窗口所需的部分。
    const take = ({source, renderedLines, process}: DisplayItem) => {
      let row = up ? renderedLines.length - 1 : 0;
      if (seek) {
        const target = seek.source;
        if (positionKey({source, row: 0}) === positionKey({source: target, row: 0})) {
          row = Math.min(seek.row, renderedLines.length - 1);
        } else if (target.kind === 'stream' || target.kind === 'decoration') {
          return;
        } else if (source.kind === 'process' && target.kind === 'record' && process?.expanded) {
          return;
        } else if (target.kind === 'process' && control !== undefined) {
          return;
        }
        seek = undefined;
      }
      const available = up ? row + 1 : renderedLines.length - row;
      if (!renderedLines.length || available <= 0) {
        return;
      }
      if (skip >= available) {
        skip -= available;
        lastSkipped = {source, row: up ? 0 : renderedLines.length - 1};
        return;
      }
      const count = Math.min(available - skip, limit - lines.length);
      const direction = up ? -1 : 1;
      row += direction * skip;
      skip = 0;
      for (let i = 0; i < count; i++, row += direction) {
        lines.push({source, row, text: renderedLines[row], process});
      }
    };

    const banner: DisplayItem = {
      source: {kind: 'decoration', key: 'banner'},
      renderedLines: this.banner
    };
    const atBanner = source?.kind === 'decoration' && source.key === 'banner';
    const atStream = source?.kind === 'stream';
    const fromTail = !source && scanIndex === undefined;

    // 压缩提示只出现在正式记录的缺口处。从提示出发时，按方向接到缺口的另一侧。
    const takeRecords = (): MissingHistory | undefined => {
      const hint: DisplayItem = {
        source: {kind: 'decoration', key: 'hint'},
        renderedLines: this.hint
      };
      const atHint = source?.kind === 'decoration' && source.key === 'hint';
      let start = scanIndex ?? (up ? pager.recordEndIndex - 1 : pager.firstRecordIndex);
      if (atHint) {
        take(hint);
        start = up ? pager.baseRecordIndex - 1 : pager.baseRecordIndex;
      } else if (source && 'id' in source) {
        start = control ?? source.id.index;
      }
      if (lines.length >= limit) {
        return undefined;
      }
      const next = pager.openCursor(start, up, visit);
      while (lines.length < limit) {
        const item = next();
        if (!item) {
          break;
        }
        if ('load' in item) {
          if (up && !atHint && !visit.read) {
            take(hint);
          }
          return item;
        }
        take(item);
      }
      return undefined;
    };

    const takeStream = () => {
      const segments = this.stream.segments;
      for (let i = 0; i < segments.length && lines.length < limit; i++) {
        take(segments[up ? segments.length - 1 - i : i]);
      }
    };

    let gap: MissingHistory | undefined;
    if (up) {
      // 向上：稳定临时段 → 正式记录 → 启动信息。
      if (atStream || fromTail) {
        takeStream();
      }
      if (!atBanner && lines.length < limit) {
        gap = takeRecords();
      }
      if (!gap && lines.length < limit) {
        take(banner);
      }
    } else {
      // 向下：启动信息 → 正式记录 → 稳定临时段。
      if (atBanner) {
        take(banner);
      }
      if (!atStream && lines.length < limit) {
        gap = takeRecords();
      }
      if (!gap && lines.length < limit) {
        takeStream();
      }
    }
    if (gap) {
      return {
        lines,
        stop: 'missing' as const,
        gap,
        skip,
        lastSkipped,
        seek
      };
    }
    return {
      lines,
      stop: lines.length === limit ? 'full' as const : 'end' as const,
      skip,
      lastSkipped
    };
  }

  /** 命中起点后按正式位置续扫。整批不可见也能推进，不移动阅读锚点。 */
  private resolveScrollAnchor(up: boolean, origin: ScrollOrigin, visit: TraversalOptions): ContentPosition | MissingHistory | undefined {
    let {from} = origin;
    if (up) {
      const result = this.collectRows(from, true, origin.skip, 1, visit, origin.scanIndex);
      if (result.gap && visit.read) {
        // 首次上翻若仍落在已显示的压缩提示中，不为这几行打开文件。
        if (from || !result.lastSkipped || result.skip >= this.hint.length || this.lines.length !== this.height) {
          if (!result.seek && !visit.preview) {
            origin.scanIndex = result.gap.index;
            origin.skip = result.skip;
          }
          return result.gap;
        }
        from = {
          source: {kind: 'decoration', key: 'hint'},
          row: this.hint.length - result.skip - 1
        };
      } else {
        from = result.lines[0] ?? result.lastSkipped ?? from;
      }
    }
    if (!from) {
      return;
    }
    // 下翻需要多看一行才能判断是否到底。已有的前缀只记首行和行数，重绘时再取正文。
    const collected = origin.collected ?? 0;
    const {lines, stop, gap, skip, seek} = this.collectRows(from, false, up ? 0 : origin.skip, this.height + 1 - collected,
      visit, up ? undefined : origin.scanIndex);
    if (gap && visit.read) {
      if (!up && !seek) {
        if (!origin.first && lines.length) {
          origin.first = {source: lines[0].source, row: lines[0].row};
        }
        origin.collected = collected + lines.length;
        origin.scanIndex = gap.index;
        origin.skip = skip;
      }
      return gap;
    }
    if (stop === 'missing' && lines.length < this.height) {
      return this.anchor;
    }
    if (stop === 'end' && (!up || (visit.preview && lines.length < this.height))) {
      return;
    }
    const first = origin.first ?? lines[0];
    // 已抵达真实起点且整段内容能放进一屏，不因拖选禁止读盘就进入回看。
    if (up && stop === 'end' && !visit.preview &&
      first?.source.kind === 'decoration' && first.source.key === 'banner') {
      return;
    }
    return first ?? from;
  }

  /** 跟随没有首行锚点。越过稳定临时段时，固定当时的正式末尾，补读期间追加不移动起点。 */
  private startScroll(up: boolean, step: number, from = this.anchor, preview?: TurnProcess): boolean {
    const visit = {read: !this.selection.isDragging(), preview};
    let scanIndex: number | undefined;
    if (up && !from) {
      const onlyHint = this.lines.every(line => line.source.kind === 'decoration' && line.source.key === 'hint');
      if (onlyHint && step <= this.height && this.hint.length) {
        step = 0;
      }
      step += this.height - 1;
      const streamRows = this.stream.segments.reduce((sum, segment) => sum + segment.renderedLines.length, 0);
      if (step >= streamRows) {
        step -= streamRows;
        scanIndex = this.pager.recordEndIndex - 1;
      }
    }
    let origin: ScrollOrigin = {from, skip: step, scanIndex};
    const attempt = () => this.resolveScrollAnchor(up, origin, visit);
    const {history} = this.pager;
    const apply = (next?: ContentPosition) => {
      if (preview) {
        this.pager.commitProcess(preview);
        this.controls.clear();
        this.revision++;
        this.selection.remap(p => 'id' in p.source && p.source.id.index >= preview.id.index && p.source.id.index < preview.end
          ? undefined : p);
      } else if (next && this.anchor && positionKey(next) === positionKey(this.anchor) && !this.dirty) {
        this.trimCacheIfFollowing();
        return false;
      }
      if (this.hint.length && this.pager.sourceRecords.has(this.pager.baseRecordIndex - 1)) {
        this.dropHint();
      }
      this.anchor = next && {source: next.source, row: next.row};
      this.dirty = true;
      return true;
    };
    const result = attempt();
    // 只有同步命中原末屏才无需绘制。补读后即使仍跟随，也要更新压缩提示和正文。
    if (!result && this.following && !preview && !this.dirty) {
      this.trimCacheIfFollowing();
      return false;
    }
    if (!result || !('load' in result)) {
      return apply(result);
    }

    // 缺页前完全同步。补齐后重试原意图，不保留遍历栈，也不从新末尾再次扣减步长。
    const generation = history.source.generation();
    const controller = new AbortController();
    this.request = {controller, up};
    const current = () => !controller.signal.aborted && generation === history.source.generation();
    const resume = async () => {
      try {
        let next: ContentPosition | MissingHistory | undefined = result;
        while (next && 'load' in next) {
          const revision = this.revision;
          const height = this.height;
          const loaded = await next.load(controller.signal);
          if (!current()) {
            return;
          }
          if (!loaded) {
            history.unavailable();
            return;
          }
          // 等待中追加或改变窗口高度，旧前缀不再能证明新窗口的位置和容量。
          if (!up && (revision !== this.revision || height !== this.height)) {
            origin = {from, skip: step};
          }
          next = attempt();
        }
        this.request = undefined;
        if (apply(next)) {
          history.refresh();
        }
      } finally {
        if (this.request?.controller === controller) {
          this.request = undefined;
          this.trimCacheIfFollowing();
        }
      }
    };
    void resume().catch(history.internalError);
    return false;
  }

  scroll(up: boolean, step = 3): boolean {
    if (this.request?.up === up || !this.height) {
      return false;
    }
    this.cancelScroll();
    if (!up && this.following) {
      return false;
    }
    return this.startScroll(up, Math.max(1, Math.floor(step)));
  }

  returnToBottom(): boolean {
    const changed = !this.following || !!this.request;
    if (changed && !this.selection.isDragging()) {
      this.selection.clearSelection();
    }
    this.cancelScroll();
    this.anchor = undefined;
    this.dirty = true;
    return changed;
  }

  /** 只有完整窗口未受影响时才复用；高度改变不失效记录排版。 */
  getVisibleRows(height: number, pending: number): WindowRow[] {
    if (!height) {
      this.height = 0;
      this.controls.clear();
      this.lines = [];
      this.trimCacheIfFollowing();
      return [];
    }

    // 回看时若已填满一屏，尾部流式追加不影响当前窗口。
    const geometryChanged = this.height !== height || this.pendingRows !== pending;
    const streamChanged = this.streamRevision !== this.stream.revision;
    const streamAffectsWindow = streamChanged && (this.following || this.lines.length < height);
    if (this.dirty || geometryChanged || streamAffectsWindow) {
      const limit = this.following ? height - pending : height;
      // 收起入口和标题共用首步身份。入口消失时接到过程之后，不能用首步重建阅读位置。
      const source = this.anchor?.source;
      const start = source?.kind === 'process' && source.edge === 'close'
        ? this.pager.hiddenCloseIndex(source.id.index) : undefined;
      const {lines, stop} = this.collectRows(this.anchor, this.following, 0, limit, {read: false}, start);
      if (start !== undefined && lines.length) {
        this.anchor = {source: lines[0].source, row: lines[0].row};
      }

      // 遇到缺口时只复用仍有效的阅读前缀，不能复活已撤销的临时行。
      const truncatedByGap = stop === 'missing' && lines.length < this.lines.length;
      if (this.following) {
        this.lines = lines.reverse();
      } else if (!this.dirty && truncatedByGap) {
        this.lines = this.lines.slice(0, height);
      } else {
        this.lines = lines;
      }
      this.height = height;
      this.pendingRows = pending;
      this.streamRevision = this.stream.revision;
      this.dirty = false;
    }
    // 折叠标题也可能已离屏。按选区逐块核验，不能只检查当前窗口里的标题。
    if (this.foldRevision !== this.pager.foldRevision) {
      let previousIndex: number | undefined;
      this.selection.remap(point => {
        if (point.source.kind !== 'record' || point.source.id.index === previousIndex) {
          return point;
        }
        previousIndex = point.source.id.index;
        return this.pager.isRecordVisible(previousIndex) ? point : undefined;
      });
      this.foldRevision = this.pager.foldRevision;
    }
    this.trimCacheIfFollowing();
    return this.lines;
  }

  toggleProcess(key: string): boolean {
    const row = this.controls.get(key);
    if (row === undefined) {
      return false;
    }
    const {source, process} = this.lines[row];
    if (source.kind !== 'process' || !process) {
      return false;
    }
    this.cancelScroll();
    const title = {source: {...source, edge: 'title' as const}, row: 0};
    return this.startScroll(true, row, title, {...process, expanded: !process.expanded});
  }

  /** 热区只覆盖本帧露出的文字，悬停样式不会写回记录。 */
  buildFoldHitRegions(lines: string[], topRow: number, state: FullscreenRenderState, overlay?: FullscreenOverlay): PointerRegion[] {
    this.controls.clear();
    const regions: PointerRegion[] = [];
    if (overlay?.takesFocus) {
      return regions;
    }
    for (let row = 0; row < this.lines.length && row < lines.length; row++) {
      const line = this.lines[row];
      if (line.source.kind !== 'process' || line.row) {
        continue;
      }
      const key = `${this.revision}:${positionKey(line)}`;
      const width = displayWidth(line.text);
      const region = {
        kind: 'click',
        space: 'screen',
        owner: 'transcript-fold',
        hover: 'highlight',
        target: {kind: 'transcript', action: 'toggle_collapse', key},
        rowStart: topRow + row,
        rowEnd: topRow + row,
        columnStart: 1,
        columnEnd: width
      } as const;
      const cover = overlay?.lines[row - overlay.topRow];
      if (overlay && cover !== undefined) {
        const left = overlay.columnStart;
        const right = left + displayWidth(cover);
        if (left <= 1 && right > width) {
          continue;
        }
        if (left > 1) {
          regions.push({...region, columnEnd: Math.min(left - 1, width)});
        }
        if (right <= width) {
          regions.push({...region, columnStart: right});
        }
      } else {
        regions.push(region);
      }
      this.controls.set(key, row);
      if (state.hoveredRegionId === createPointerRegionKey(region)) {
        lines[row] = paintHoverSegment(resolveFooterTheme(state.theme), lines[row]);
      }
    }
    return regions;
  }
}
