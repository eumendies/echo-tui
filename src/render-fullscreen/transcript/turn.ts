/** 轮次只扫描有效来源，折叠决策不依赖排版行数。 */
import {resolveFooterTheme, tokenText} from '../../render/colors';
import {displayWidth, safeRenderWidth} from '../../render/layout';
import type {FullscreenRenderState} from '../../types/render';
import type {TranscriptRecord} from '../../types/transcript';
import type {RecordId} from './record';

export type TurnProcess = {
  id: RecordId; // 首条过程记录的身份，同时用于两端控件。
  last: number; // 末步的主来源；配对或分组时不一定是 end - 1。
  end: number; // 末步之后，不含最终回答。
  calls: number; // 仅计外层工具调用。
  expanded: boolean; // 手动展开选择，不受鼠标临时关闭影响。
};
export type Turn = {
  start: number; // 有效来源起点。
  end: number; // 轮次右开边界。
  process: TurnProcess; // 一段对应一个已确认的过程，即时引导另起一段。
};
export type TurnEntry = {
  id: RecordId; // 由分页器确认，跳过已组合和过滤的记录。
  record: TranscriptRecord; // 本次结构分析借用的主来源。
  turn?: Turn; // 所属轮次。
};

const CLOSE = '▴ 收起运行过程';
export function canFold(state: FullscreenRenderState): boolean {
  return Boolean(state.mainTranscript && state.mouseInteractionEnabled && safeRenderWidth(state.width) >= displayWidth(CLOSE));
}

export function isTurnBoundary(record: TranscriptRecord): boolean {
  return record.role === 'user' || record.role === 'shell' || record.role === 'error' || record.role === 'compaction_notice';
}

/** 工具使之前的说明成为过程；仅有迟到摘要时，不能越过已经结束的回答。 */
export function identifyTurns(entries: TurnEntry[], end: number, activeStart: number, expanded: ReadonlySet<number>): Turn[] {
  const completed: Turn[] = [];
  for (let i = 0; i < entries.length && entries[i].id.index < activeStart;) {
    const first = i;
    if (isTurnBoundary(entries[i].record)) i++;
    const begin = i;
    let start = i, last = i, calls = 0;
    while (i < entries.length && !isTurnBoundary(entries[i].record) && entries[i].id.index < activeStart) {
      const entry = entries[i];
      const {role} = entry.record;
      if (role === 'tool_call' || role === 'tool_result' || role === 'subagent') {
        if (role === 'tool_call') calls++;
        start = begin;
        last = i + 1;
      } else if (role === 'reasoning_summary' && entry.record.text.trim() && (last === start || last === i)) {
        if (last === start) start = i;
        last = i + 1;
      }
      i++;
    }
    if (last <= start) continue;
    const id = entries[start].id;
    const turn: Turn = {
      start: entries[first].id.index, end: entries[i]?.id.index ?? end,
      process: {id, last: entries[last - 1].id.index, end: entries[last]?.id.index ?? end,
        calls, expanded: expanded.has(id.index)}
    };
    for (let j = first; j < i; j++) entries[j].turn = turn;
    completed.push(turn);
  }
  return completed;
}

export function renderProcessControlLines(process: TurnProcess, closing: boolean, state: FullscreenRenderState): string[] {
  const title = `${process.expanded ? '▾' : '▸'} 运行过程`;
  const stats = process.calls ? ` · ${process.calls} 次工具调用` : '';
  const label = closing ? CLOSE : displayWidth(title + stats) <= safeRenderWidth(state.width) ? title + stats : title;
  return [tokenText(resolveFooterTheme(state.theme), 'muted', label), ''];
}
