import type {BigIntStats} from 'node:fs';
import {open, stat, type FileHandle} from 'node:fs/promises';

import type {TranscriptJournalEntry, TranscriptRecord} from '../types/transcript';
import {
  JOURNAL_READ_CHUNK_BYTES,
  parseTranscriptJournalEntry,
  parseTranscriptJournalStart
} from './transcript-journal';

type Snapshot = {
  filePath: string; // 已提交 journal 的路径，分页器不创建或修复文件。
  sessionId: string; // 必须与首个非空行声明的会话一致。
  sequence: number; // 最后一条有效操作的序号，空会话为零。
  recordCount: number; // 完整有效历史长度，包含压缩边界之前的记录。
};

type Interval = {
  start: number; // 追加时的逻辑起点。
  end: number; // 经后续截断后仍存活的右开边界。
  offset: number; // 顶层操作行的起始字节位置。
  length: number; // 不含换行符的原始字节数。
  sequence: number; // 回读时用于核对定位的操作序号。
  subIndex: number; // batch 内的操作下标，独立追加为零。
};

type SubagentSpan = {
  start: number; // 连续同一外层调用的第一条过程记录或结果。
  end: number; // 不含此位置；撤销时与正文区间一起裁短。
  callId: string; // 关联过程栏与外层结果，不保留事件或报告正文。
};

type PageIndex = Snapshot & {
  version: BigIntStats; // 建索引时描述符指向的文件版本。
  intervals: Interval[]; // 按逻辑位置排列的非空区间，不保留解析出的行或记录。
  links: SubagentSpan[]; // 仅子运行需要跨批查找另一端，连续事件共用一个位置区间。
  historyDepth: number; // 跨行、跨次追加校验 checkpoint 出栈所需的栈深。
  canAppend: boolean; // 只有无损坏且以换行结束的前缀才可从旧文件末尾续读。
};

function sameFile(a: BigIntStats, b: BigIntStats): boolean {
  return a.dev === b.dev && a.ino === b.ino && a.birthtimeNs === b.birthtimeNs;
}

function sameVersion(a: BigIntStats, b: BigIntStats): boolean {
  return sameFile(a, b) && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
}

/** 固定读取窗口，短读时继续补齐，不能把读到一半的文件截断当作可忽略的坏尾。 */
async function readWindow(
  file: FileHandle,
  offset: number,
  length: number,
  signal: AbortSignal
): Promise<Buffer> {
  const buffer = Buffer.allocUnsafe(length);
  let filled = 0;

  while (filled < length) {
    signal.throwIfAborted();

    const {bytesRead} = await file.read(
      buffer,
      filled,
      Math.min(length - filled, JOURNAL_READ_CHUNK_BYTES),
      offset + filled
    );
    signal.throwIfAborted();

    if (bytesRead === 0) {
      throw new Error('Transcript journal truncated during read.');
    }

    filled += bytesRead;
  }

  return buffer;
}

/** 在原始字节上找换行，整行拼齐再解码，避免跨块 UTF-8 字符造成偏移漂移。 */
async function* journalLines(file: FileHandle, start: number, end: number, signal: AbortSignal) {
  let offset = start;
  let parts: Buffer[] = [];

  for (let position = start; position < end; position += JOURNAL_READ_CHUNK_BYTES) {
    const chunk = await readWindow(
      file,
      position,
      Math.min(end - position, JOURNAL_READ_CHUNK_BYTES),
      signal
    );

    let from = 0;
    let newline = chunk.indexOf(10);

    while (newline !== -1) {
      const head = chunk.subarray(from, newline);
      const bytes = parts.length ? Buffer.concat([...parts, head]) : head;
      parts = [];

      yield {offset, length: bytes.length, text: bytes.toString('utf8').trim()};

      from = newline + 1;
      offset = position + from;
      newline = chunk.indexOf(10, from);
    }

    if (from < chunk.length) {
      parts.push(chunk.subarray(from));
    }
  }

  if (parts.length) {
    yield {offset, length: end - offset, text: Buffer.concat(parts).toString('utf8').trim()};
  }
}

/** 只替换最后一个区间，不修改并发读者仍持有的旧快照。 */
function truncateSpans<T extends {start: number; end: number}>(spans: T[], end: number): void {
  while (spans.length && spans[spans.length - 1].start >= end) {
    spans.pop();
  }

  const last = spans.at(-1);
  if (last && last.end > end) {
    spans[spans.length - 1] = {...last, end};
  }
}

/** 只索引与过程栏有关的身份；大批次中的连续事件也只占一个区间。 */
function indexSubagents(links: SubagentSpan[], records: TranscriptRecord[], start: number): void {
  for (const [i, record] of records.entries()) {
    const callId = record.role === 'subagent'
      ? record.parentToolCallId
      : record.role === 'tool_result' && record.toolName === 'run_subagent'
        ? record.toolCallId
        : undefined;

    if (callId === undefined) {
      continue;
    }

    const position = start + i;
    const last = links.at(-1);
    if (last?.callId === callId && last.end === position) {
      links[links.length - 1] = {...last, end: position + 1};
    } else {
      links.push({start: position, end: position + 1, callId});
    }
  }
}

/** 只投影会影响记录位置或后续操作合法性的状态；压缩只改变上下文，不删除历史。 */
function applyEntry(
  index: PageIndex,
  entry: TranscriptJournalEntry,
  offset: number,
  length: number
): void {
  if (entry.seq !== index.sequence + 1) {
    throw new Error('Invalid transcript sequence.');
  }

  const operations = entry.op === 'batch' ? entry.operations : [entry];
  const {intervals} = index;

  for (const [subIndex, operation] of operations.entries()) {
    switch (operation.op) {
      case 'append_records': {
        const start = index.recordCount;
        indexSubagents(index.links, operation.records, start);
        index.recordCount += operation.records.length;

        if (index.recordCount > start) {
          intervals.push({
            start,
            end: index.recordCount,
            offset,
            length,
            sequence: entry.seq,
            subIndex
          });
        }

        break;
      }

      case 'truncate_records': {
        const end = operation.recordCount;

        if (end > index.recordCount) {
          throw new Error('Invalid transcript truncation.');
        }

        truncateSpans(intervals, end);
        truncateSpans(index.links, end);
        index.recordCount = end;
        break;
      }

      case 'set_change_history':
        index.historyDepth = operation.changeHistory.length;
        break;

      case 'push_change_checkpoint':
        index.historyDepth++;
        break;

      case 'pop_change_checkpoint':
        if (!index.historyDepth) {
          throw new Error('Invalid transcript checkpoint pop.');
        }

        index.historyDepth--;
        break;
    }
  }

  index.sequence = entry.seq;
}

async function buildIndex(
  file: FileHandle,
  version: BigIntStats,
  snapshot: Snapshot,
  previous: PageIndex | undefined,
  signal: AbortSignal
): Promise<PageIndex> {
  // store 只在原文件上追加；修复、改写通过 rename 替换。缩短、同长改写或序号回退都重新校验首行。
  const base = previous?.filePath === snapshot.filePath &&
    previous.sessionId === snapshot.sessionId &&
    sameFile(previous.version, version)
      ? previous
      : undefined;

  if (base && sameVersion(base.version, version)) {
    return base;
  }

  const resume = base?.canAppend && version.size > base.version.size && snapshot.sequence > base.sequence;

  // 候选索引私有，截短区间时替换而非修改旧对象，失败的 batch 或取消都不会污染并发读者。
  const index: PageIndex = resume
    ? {...base, version, intervals: base.intervals.slice(), links: base.links.slice()}
    : {
        ...snapshot,
        version,
        sequence: 0,
        recordCount: 0,
        historyDepth: 0,
        intervals: [],
        links: [],
        canAppend: false
      };

  let headerSeen = Boolean(resume);
  let pendingTail = false;
  const size = Number(version.size);
  const from = resume ? Number(base.version.size) : 0;

  for await (const {offset, length, text} of journalLines(file, from, size, signal)) {
    signal.throwIfAborted();
    index.canAppend = offset + length < size;

    if (!text) {
      continue;
    }

    if (pendingTail) {
      throw new Error('Corrupt transcript journal before end of file.');
    }

    if (!headerSeen) {
      const header = parseTranscriptJournalStart(text);

      if (!header || header.sessionId !== snapshot.sessionId) {
        throw new Error('Invalid transcript session header.');
      }

      headerSeen = true;
      continue;
    }

    const entry = parseTranscriptJournalEntry(text);

    if (!entry) {
      // 与完整回放一致，只有结构无效的最后一条非空行可忽略，不能放过合法结构中的操作错误。
      pendingTail = true;
      continue;
    }

    applyEntry(index, entry, offset, length);
  }

  if (!headerSeen) {
    throw new Error('Missing transcript session header.');
  }
  if (pendingTail) {
    index.canAppend = false;
  }

  return index;
}

async function readPage(
  file: FileHandle,
  intervals: Interval[],
  start: number,
  end: number,
  signal: AbortSignal
): Promise<TranscriptRecord[]> {
  let low = 0;
  let high = intervals.length;

  while (low < high) {
    const mid = Math.floor((low + high) / 2);

    if (intervals[mid].end <= start) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }

  const records: TranscriptRecord[] = [];

  // 同一 batch 的存活区间必然相邻，整行只回读一次。
  let i = low;
  let window: Buffer | undefined;
  let windowStart = 0;

  while (records.length < end - start) {
    const {offset, length, sequence} = intervals[i];
    signal.throwIfAborted();

    // 连续写入的过程事件通常各占一行。合并相邻行的 I/O，不跨越已撤销的操作，
    // 也不为整段过程分配大缓冲；只有单条日志行本身超大时才单独读完整行。
    if (!window || offset + length > windowStart + window.length) {
      let limit = offset + length;
      for (let j = i + 1; j < intervals.length && intervals[j].start < end; j++) {
        const next = intervals[j];
        const nextEnd = next.offset + next.length;
        if (next.offset > limit + 1 || nextEnd - offset > JOURNAL_READ_CHUNK_BYTES) {
          break;
        }

        limit = nextEnd;
      }

      windowStart = offset;
      window = await readWindow(file, offset, limit - offset, signal);
    }

    const from = offset - windowStart;
    const bytes = window.subarray(from, from + length);
    const entry = parseTranscriptJournalEntry(bytes.toString('utf8').trim());

    if (entry?.seq !== sequence) {
      throw new Error('Transcript entry changed during read.');
    }

    do {
      const interval = intervals[i++];
      const op = entry.op === 'batch' ? entry.operations[interval.subIndex] : entry;

      if (op?.op !== 'append_records' || op.records.length < interval.end - interval.start) {
        throw new Error('Transcript interval changed during read.');
      }

      for (let j = Math.max(start, interval.start); j < Math.min(end, interval.end); j++) {
        records.push(op.records[j - interval.start]);
      }
    } while (intervals[i]?.sequence === sequence && intervals[i].start < end);
  }

  return records;
}

/** 文件在快照之后继续追加，调用方可在确认提交序号推进后换快照。 */
export class JournalAdvancedError extends Error {}

/** 仅复用已解析的定位元数据；每次返回正文前仍须核对提交快照与文件版本。 */
export class TranscriptJournalReader {
  private index?: PageIndex;

  /** 只在扩展跨批依赖时查询。尚未定位的范围不能据此判定没有关联记录。 */
  mayHaveSubagentRecords(ids: ReadonlySet<string>, start: number, end: number, sequence: number): boolean {
    const index = this.index;
    return !index || index.sequence !== sequence || index.links.some(link =>
      link.end > start && link.start < end && ids.has(link.callId)
    );
  }

  async read(
    snapshot: Snapshot,
    start: number,
    end: number,
    signal: AbortSignal
  ): Promise<TranscriptRecord[]> {
    signal.throwIfAborted();

    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start < 0 ||
      end < start ||
      end > snapshot.recordCount
    ) {
      throw new RangeError('Invalid transcript page range.');
    }

    const {filePath, sessionId, sequence, recordCount} = snapshot;
    const expected = {filePath, sessionId, sequence, recordCount};
    const previous = this.index;

    try {
      const file = await open(expected.filePath, 'r');
      let index: PageIndex;
      let records: TranscriptRecord[] | undefined;

      try {
        const version = await file.stat({bigint: true});
        index = await buildIndex(file, version, expected, previous, signal);

        if (index.sequence === expected.sequence && index.recordCount === expected.recordCount) {
          records = await readPage(file, index.intervals, start, end, signal);
        } else if (!index.canAppend || index.sequence <= expected.sequence) {
          throw new Error('Transcript journal does not match snapshot.');
        }
      } finally {
        await file.close();
      }

      // 再查路径而不是旧描述符，识别读取期间发生的原子替换。
      const current = await stat(expected.filePath, {bigint: true});
      signal.throwIfAborted();

      const appended = index.canAppend && sameFile(index.version, current) && current.size > index.version.size;

      if (!appended && !sameVersion(index.version, current)) {
        throw new Error('Transcript journal changed during read.');
      }

      // 打开前已追加，或读页期间原文件继续增长：只复用已解析的完整前缀，不返回过时正文。
      if (this.index === previous) {
        this.index = index;
      }

      if (!records || appended) {
        throw new JournalAdvancedError('Transcript journal changed since snapshot.');
      }

      return records;
    } catch (error) {
      signal.throwIfAborted();

      if (!(error instanceof JournalAdvancedError) && this.index === previous) {
        this.index = undefined;
      }

      throw error;
    }
  }
}
