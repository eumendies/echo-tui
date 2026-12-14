/** 从共享排版器实际输出的块标记过程边界；不读取已省略的正文，也不从 ANSI 文本反推角色。 */
import type {TranscriptRecord} from '../../types/transcript';

type TurnIdentity = {
  expanded: boolean; // 只属于本渲染器；区间和控件均不反向引用用户记录或附件。
};

export type TurnRange = {
  identity: TurnIdentity; // 重排前后复用的开合状态。
  start: number; // 过程在原始缓冲中的首行。
  end: number; // 末步之后的第一行，不包含回答和末尾提示。
  calls: number[]; // 可展开的外层调用首行，相对 start；头部裁剪时一并移除计数。
};

/** 预算回放与增量追加共用同一套边界；只保留行号和弱键关联的轻量开合状态。 */
export class TurnRanges {
  private readonly identities = new WeakMap<TranscriptRecord, TurnIdentity>();
  private segmentStart = 0; // 提问或独立边界之后的首行。只有工具活动才能确认前面的正文是中间说明。
  private segments: TurnRange[] = []; // 即时引导等可将同一轮分为多段，整轮结束后再一起发布。
  ranges: TurnRange[] = [];
  open: TurnRange | null = null;

  /** 重排时舍弃旧行号，仍驻留的记录可找回本标签的开合选择。 */
  reset(): void {
    this.ranges.length = 0;
    this.segments.length = 0;
    this.open = null;
    this.segmentStart = 0;
  }

  /** 同一驻留记录只作弱键，压缩逐出后仍可用已有行和轻量身份操作控件。 */
  private identityFor(record: TranscriptRecord): TurnIdentity {
    const identity = this.identities.get(record) ?? {expanded: false};
    this.identities.set(record, identity);
    return identity;
  }

  /** 用户消息划界；缺少提问的驻留后缀从首个保留块起算。 */
  private begin(identity: TurnIdentity, start: number): TurnRange {
    this.closeSegment();
    this.segmentStart = start;
    this.open = {identity, start, end: start, calls: []};
    return this.open;
  }

  /** 只让明确的工具活动收进之前的中间说明。单独的迟到摘要不能吞掉已经出现的回答。 */
  append(record: TranscriptRecord, start: number, end: number): void {
    if (record.role === 'user' || record.role === 'shell' || record.role === 'compaction_notice' || record.role === 'error') {
      this.begin(this.identityFor(record), end);
      return;
    }
    const turn = this.open ?? this.begin(this.identityFor(record), start);
    if (record.role === 'reasoning_summary') {
      if (record.text.trim()) this.markReasoning(start, end);
    } else if (record.role === 'tool_call' || record.role === 'tool_result' || record.role === 'subagent') {
      // 摘要之间即使隔着正文，后续工具也确认它们属于同一个过程。
      turn.start = this.segmentStart;
      if (record.role === 'tool_call') turn.calls.push(start - turn.start);
      turn.end = end;
    }
  }

  /** 首段摘要可从正文之后起算。已有过程时只接连续摘要，不越过正文，也不提前拆段。 */
  markReasoning(start: number, end: number): void {
    const turn = this.open;
    if (!turn || end <= start) return;
    if (start > turn.end) {
      if (turn.end > turn.start) return;
      turn.start = start;
    }
    turn.end = end;
  }

  /** 用户消息等只分段，不代表整个模型轮次已经结束。 */
  private closeSegment(): void {
    if (this.open && this.open.end > this.open.start) this.segments.push(this.open);
    this.open = null;
  }

  /** 只有结束后才能生成折叠入口；没有可见过程时不需要重建行映射。 */
  finish(): boolean {
    this.closeSegment();
    if (!this.segments.length) return false;
    for (const range of this.segments) this.ranges.push(range);
    this.segments.length = 0;
    return true;
  }

  /** 历史前插 banner 或头部裁剪时平移行号，裁掉整段后不保留孤立控件。 */
  shift(delta: number): void {
    if (!delta) return;
    const shift = (range: TurnRange) => {
      const start = range.start + delta;
      if (start < 0) range.calls = range.calls.map(row => row + start).filter(row => row >= 0);
      range.start = Math.max(0, start);
      range.end = Math.max(0, range.end + delta);
      return range.end > range.start;
    };
    if (this.open) {
      this.segmentStart = Math.max(0, this.segmentStart + delta);
      shift(this.open);
    }
    this.segments = this.segments.filter(shift);
    this.ranges = this.ranges.filter(shift);
  }
}
