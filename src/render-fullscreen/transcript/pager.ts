/** 分页只认有效记录。同步查询只返回展示项、缺口或边界，读盘由滚动入口决定。 */
import {isCompactionSummaryNotice} from '../../agent/context/context-compaction';
import {
  createSubagentAppendRenderState, filterParallelSubagentRecords, filterPendingSubagentToolCallRecords,
  groupTranscriptRecords, rebuildSubagentAppendState, type TranscriptBlock
} from '../../render/transcript-renderer';
import type {FullscreenRenderState} from '../../types/render';
import type {TranscriptRecord} from '../../types/transcript';
import {getActiveSubagentRunIds} from './projection';
import {getRenderedLines, getBlockRecords, type ContentId, type RenderRecord, type VisibleLine} from './record';
import {isTurnBoundary, canFold, renderProcessControlLines, identifyTurns, type TurnEntry, type TurnProcess, type Turn} from './turn';

export type HistorySource = {
  generation: () => number; // 逻辑会话代次；普通追加与非破坏性压缩不变。
  resident: (start: number, end: number) => TranscriptRecord[] | undefined; // 点击时只借用仍驻留的区间，不触发日志读取。
  position: (record: TranscriptRecord) => number; // 一次落库多条、再逐条通知时按驻留对象取真实位置。
  count: () => number; // 含已压缩前缀的记录数，给增量行定位。
  read: (
    start: number,
    end: number,
    signal: AbortSignal
  ) => Promise<TranscriptRecord[]>; // 仅回看缺页时取一段有效记录。
  mayHaveSubagentRecords: (
    ids: ReadonlySet<string>,
    start: number,
    end: number
  ) => boolean; // 具备定位元数据时，可排除不存在的依赖。
  syncSession: () => void; // 投影重建只核对会话代次。
  reset: () => void; // 解除原会话索引。
};

export type HistoryPort = {
  source: HistorySource; // 驻留快照与日志共用同一套完整位置。
  refresh: () => void; // 历史滚动意图完成后重绘当前标签。
  unavailable: () => void; // 仅通知当前标签，不追加记录。
  internalError: (error: unknown) => void; // 异步滚动内部异常只送诊断，不再触发绘制。
};

// 跟随态只看正式位置，不再分别限制读取页、排版单元和字节数。
export const FOLLOW_RECORDS = 512;
const BATCH = 64;

export type TraversalOptions = {
  read: boolean; // 仅主动回看允许补读日志。
  preview?: TurnProcess; // 本次取窗预演的开合，不影响并发重绘。
};
export type MissingHistory = {
  index: number; // 尚未完成分组的查询位置，不一定是缺失依赖所在的位置。
  load: (signal: AbortSignal) => Promise<boolean>; // 取消或来源不可用时返回 false；内部异常仍向外传递。
};
type MissingRecordRange = {
  start: number; // 缺失的有效区间起点。
  end: number; // 右开，始终不超过已通知的尾部。
};
export type DisplayItem = {
  source: ContentId; // 只将身份和行交给窗口。
  renderedLines: string[]; // 取窗时才排版。
  process?: TurnProcess; // 控件关联的轻量结构。
};
type PlannedEntry = TurnEntry & {
  block: TranscriptBlock; // 本次遍历临时借用共享分组结果。
};

type EntryGroup = {
  start: number; // 本组负责的有效位置起点，可能早于第一条可见记录。
  end: number; // 跨组时按扫描范围推进，不按展示项数量推进。
  entries: PlannedEntry[]; // 借用已缓存的来源，不保存排版结果。
  knownOnly: boolean; // 省略轮次分析的分组只能在已有结构的轮次内使用。
};

/** 同一位置的分组或终态变化时，版本低位必须区分不同的排版结果。 */
function blockVariant(block: TranscriptBlock): number {
  switch (block.kind) {
    case 'record':
      return 0;
    case 'tool_pair':
      return 1 + Number(block.compactSubagentResult);
    case 'subagent_interrupted':
      return 3;
    case 'subagent_run':
      return 4 + block.records.length * 2 + Number(block.showUnexpectedInterruption);
  }
}

function inProcess(index: number, process: TurnProcess): boolean {
  return index >= process.id.index && index < process.end;
}

/** 缓存保留完整分组。省略轮次分析时只走当前一段，在边界重新判断折叠或查找下一轮。 */
function nextGroupIndex(group: EntryGroup, index: number, up: boolean, turn?: Turn): number {
  let {start, end} = group;
  if (turn) {
    const {process} = turn;
    if (index < process.id.index) {
      start = Math.max(start, turn.start);
      end = Math.min(end, process.id.index);
    } else if (index < process.end) {
      start = Math.max(start, process.id.index);
      end = Math.min(end, process.end);
    } else {
      start = Math.max(start, process.end);
      end = Math.min(end, turn.end);
    }
  }
  return up ? start - 1 : end;
}

/** 历史页不保留附件和模型私有载荷。私有记录仍作为相邻配对的隔断。 */
function displaySource(record: TranscriptRecord): TranscriptRecord {
  if (record.role === 'extension' || record.role === 'system') {
    return {role: 'system', text: ''};
  }
  if (record.role === 'user' || record.role === 'tool_result') {
    if (record.attachments) {
      return {...record, attachments: undefined};
    }
  }
  return record;
}

export class TranscriptPager {
  // 记录与缓存
  readonly sourceRecords = new Map<number, TranscriptRecord>(); // 按有效位置缓存主会话展示所需的来源，不保留附件。
  readonly renderRecords = new Map<number, RenderRecord>(); // 按展示块首条记录的位置缓存依赖和排版结果。
  private readonly confirmedTurns = new Map<number, Turn>(); // 独立于读取批次，释放过程正文后仍可按边界跳转。
  private viewRecords?: readonly TranscriptRecord[]; // 独立视图借用控制器的记录数组，不复制父会话历史。
  private reasoningSummaries = new WeakMap<TranscriptRecord, TranscriptRecord>(); // 迟到的摘要沿用正文开始时的展示值。

  // 同批的完整分析和已知轮次快路径各留一份，避免批次边缘的短轮次交替覆盖。
  private readonly groups = new Map<number | string, EntryGroup>();

  // 记录位置
  firstRecordIndex = 0; // 最早可访问的位置，只有 BTW 压缩会推进它。
  private residentStart = 0; // 驻留区起点，主会话可从日志补读此前的记录。
  recordEndIndex = 0; // 已通知到的记录范围右端（不含），不提前纳入同批尚未交接的记录。
  private activeTurnStartIndex = Infinity; // 从此处起暂不自动折叠，回看或拖选时延迟解除。
  private lastQuestionIndex?: number; // 仅记录运行时明确提供的原问题位置，不根据驻留边界推测。

  // 折叠状态
  foldRevision = 0; // 自动收起范围变化时才核验离屏选区，不随普通重绘增加。
  private readonly expandedProcesses = new Set<number>(); // 用户手动展开的过程起点，临时关闭控件时保留。
  private readonly expandedProcessIdentities = new Map<number, WeakRef<TranscriptRecord>>(); // 重建时校验原记录，避免展开同位置的新过程。
  private readonly foldedTailPositions = new Set<number>(); // 恢复最近折叠末屏所需的正文位置和过程起点。

  // 版本与状态
  private sessionGeneration = -1; // 主会话切换后拒绝旧的异步读取结果。
  private renderRevision = 0; // 重建或子任务整块失效时递增，与分组变体共同确定展示版本。
  private renderState?: FullscreenRenderState; // 最近同步的布局、折叠和流式展示状态。

  constructor(readonly history: HistoryPort) {}

  get baseRecordIndex(): number {
    return this.residentStart;
  }

  set baseRecordIndex(start: number) {
    // 压缩改变批次对齐时，旧分组键失效。记录、轮次和排版仍按有效位置复用。
    if (start % BATCH !== this.residentStart % BATCH) {
      this.groups.clear();
    }
    this.residentStart = start;
  }

  reset(state: FullscreenRenderState, records: readonly TranscriptRecord[]): void {
    if (state.mainTranscript) {
      this.syncSession();
    }
    this.clear();
    this.renderRevision++;
    this.activeTurnStartIndex = Infinity;
    this.viewRecords = state.mainTranscript ? undefined : records;
    this.firstRecordIndex = state.btwBaseRecordIndex ?? 0;
    this.baseRecordIndex = state.mainTranscript?.baseRecordIndex ?? this.firstRecordIndex;
    this.recordEndIndex = this.baseRecordIndex + records.length;
    this.syncState(state, false);
  }

  sessionChanged(): boolean {
    return this.sessionGeneration !== this.history.source.generation();
  }

  private syncSession(): void {
    const {source} = this.history;
    source.syncSession();
    const generation = source.generation();
    for (const index of this.expandedProcesses) {
      const previous = this.expandedProcessIdentities.get(index)?.deref();
      if (this.sessionGeneration !== generation || !previous || previous !== source.resident(index, index + 1)?.[0]) {
        this.expandedProcesses.delete(index);
        this.expandedProcessIdentities.delete(index);
      }
    }
    this.sessionGeneration = generation;
  }

  clear(): void {
    this.viewRecords = undefined;
    this.lastQuestionIndex = undefined;
    this.renderState = undefined;
    this.reasoningSummaries = new WeakMap();
    this.confirmedTurns.clear();
    this.foldedTailPositions.clear();
    this.renderRecords.clear();
    this.groups.clear();
    this.sourceRecords.clear();
  }

  syncState(state: FullscreenRenderState, delayed: boolean): boolean {
    const before = this.activeTurnStartIndex;
    const previous = this.renderState;
    if (previous && (previous.width !== state.width || previous.theme !== state.theme)) {
      for (const unit of this.renderRecords.values()) {
        delete unit.renderedLines;
      }
    }
    // 即使没有追加记录，活跃子运行变化也会影响分组和窗口中的中断标记。
    const runsChanged = previous !== undefined && getActiveSubagentRunIds(previous.pending).join('\0') !==
      getActiveSubagentRunIds(state.pending).join('\0');
    // 纯滚动和普通刷新复用分组；影响可见性或配对的变化只丢弃计划，排版另行失效。
    if (previous) {
      const summaryChanged = previous.renderPreferences.showReasoningSummary !== state.renderPreferences.showReasoningSummary;
      const foldingChanged = canFold(previous) !== canFold(state) || previous.mainTurnActive !== state.mainTurnActive;
      if (!canFold(previous) && canFold(state)) {
        this.foldRevision++;
      }
      const compactionChanged = Boolean(previous.mainTranscript?.compaction) !== Boolean(state.mainTranscript?.compaction);
      if (summaryChanged) {
        this.confirmedTurns.clear();
      }
      if (summaryChanged || runsChanged || foldingChanged || compactionChanged) {
        this.groups.clear();
      }
    }
    // 调用方可原地切换控件。保存本帧设置，下一次比较不能借用已被改写的对象。
    this.renderState = {...state, renderPreferences: {...state.renderPreferences}};
    if (this.viewRecords) {
      const first = state.btwBaseRecordIndex ?? 0;
      if (first > this.firstRecordIndex) {
        this.groups.clear();
        this.firstRecordIndex = this.baseRecordIndex = first;
        for (const index of this.renderRecords.keys()) {
          if (index < first) {
            this.renderRecords.delete(index);
          }
        }
      }
      const count = first + this.viewRecords.length;
      const changed = state.subagentView && (count !== this.recordEndIndex || previous?.pending?.kind !== state.pending?.kind);
      this.recordEndIndex = count;
      if (changed) {
        this.groups.clear();
        // 独立运行按同一 runId 聚合为一个展示块；结束时还需重算中断标记。
        this.renderRecords.clear();
        this.renderRevision++;
      }
      return Boolean(changed) || runsChanged;
    }
    if (state.mainTurnActive) {
      if (state.mainTurnStartIndex !== undefined) {
        this.lastQuestionIndex = state.mainTurnStartIndex;
      }
      const start = state.mainTurnStartIndex ??
        (Number.isFinite(this.activeTurnStartIndex) ? this.activeTurnStartIndex : this.baseRecordIndex);
      // 进入下一轮时仍在回看或拖选，上一轮尚不能自动收起。
      this.activeTurnStartIndex = delayed ? Math.min(before, start) : start;
    } else if (!delayed) {
      this.activeTurnStartIndex = Infinity;
    }
    if (before !== this.activeTurnStartIndex) {
      this.groups.clear();
      if (this.activeTurnStartIndex > before && canFold(state)) {
        this.foldRevision++;
      }
    }
    if (this.activeTurnStartIndex < before) {
      for (const [start, turn] of this.confirmedTurns) {
        if (turn.end > this.activeTurnStartIndex) {
          this.confirmedTurns.delete(start);
        }
      }
    }
    return before !== this.activeTurnStartIndex || runsChanged;
  }

  /** 同批已落库的后续记录须等待自己的交接，不以 count() 推断本次位置。 */
  commitRecords(records: readonly TranscriptRecord[], previous?: FullscreenRenderState): void {
    if (!records.length) {
      return;
    }
    this.groups.clear();
    // 新提问不影响已确认的上一轮；续写则需要重新确认原尾段。
    if (!isTurnBoundary(records[0])) {
      for (const [start, turn] of this.confirmedTurns) {
        if (turn.end === this.recordEndIndex) {
          this.confirmedTurns.delete(start);
        }
      }
    }
    if (!this.viewRecords) {
      const last = this.history.source.position(records[records.length - 1]);
      this.recordEndIndex = Math.max(this.recordEndIndex, last + 1);
    }
    if (previous?.pending?.kind === 'streaming') {
      for (const record of records) {
        if (record.role === 'reasoning_summary') {
          this.reasoningSummaries.set(record, {...record, text: previous.pending.reasoningText ?? ''});
        }
      }
    }
  }

  /** 工具结果会改变先前单独显示的调用；子运行终态还会改变外层报告。 */
  invalidateDependencies(records: readonly TranscriptRecord[]): Map<number, RenderRecord> {
    const ids = new Set<string>();
    for (const record of records) {
      if (record.role === 'tool_result') {
        ids.add(record.toolCallId);
      }
      if (record.role === 'subagent') {
        ids.add(record.parentToolCallId);
      }
    }
    const changed = new Map<number, RenderRecord>();
    if (!ids.size) {
      return changed;
    }
    for (const [index, unit] of this.renderRecords) {
      const first = unit.records[0];
      if ((first.role === 'tool_call' && ids.has(first.toolCallId)) ||
        (first.role === 'subagent' && ids.has(first.parentToolCallId))) {
        this.renderRecords.delete(index);
        changed.set(index, unit);
      }
    }
    return changed;
  }

  /** 取窗成功后才更新手动选择；等待读取期间结构可能已重新确认。 */
  commitProcess(process: TurnProcess): void {
    const index = process.id.index;
    const turn = this.knownTurn(index);
    if (turn?.process.id.index === index) {
      turn.process.expanded = process.expanded;
    }
    if (!process.expanded) {
      this.expandedProcesses.delete(index);
      this.expandedProcessIdentities.delete(index);
    } else {
      this.expandedProcesses.add(index);
      const record = this.history.source.resident(index, index + 1)?.[0];
      if (record) {
        this.expandedProcessIdentities.set(index, new WeakRef(record));
      }
    }
  }

  private async loadMissingRecords({start, end}: MissingRecordRange, signal: AbortSignal): Promise<boolean> {
    const {source} = this.history;
    let records: TranscriptRecord[];
    try {
      records = await source.read(start, end, signal);
    } catch {
      return false;
    }
    if (signal.aborted || source.generation() !== this.sessionGeneration || end > source.count() || records.length !== end - start) {
      return false;
    }
    this.cacheRecords(start, records);
    return true;
  }

  /** 读取批次不是缓存身份。压缩只改变未命中时去哪里取，不改变已加载位置。 */
  private cacheRecords(start: number, records: TranscriptRecord[]): void {
    for (const record of records) {
      this.sourceRecords.set(start++, displaySource(record));
    }
  }

  /** 以驻留边界向两侧对齐。首批可能从负数开始，实际读取时再截到会话起点。 */
  private batchStart(index: number): number {
    return this.baseRecordIndex + Math.floor((index - this.baseRecordIndex) / BATCH) * BATCH;
  }

  /** 仅补齐本批中命中位置所在的连续缺口；不跨越已有来源重读或覆盖。 */
  private getRecordBatch(index: number, direction = 0) {
    const origin = this.batchStart(index);
    if (this.viewRecords) {
      if (this.renderState!.subagentView) {
        return {start: 0, records: this.renderState!.subagentView.records};
      }
      const offset = origin - this.firstRecordIndex;
      return {
        start: origin,
        records: this.viewRecords.slice(offset, offset + BATCH)
      };
    }
    // 补齐一侧后，同一批里原本分离的区间可能连通，不能再次拼入已扫描的另一侧。
    const left = direction > 0 ? index : Math.max(0, origin);
    const right = direction < 0 ? index + 1 : Math.min(this.recordEndIndex, origin + BATCH);
    let start = index, end = index + 1;
    const cached = this.sourceRecords.has(index);
    while (start > left && this.sourceRecords.has(start - 1) === cached) {
      start--;
    }
    while (end < right && this.sourceRecords.has(end) === cached) {
      end++;
    }
    if (!cached) {
      const resident = this.history.source.resident(start, end);
      if (resident) {
        this.cacheRecords(start, resident);
      } else {
        return {start, end};
      }
    }
    const records: TranscriptRecord[] = [];
    for (let i = start; i < end; i++) {
      records.push(this.sourceRecords.get(i)!);
    }
    return {start, records};
  }

  /** 按需扩展两端：同一过程不能切成残缺计数，跨轮子运行不能拆开判定中断或重复报告。 */
  private *collectEntryRange(index: number, read: boolean, turn?: Turn) {
    const chunk = this.getRecordBatch(index);
    if (!chunk.records) {
      yield {start: chunk.start, end: chunk.end};
      return;
    }
    let {start} = chunk;
    let end = start + chunk.records.length;
    let missingLeft = false;
    let missingRight = false;
    const state = this.renderState!;
    const needsTurnAnalysis = !turn && canFold(state);
    const leftParts: TranscriptRecord[][] = [chunk.records];
    const rightParts: TranscriptRecord[][] = [];

    // 每批都可能引入新的子任务。只根据父调用 ID 查询区间，避免为查找依赖读取全部正文。
    const parentCallIds = new Set<string>();
    const collectDependencies = (part: TranscriptRecord[]) => {
      for (const record of part) {
        if (record.role === 'subagent') {
          parentCallIds.add(record.parentToolCallId);
        }
        if (record.role === 'tool_result' && record.toolName === 'run_subagent') {
          parentCallIds.add(record.toolCallId);
        }
      }
    };
    collectDependencies(chunk.records);
    const mayHaveDependencies = (from: number, to: number) =>
      parentCallIds.size > 0 && !this.viewRecords && this.history.source.mayHaveSubagentRecords(parentCallIds, from, to);

    const hidden = (record: TranscriptRecord) =>
      (record.role === 'reasoning_summary' && !state.renderPreferences.showReasoningSummary) ||
      (state.mainTranscript?.compaction && isCompactionSummaryNotice(record));
    const visibleBoundary = (record: TranscriptRecord) => !hidden(record) && isTurnBoundary(record);

    // 左端保留轮次起点。没有子任务依赖时先在批内截取，避免为一个完整轮次补读更早的历史。
    while (start > this.firstRecordIndex) {
      const records = leftParts.at(-1)!;
      const first = records[0];
      const needsTurnStart = needsTurnAnalysis && start < this.activeTurnStartIndex && !isTurnBoundary(first);
      if (needsTurnStart && !parentCallIds.size) {
        const cut = records.findIndex(visibleBoundary);
        if (cut > 0 && start + cut <= index) {
          leftParts[leftParts.length - 1] = records.slice(cut);
          start += cut;
          break;
        }
      }
      const needsLeftContext = needsTurnStart || hidden(first) || first.role === 'tool_result';
      if (!mayHaveDependencies(0, start) && !needsLeftContext) {
        break;
      }

      const left = this.getRecordBatch(start - 1, -1);
      if (!left.records) {
        if (!read) {
          missingLeft = true;
          break;
        }
        yield {start: left.start, end: left.end};
        continue;
      }
      collectDependencies(left.records);
      leftParts.push(left.records);
      start = left.start;
    }

    // 右端不包含下一轮起点；若末条是工具调用，还要向后寻找配对结果。
    while (end < this.recordEndIndex) {
      const records = rightParts.at(-1) ?? leftParts[0];
      const offset = end - records.length;
      const last = records.at(-1)!;
      const needsTurnEnd = needsTurnAnalysis && end < this.activeTurnStartIndex && !isTurnBoundary(last);
      if (needsTurnEnd && !parentCallIds.size) {
        let cut = records.length - 1;
        while (cut >= 0 && offset + cut > index && !visibleBoundary(records[cut])) {
          cut--;
        }
        if (cut >= 0 && offset + cut > index) {
          if (rightParts.length) {
            rightParts[rightParts.length - 1] = records.slice(0, cut);
          } else {
            leftParts[0] = records.slice(0, cut);
          }
          end = offset + cut;
          break;
        }
      }
      const needsRightContext = needsTurnEnd || hidden(last) || last.role === 'tool_call';
      if (!mayHaveDependencies(end, this.recordEndIndex) && !needsRightContext) {
        break;
      }

      const right = this.getRecordBatch(end, 1);
      if (!right.records) {
        if (!read) {
          missingRight = true;
          break;
        }
        yield {start: right.start, end: right.end};
        continue;
      }
      collectDependencies(right.records);
      rightParts.push(right.records);
      end += right.records.length;
    }

    const records = leftParts.length === 1 && !rightParts.length
      ? leftParts[0] : leftParts.reverse().concat(rightParts).flat();
    return {
      start,
      end,
      records,
      missingLeft,
      missingRight,
      state,
      needsTurnAnalysis,
      hasSubagents: parentCallIds.size > 0
    };
  }

  /** 仅长依赖的范围扫描需要暂停。一次补齐后窗口重新查询，不逐批从头扫描同一过程。 */
  private async completeRange(scan: Iterator<MissingRecordRange>, first: MissingRecordRange, signal: AbortSignal) {
    let gap = first;
    while (true) {
      const loaded = await this.loadMissingRecords(gap, signal);
      if (!loaded || signal.aborted) {
        return false;
      }
      const next = scan.next();
      if (next.done) {
        return true;
      }
      gap = next.value;
    }
  }

  /** 仅复用覆盖当前位置的完整分组。缺口两侧的临时投影不能阻止后续主动补读。 */
  private planEntries(index: number, read: boolean, turn?: Turn): EntryGroup | MissingHistory {
    const batch = this.batchStart(index);
    const cached = this.groups.get(batch);
    if (cached && cached.start <= index && index < cached.end) {
      return cached;
    }
    const key = turn ? `turn:${batch}` : batch;
    if (turn) {
      const grouped = this.groups.get(key);
      if (grouped && grouped.start <= index && index < grouped.end) {
        return grouped;
      }
    }

    const scan = this.collectEntryRange(index, read, turn);
    const result = scan.next();
    if (!result.done) {
      // MissingHistory
      return {
        index,
        load: signal => this.completeRange(scan, result.value, signal)
      };
    }
    const range = result.value!;
    const {start, end, records, missingLeft, missingRight, state, needsTurnAnalysis, hasSubagents} = range;
    const incomplete = missingLeft || missingRight;

    const runs = createSubagentAppendRenderState();
    const active = getActiveSubagentRunIds(state.pending);
    // 主轮次仍在运行但本帧没有活动快照时，避免把最后一个子任务误判为中断。
    const mainTurnRunning = state.mainTranscript && state.mainTurnActive;
    if (hasSubagents && mainTurnRunning && !active.length) {
      const run = records.slice().reverse().find(record => record.role === 'subagent');
      if (run?.role === 'subagent') {
        active.push(run.runId);
      }
    }
    rebuildSubagentAppendState(runs, records, active);

    // 过滤和分组会改变顺序索引。先记住每条来源的有效位置，重复对象也要分开定位。
    const positions = new Map<TranscriptRecord, number>();
    const raw = records.map((record, i) => {
      let input = this.reasoningSummaries.get(record) ?? record;
      if (positions.has(input)) {
        input = {...input};
      }
      positions.set(input, start + i);
      return input;
    });
    const viewRecords = state.subagentView ? raw : filterParallelSubagentRecords(raw, runs.parallelRunIds);
    const visible = filterPendingSubagentToolCallRecords(viewRecords, runs).filter(record => {
      if (state.mainTranscript?.compaction && isCompactionSummaryNotice(record)) {
        return false;
      }
      if (record.role !== 'reasoning_summary') {
        return true;
      }
      return state.renderPreferences.showReasoningSummary && record.text.trim().length > 0;
    });
    const blocks = groupTranscriptRecords(visible, !incomplete, undefined, active[0]);
    const entries: PlannedEntry[] = blocks.map(block => {
      const record = getBlockRecords(block)[0];
      const index = positions.get(record)!;
      const id = {
        generation: this.sessionGeneration,
        index,
        revision: this.renderRevision * 0x100000000 + blockVariant(block)
      };
      return {id, record, block};
    });

    if (needsTurnAnalysis) {
      // 只把两端均可确认的轮次交给结构分析。摘要可能夹在两次工具之间，不能证明起点。
      // 唯一缺失的是已知原问题时，后续内容仍从完整的第一步开始。
      const partialStart = missingLeft && this.lastQuestionIndex !== start - 1;
      const first = partialStart ? entries.findIndex(entry => isTurnBoundary(entry.record)) : 0;
      let limit = entries.length;
      if (missingRight) {
        limit--;
        while (limit > 0 && !isTurnBoundary(entries[limit].record)) {
          limit--;
        }
      }
      if (first >= 0 && first < limit) {
        const turnEnd = entries[limit]?.id.index ?? end;
        const turns = identifyTurns(entries.slice(first, limit), turnEnd, this.activeTurnStartIndex, this.expandedProcesses);
        for (const confirmed of turns) {
          if (!confirmed.process.expanded && !this.confirmedTurns.has(confirmed.start)) {
            this.foldRevision++;
          }
          this.confirmedTurns.set(confirmed.start, confirmed);
        }
      }
    }
    const group = {start, end, entries, knownOnly: Boolean(turn)};
    if (!incomplete) {
      this.groups.set(key, group);
    }
    return group;
  }

  private renderEntry(entry: PlannedEntry): DisplayItem {
    const {id, block, turn} = entry;
    let unit = this.renderRecords.get(id.index);
    if (unit?.id.revision !== id.revision) {
      unit = {
        id,
        records: getBlockRecords(block).map(displaySource)
      };
    }
    unit.turn = turn;
    this.renderRecords.set(id.index, unit);
    return {
      source: {kind: 'record', id},
      renderedLines: getRenderedLines(unit, block, this.renderState!)
    };
  }

  /** 复核同一位置的运行，不能把收起标题或过滤后的相邻记录当成旧过程栏。 */
  getRunItem(index: number, runId?: string): DisplayItem | undefined {
    const next = this.openCursor(index, false, {read: false});
    let item = next();
    if (item && 'source' in item && item.process?.expanded) {
      item = next();
    }
    if (!item || !('source' in item) || item.source.kind !== 'record' || item.source.id.index !== index) {
      return;
    }
    const current = this.renderRecords.get(index)?.records[0];
    if (runId !== undefined && (current?.role !== 'subagent' || current.runId !== runId)) {
      return;
    }
    return item;
  }

  /** 流式交接只可能指向单条正式记录。未改写的前缀由窗口逐行验证。 */
  getSettledItem(record: TranscriptRecord): DisplayItem | undefined {
    const index = this.viewRecords
      ? this.firstRecordIndex + this.viewRecords.lastIndexOf(record)
      : this.history.source.position(record);
    if (index < this.firstRecordIndex ||
      (record.role === 'reasoning_summary' && !this.renderState!.renderPreferences.showReasoningSummary)) {
      return;
    }
    const id = {
      generation: this.sessionGeneration,
      index,
      revision: this.renderRevision * 0x100000000
    };
    return this.renderEntry({
      id,
      record,
      block: {kind: 'record', record: this.reasoningSummaries.get(record) ?? record}
    });
  }

  /** 游标只在一次同步取窗内有效。组内移动下标，跨组重新按有效位置查询。 */
  openCursor(index: number, up: boolean, {read, preview}: TraversalOptions) {
    const direction = up ? -1 : 1;
    let entries: PlannedEntry[] = [];
    let offset = 0;
    let origin = index;
    let scope: Turn | undefined;
    const processOf = (turn?: Turn) => {
      if (!turn) {
        return;
      }
      if (preview?.id.index === turn.process.id.index) {
        return preview;
      }
      return this.confirmedTurns.get(turn.start)?.process ?? turn.process;
    };

    // 展开时同一步可能同时带标题和收起入口。按需取出，不为屏外步骤排版。
    const pending: (PlannedEntry | DisplayItem)[] = [];
    return (): DisplayItem | MissingHistory | undefined => {
      while (!pending.length) {
        if (!entries[offset]) {
          if (index < this.firstRecordIndex || index >= this.recordEndIndex) {
            return;
          }
          // 独立视图的整个运行是一个块，命中时不必再扫描事件列表。
          const run = this.renderState!.subagentView && this.renderRecords.get(0);
          if (run?.renderedLines) {
            index = up ? -1 : this.recordEndIndex;
            return {
              source: {kind: 'record', id: run.id},
              renderedLines: run.renderedLines
            };
          }
          const cached = this.renderRecords.get(index);
          const known = canFold(this.renderState!) ? this.knownTurn(index, cached?.turn) : undefined;
          const process = processOf(known);
          if (process && !process.expanded && inProcess(index, process)) {
            index = up ? process.id.index - 1 : process.end;
            return this.buildProcessControl(process, false);
          }
          const group = this.planEntries(index, read, known);
          if (!('entries' in group)) {
            return group;
          }
          entries = group.entries;
          offset = up ? entries.length - 1 : 0;
          origin = index;
          scope = group.knownOnly ? known : undefined;
          index = nextGroupIndex(group, origin, up, scope);
          continue;
        }
        let entry = entries[offset];
        offset += direction;
        const position = entry.id.index;
        if (scope) {
          if (up ? position > origin : position < origin) {
            continue;
          }
          if (up ? position <= index : position >= index) {
            entries = [];
            continue;
          }
          entry = {...entry, turn: scope};
        }
        const process = processOf(entry.turn);
        // 分组可能越过查询起点；折叠标题代表整段，不能只按第一步的位置判断。
        const inside = process && inProcess(position, process);
        if (inside && !process.expanded) {
          if (up ? process.id.index > origin : process.end <= origin) {
            continue;
          }
          while (entries[offset]?.turn === entry.turn && inProcess(entries[offset].id.index, process)) {
            offset += direction;
          }
          return this.buildProcessControl(process, false);
        }
        if (up ? position > origin : position < origin) {
          continue;
        }
        if (!inside) {
          return this.renderEntry(entry);
        }
        if (position === (up ? process.last : process.id.index)) {
          pending.push(this.buildProcessControl(process, up));
        }
        pending.push(entry);
        if (position === (up ? process.id.index : process.last)) {
          pending.push(this.buildProcessControl(process, !up));
        }
      }
      const item = pending.shift()!;
      return 'block' in item ? this.renderEntry(item) : item;
    };
  }

  private knownTurn(index: number, turn?: Turn): Turn | undefined {
    if (turn && this.confirmedTurns.get(turn.start) === turn) {
      return turn;
    }
    for (const current of this.confirmedTurns.values()) {
      if (current.start <= index && index < current.end) {
        return current;
      }
    }
    return undefined;
  }

  /** 关闭控件时选中的记录可能从未分析过轮次。只核验内存里的结构，不读盘、不排版。 */
  isRecordVisible(index: number): boolean {
    if (!canFold(this.renderState!) || index >= this.activeTurnStartIndex) {
      return true;
    }
    let turn = this.knownTurn(index, this.renderRecords.get(index)?.turn);
    if (!turn) {
      const group = this.planEntries(index, false);
      if (!('entries' in group)) {
        return false;
      }
      const entry = group.entries.find(item => item.id.index === index);
      if (!entry) {
        return false;
      }
      turn = entry.turn;
    }
    return !turn || turn.process.expanded || !inProcess(index, turn.process);
  }

  /** 控件隐藏时保留过程末端的阅读位置，零高窗口也能从已确认的轮次恢复。 */
  hiddenCloseIndex(index: number): number | undefined {
    if (canFold(this.renderState!)) {
      return;
    }
    const process = this.knownTurn(index)?.process;
    if (process?.id.index === index) {
      return process.end < this.recordEndIndex ? process.end : process.last;
    }
    return undefined;
  }

  /** 两端控件共用首步身份，但收起入口紧跟末步。 */
  controlIndex(index: number, edge: 'title' | 'close'): number | undefined {
    if (!canFold(this.renderState!)) {
      return;
    }
    const process = this.knownTurn(index)?.process;
    if (process?.id.index !== index) {
      return;
    }
    if (edge === 'title') {
      return index;
    }
    return process.expanded ? process.last : undefined;
  }

  private buildProcessControl(process: TurnProcess, closing: boolean): DisplayItem {
    return {
      source: {kind: 'process', id: process.id, edge: closing ? 'close' : 'title'},
      renderedLines: renderProcessControlLines(process, closing, this.renderState!),
      process
    };
  }

  /** 仅跟随态收缩。保留近尾与可见块的来源，不把折叠跨度当成可见正文。 */
  trimCache(lines: readonly VisibleLine[]): void {
    const floor = this.recordEndIndex - FOLLOW_RECORDS;
    if (floor <= 0) {
      return;
    }
    // 计划借用来源对象。随来源一起释放，不能经分组间接保留冷记录。
    for (const [key, group] of this.groups) {
      if (group.start < floor) {
        this.groups.delete(key);
      }
    }
    const keep = new Set<number>();
    const controls = new Set<number>();
    for (const {source} of lines) {
      if (source.kind === 'record') {
        keep.add(source.id.index);
      }
      if (source.kind === 'process') {
        controls.add(source.id.index);
      }
    }
    if (canFold(this.renderState!)) {
      this.foldedTailPositions.clear();
      if (controls.size) {
        for (const index of keep) {
          this.foldedTailPositions.add(index);
        }
      }
    } else {
      // 关闭控件后末屏只能看到较晚的工具，重开时仍要从内存恢复先前的折叠末屏。
      for (const index of this.foldedTailPositions) {
        keep.add(index);
      }
    }
    for (const [start, turn] of this.confirmedTurns) {
      if (controls.has(turn.process.id.index)) {
        this.foldedTailPositions.add(start);
      }
      if (turn.end > floor || this.foldedTailPositions.has(start) || keep.has(start)) {
        keep.add(start);
      } else {
        this.confirmedTurns.delete(start);
      }
    }
    const dependencies = new Set<TranscriptRecord>();
    for (const [index, unit] of this.renderRecords) {
      if (index < floor && !keep.has(index)) {
        this.renderRecords.delete(index);
      } else if (!this.viewRecords && unit.records.length > 1) {
        for (const record of unit.records) {
          dependencies.add(record);
        }
      }
    }
    for (const [index, record] of this.sourceRecords) {
      if (index < floor && !keep.has(index) && !dependencies.has(record)) {
        this.sourceRecords.delete(index);
      }
    }
  }
}
