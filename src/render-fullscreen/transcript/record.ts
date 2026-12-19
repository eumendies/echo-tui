/** 展示单元、临时段和控件都使用内容位置。只有正式记录参与历史寻址。 */
import {renderTranscriptBlock, splitRenderedBlock, type TranscriptBlock} from '../../render/transcript-renderer';
import type {FullscreenRenderState} from '../../types/render';
import type {TranscriptRecord} from '../../types/transcript';
import type {Turn} from './turn';

export type RecordId = {
  generation: number; // 逻辑会话代次，普通压缩不改变。
  index: number; // 主来源的有效位置，不是展示单元的序号。
  revision: number; // 同号替换或分组改变时失效。
};

export type ContentId =
  | {kind: 'record'; id: RecordId} // 正式块，以第一条来源定位。
  | {kind: 'process'; id: RecordId; edge: 'title' | 'close'} // 过程两端独立命中。
  | {kind: 'stream'; owner: string; segment: number} // 临时段不借用正式序号。
  | {kind: 'decoration'; key: string}; // 启动信息、压缩提示或独立视图。

export type ContentPosition = {
  source: ContentId; // 只含值身份，不引用原始消息。
  row: number; // 完整展示单元内的行，从零开始。
};
export type VisibleLine = ContentPosition & {
  text: string; // 当前帧借用的 ANSI 行。
};
export type RenderRecord = {
  id: RecordId; // 对应当前版本的有效来源。
  records: readonly TranscriptRecord[]; // 实际排版依赖，不能拿长度推进分页。
  turn?: Turn; // 结构归属，不持有同轮其他记录。
  renderedLines?: string[]; // 惰性完整投影，空数组同样表示已经排版。
};

export function positionKey({source, row}: ContentPosition): string {
  if (source.kind === 'decoration') return `d:${source.key}:${row}`;
  if (source.kind === 'stream') return `s:${source.owner}:${source.segment}:${row}`;
  const {generation, index, revision} = source.id;
  return `${generation}:${index}:${revision}:${source.kind === 'process' ? source.edge : 'body'}:${row}`;
}

export function getBlockRecords(block: TranscriptBlock): TranscriptRecord[] {
  switch (block.kind) {
    case 'record': return [block.record];
    case 'subagent_run': return block.records;
    case 'tool_pair': return [block.call, block.result];
    case 'subagent_interrupted': return [block.call];
  }
}

/** 共享分组器已确定终态和报告去重；不能再把依赖单独分组一次。 */
export function getRenderedLines(unit: RenderRecord, block: TranscriptBlock, state: FullscreenRenderState): string[] {
  return unit.renderedLines ??= splitRenderedBlock(renderTranscriptBlock(block, state.width, state.theme));
}
