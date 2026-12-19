/** 每个标签独有的只读历史源。常驻区直接切片，只有跨过压缩边界才打开日志。 */
import {JournalAdvancedError, TranscriptJournalReader} from '../../persistence/transcript-journal-reader';
import type {TranscriptContext} from '../state/transcript-context';
import type {TranscriptRecord} from '../../types/transcript';

const MAX_ATTEMPTS = 3;

export class TranscriptHistorySource {
  private indexGeneration?: number;
  private journalReader = new TranscriptJournalReader();

  constructor(private readonly context: TranscriptContext) {}

  /** 当前有效记录总数，包含已释放的压缩前缀。 */
  count(): number {
    return this.context.getRecordCount();
  }

  /** 异步返回时用当前代次校验，不依赖索引上一次同步的时间。 */
  generation(): number {
    return this.context.getSessionGeneration();
  }

  /** 只借用完整驻留的区间，未命中由异步读取负责。 */
  resident(start: number, end: number): TranscriptRecord[] | undefined {
    const base = this.context.baseRecordIndex;
    if (start < base || end > this.count()) return;
    return this.context.getResidentRecords().slice(start - base, end - base);
  }

  /** 中断时可能先一次落库再逐条通知，不能用记录总数推算位置。 */
  position(record: TranscriptRecord): number {
    const offset = this.context.getResidentRecords().lastIndexOf(record);
    return offset < 0 ? -1 : this.context.baseRecordIndex + offset;
  }

  /** 尺寸、主题、预算变化不改变记录位置；只在逻辑会话更换时解除旧索引。 */
  syncSession(): void {
    const generation = this.generation();

    if (this.indexGeneration !== undefined && generation !== this.indexGeneration) {
      this.reset();
    }

    this.indexGeneration = generation;
  }

  /** 过时任务只能向原实例发布结果。 */
  reset(): void {
    this.journalReader = new TranscriptJournalReader();
  }

  /** 启动前就失败的委派没有过程栏；只检查元数据，不为寻找不存在的另一端回放正文。 */
  mayHaveSubagentRecords(ids: ReadonlySet<string>, start: number, end: number): boolean {
    const {baseRecordIndex: base, currentSession} = this.context;

    if (start < base) {
      const releasedEnd = Math.min(end, base);
      if (!currentSession || this.journalReader.mayHaveSubagentRecords(ids, start, releasedEnd, currentSession.sequence)) {
        return true;
      }
    }

    if (end <= base) {
      return false;
    }

    // 从两侧向内检查，连续过程的下一条通常就在靠近本批的端点。
    const resident = this.context.getResidentRecords();
    const first = Math.max(start, base);
    const length = end - first;

    for (let n = 0; n < length; n++) {
      const offset = Math.floor(n / 2);
      const i = n % 2 ? end - 1 - offset : first + offset;
      const record = resident[i - base];
      if (record.role === 'subagent' && ids.has(record.parentToolCallId)) {
        return true;
      }
      if (record.role === 'tool_result' && record.toolName === 'run_subagent' && ids.has(record.toolCallId)) {
        return true;
      }
    }

    return false;
  }

  /** 按完整记录位置读取半开区间；读取期间发生压缩时重新从当前边界切分。 */
  async read(start: number, end: number, signal: AbortSignal): Promise<TranscriptRecord[]> {
    const context = this.context;
    this.syncSession();
    const generation = this.indexGeneration;

    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      signal.throwIfAborted();

      const base = context.baseRecordIndex;
      const recordCount = this.count();

      if (
        start < 0 ||
        end < start ||
        end > recordCount ||
        generation !== this.generation()
      ) {
        throw new Error('会话历史位置已失效');
      }

      // 直接从内存中读取
      const resident = this.resident(start, end);
      if (resident) return resident;

      const filePath = context.getCurrentSessionJournalPath();
      const session = context.currentSession;

      if (!filePath || !session) {
        throw new Error('未找到会话日志');
      }

      const {sessionId, sequence} = session;
      let older: TranscriptRecord[];

      try {
        older = await this.journalReader.read(
          {filePath, sessionId, sequence, recordCount},
          start,
          Math.min(base, end),
          signal
        );
      } catch (error) {
        // 正常追加也会改变文件版本；只有确实提交了新操作才允许换快照重试。
        if (
          error instanceof JournalAdvancedError &&
          context.currentSession?.sessionId === sessionId &&
          context.currentSession.sequence > sequence
        ) {
          continue;
        }

        throw error;
      }

      signal.throwIfAborted();

      if (generation !== this.generation()) {
        throw new Error('会话已切换');
      }

      if (base !== context.baseRecordIndex || context.currentSession?.sequence !== sequence) {
        continue;
      }

      return end <= base
        ? older
        : older.concat(context.getResidentRecords().slice(0, end - base));
    }

    throw new Error('会话历史持续变化，请再次滚动重试');
  }
}
