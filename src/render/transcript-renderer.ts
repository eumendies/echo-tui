/**
 * 把稳定 transcript records 投影为终端历史区的 block 与行：tool pair 聚合、subagent run 分组、
 * role dispatch、预算后缀选择与展示净化，并维护子 Agent 增量 append 状态；对 app 层暴露渲染函数与状态工厂。
 */
import {DEFAULT_RENDER_PREFERENCES} from '../config/app-settings-config';
import {DEFAULT_TUI_THEME} from '../config/theme-config';
import {sanitizeTerminalText} from '../terminal/control-chars';
import { renderAssistantBlock, renderCompactionNoticeBlock, renderConversationReferenceBlock, renderErrorBlock, renderLocalNoticeBlock, renderReasoningSummaryBlock, renderShellBlock, renderUserBlock } from './blocks/message-renderer';
import {renderSubagentInterruptedBlock, renderSubagentRunAppendBlock, renderSubagentRunBlock} from './subagent-renderer';
import { renderToolPairBlock, renderToolRecordBlock } from './tool-message-renderer';

import type {RenderState} from '../types/render';
import type { SubagentTranscriptRecord, ToolCallTranscriptRecord, ToolResultTranscriptRecord, TranscriptRecord, UserTranscriptRecord } from '../types/transcript';

type TranscriptRecordBlock = {
  kind: 'record'; // 标识不参与相邻聚合的单条 transcript 记录。
  record: TranscriptRecord; // 交给普通 role renderer 的原始事实。
};

type TranscriptToolPairBlock = {
  call: ToolCallTranscriptRecord; // 与下一条 result 具有相同 call id 的工具调用。
  compactSubagentResult: boolean; // 已有本地子运行终态时隐藏外层重复报告正文。
  kind: 'tool_pair'; // 标识可由 pair-aware renderer 一次投影的工具对。
  result: ToolResultTranscriptRecord; // 与 call 配对的权威工具结果。
};

type TranscriptSubagentRunBlock = {
  kind: 'subagent_run'; // 标识连续同 runId 的本地子 Agent 过程。
  records: SubagentTranscriptRecord[]; // 按物理 transcript 顺序保留的稳定事件。
  showUnexpectedInterruption: boolean; // destructive/resume 投影是否补意外中断状态。
};

type TranscriptSubagentInterruptedBlock = {
  kind: 'subagent_interrupted'; // 已有过程栏但没有稳定终态的单委派，续写 Esc 合成的取消状态。
  call: ToolCallTranscriptRecord; // 取消状态替代的外层调用，预算选择时不能与过程栏拆开。
};

export type TranscriptBlock = TranscriptRecordBlock | TranscriptToolPairBlock | TranscriptSubagentRunBlock | TranscriptSubagentInterruptedBlock;

/** 只在排版期间提供块的起始记录；调用方无需再推断配对、可见性和分组。 */
function blockSource(block: TranscriptBlock): TranscriptRecord {
  if (block.kind === 'record') return block.record;
  return block.kind === 'subagent_run' ? block.records[0] : block.call;
}

type BlockVisitor = (source: TranscriptRecord, lines: string[]) => void;

export type BudgetedTranscriptProjection = {
  lines: string[]; // 按原始历史顺序输出的完整块后缀，包含块自身的空行。
  omittedVisibleHistory: boolean; // 仅在预算确实排除了更早可见块时为真，不统计未排版前缀的行数。
  renderedSubagentRunIds: Set<string>; // 本次实际写出过程栏标题的 run，用于恢复后续 append 的 continuation 状态。
};

export type SubagentAppendRenderState = {
  parentToolCallIdsByRun: Map<string, string>; // 子运行与外层 call 的轻量关联，逐出时保留活动运行身份而不保留原始记录。
  localParentToolCallIds: Set<string>; // 已出现单委派子运行 start 的外层 call；其合成中断结果续写原过程栏。
  parallelParentToolCallIds: Set<string>; // 并行分组内 run_subagent 外层 call id；其 tool pair 保持展开报告正文。
  parallelRunIds: Set<string>; // 并行分组子运行身份；其过程记录不进入主窗口投影，由增量批次间共享。
  pendingToolCalls: Map<string, SubagentTranscriptRecord>; // 已持久化但仍由 footer 展示的内部调用，等待 result 后成对写入历史区。
  runIds: Set<string>; // 已经把标题写入终端历史区的子运行，后续 callback 只追加事件行。
  terminalCallIds: Set<string>; // 已经出现终态的外层 call，用于稍后到达的 outer pair 压缩重复报告。
};

/** 创建只由当前 renderer 使用的增量身份与未完成工具对状态。 */
export function createSubagentAppendRenderState(): SubagentAppendRenderState {
  return {
    parentToolCallIdsByRun: new Map(),
    localParentToolCallIds: new Set(),
    parallelParentToolCallIds: new Set(),
    parallelRunIds: new Set(),
    pendingToolCalls: new Map(),
    runIds: new Set(),
    terminalCallIds: new Set()
  };
}

/**
 * transcript 文本来自模型、工具与用户粘贴等外部来源;渲染前剥离控制字符,
 * 只净化终端投影,持久化事实保持原样。
 */
function sanitizeRecordDisplayText(record: TranscriptRecord): TranscriptRecord {
  if (record.role === 'user') {
    return {
      ...record,
      text: sanitizeTerminalText(record.text),
      ...(record.displayText !== undefined ? {displayText: sanitizeTerminalText(record.displayText)} : {})
    };
  }

  if (record.role === 'tool_call') {
    return {
      ...record,
      text: sanitizeTerminalText(record.text),
      argumentsText: sanitizeTerminalText(record.argumentsText)
    };
  }

  if (record.role === 'tool_result') {
    return {...record, text: sanitizeTerminalText(record.text)};
  }

  if (record.role === 'subagent' || record.role === 'extension') {
    return record;
  }

  return {...record, text: sanitizeTerminalText(record.text)};
}

/**
 * 登记单委派与并行子运行的 start 事实；增量批次之间共享，分别供中断续写和后续事件过滤。
 */
export function trackParallelSubagentRecords(state: SubagentAppendRenderState, records: TranscriptRecord[]): void {
  for (const record of records) {
    if (record.role === 'subagent') state.parentToolCallIdsByRun.set(record.runId, record.parentToolCallId);
    if (record.role === 'subagent' && record.event.kind === 'start') {
      if (record.event.parallelSize !== undefined) {
        state.parallelRunIds.add(record.runId);
        state.parallelParentToolCallIds.add(record.parentToolCallId);
      } else {
        state.localParentToolCallIds.add(record.parentToolCallId);
      }
    }
  }
}

/**
 * 前缀逐出时按驻留快照清理身份与原始调用引用；活动 run 可保留轻量身份，但不能保留已逐出的调用正文。
 * 本函数仅在驻留边界变化或投影恢复时调用，不参与普通 footer tick 的扫描。
 */
export function pruneSubagentAppendState(state: SubagentAppendRenderState, records: TranscriptRecord[], activeRunIds: readonly string[] = []): void {
  const runIds = new Set(activeRunIds);
  const parentCallIds = new Set<string>();
  const residentCalls = new Map<string, SubagentTranscriptRecord>();
  for (const record of records) {
    if (record.role === 'subagent') {
      runIds.add(record.runId);
      parentCallIds.add(record.parentToolCallId);
      state.parentToolCallIdsByRun.set(record.runId, record.parentToolCallId);
      if (record.event.kind === 'tool_call') residentCalls.set(createSubagentToolCallKey(record.runId, record.event.toolCallId), record);
    } else if (record.role === 'tool_call' || record.role === 'tool_result') {
      parentCallIds.add(record.toolCallId);
    }
  }
  for (const runId of activeRunIds) {
    const parentCallId = state.parentToolCallIdsByRun.get(runId);
    if (parentCallId) parentCallIds.add(parentCallId);
  }
  for (const [runId] of state.parentToolCallIdsByRun) {
    if (!runIds.has(runId)) state.parentToolCallIdsByRun.delete(runId);
  }
  for (const ids of [state.runIds, state.parallelRunIds]) {
    for (const id of ids) if (!runIds.has(id)) ids.delete(id);
  }
  for (const ids of [state.localParentToolCallIds, state.parallelParentToolCallIds, state.terminalCallIds]) {
    for (const id of ids) if (!parentCallIds.has(id)) ids.delete(id);
  }
  for (const [key] of state.pendingToolCalls) {
    const call = residentCalls.get(key);
    if (call) state.pendingToolCalls.set(key, call);
    else state.pendingToolCalls.delete(key);
  }
  trackParallelSubagentRecords(state, records);
}

/**
 * 快照/重放路径按 records 重建子 Agent 增量 append 状态：run 身份、终态与单委派/并行集合，
 * 以及当前活跃 run 的 pending 内部调用；主会话可保留仍驻留或活动的并行身份，防止 start 被逐出后泄漏过程栏。
 * 标题暂按全部记录恢复；预算投影完成后，调用方用实际输出集合替换 runIds，避免把预算外 run 误记为已输出。
 */
export function rebuildSubagentAppendState(state: SubagentAppendRenderState, records: TranscriptRecord[], activeSubagentRunIds: readonly string[] = [], preserveRunIdentity = false): void {
  if (preserveRunIdentity) {
    // 主投影的身份集合要跨逐出保留，因此先按驻留快照清理；prune 同时补齐驻留区内的并行/单委派身份。
    pruneSubagentAppendState(state, records, activeSubagentRunIds);
  } else {
    state.parentToolCallIdsByRun.clear();
    state.localParentToolCallIds.clear();
    state.parallelRunIds.clear();
    state.parallelParentToolCallIds.clear();
    trackParallelSubagentRecords(state, records);
  }
  state.runIds.clear();
  state.terminalCallIds.clear();
  state.pendingToolCalls.clear();
  const activeRunIds = new Set(activeSubagentRunIds);
  for (const record of records) {
    if (record.role === 'subagent') {
      state.runIds.add(record.runId);
      if (record.event.kind === 'completed' || record.event.kind === 'failed' || record.event.kind === 'cancelled') {
        state.terminalCallIds.add(record.parentToolCallId);
      }
      if (activeRunIds.has(record.runId) && record.event.kind === 'tool_call') {
        state.pendingToolCalls.set(createSubagentToolCallKey(record.runId, record.event.toolCallId), record);
      } else if (activeRunIds.has(record.runId) && record.event.kind === 'tool_result') {
        state.pendingToolCalls.delete(createSubagentToolCallKey(record.runId, record.event.toolCallId));
      }
    }
  }
}

/**
 * 把 transcript records 投影成当前宽度下的可见行。
 *
 */
export function renderTranscriptLines(
  records: TranscriptRecord[] = [],
  width = 80,
  theme: RenderState['theme'] = DEFAULT_TUI_THEME,
  renderPreferences: RenderState['renderPreferences'] = DEFAULT_RENDER_PREFERENCES,
  showUnexpectedSubagentInterruption = true,
  activeSubagentRunId?: string
): string[] {
  const lines: string[] = [];

  for (const block of renderTranscriptBlocks(records, width, theme, renderPreferences, showUnexpectedSubagentInterruption, undefined, activeSubagentRunId)) {
    lines.push(...splitRenderedBlock(block));
  }

  return lines;
}

/**
 * 在既有可见性与分组之上从尾部按当前宽度排版，按 render preferences 的预算保留完整边界单元；零表示不限。
 * 主窗口的并行过程及 footer pending 仍由调用方先过滤；这里只访问选中单元的正文，不排版被省略的旧前缀。
 * 返回的标题集合只描述本帧实际输出，不替代从全量驻留元数据恢复的 run 身份与终态。
 * 需要行边界的视图按正序接收实际选中的块，不重新分组或排版。
 */
export function renderBudgetedTranscriptLines(
  records: TranscriptRecord[] = [],
  width = 80,
  theme: RenderState['theme'] = DEFAULT_TUI_THEME,
  renderPreferences: RenderState['renderPreferences'] = DEFAULT_RENDER_PREFERENCES,
  activeSubagentRunId?: string,
  onBlock?: BlockVisitor
): BudgetedTranscriptProjection {
  const {historyRenderLineLimit, showReasoningSummary} = renderPreferences;
  const visibleRecords = showReasoningSummary
    ? records
    : records.filter((record) => record.role !== 'reasoning_summary');
  const blocks = groupTranscriptRecords(visibleRecords, true, undefined, activeSubagentRunId);
  const units = createTranscriptSelectionUnits(blocks);
  const selected: {block: TranscriptBlock; lines: string[]}[][] = [];
  const renderedSubagentRunIds = new Set<string>();
  let lineCount = 0;
  let firstSelectedUnit = units.length;

  for (let index = units.length - 1; index >= 0; index -= 1) {
    if (historyRenderLineLimit > 0 && lineCount >= historyRenderLineLimit) break;
    const unit = [];
    for (const block of units[index]) {
      const rendered = renderTranscriptBlock(block, width, theme);
      if (rendered.length === 0) continue;
      const lines = splitRenderedBlock(rendered);
      unit.push({block, lines});
      lineCount += lines.length;
      if (block.kind === 'subagent_run') renderedSubagentRunIds.add(block.records[0].runId);
    }
    selected.push(unit);
    firstSelectedUnit = index;
  }

  const lines: string[] = [];
  for (const unit of selected.reverse()) {
    for (const part of unit) {
      onBlock?.(blockSource(part.block), part.lines);
      for (const line of part.lines) lines.push(line);
    }
  }
  return {
    lines,
    omittedVisibleHistory: firstSelectedUnit > 0,
    renderedSubagentRunIds
  };
}

/**
 * 折叠外层结果与合成取消状态依赖既有过程栏；将两端及中间块合为连续选择单元，重叠区间自动并合。
 * 仅检查驻留块的身份，不读取报告正文，也不改变原分组器的工具配对、终态或并行规则。
 */
function createTranscriptSelectionUnits(blocks: TranscriptBlock[]): TranscriptBlock[][] {
  const firstRailByCallId = new Map<string, number>();
  const dependencyEnds = blocks.map((_, index) => index);
  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index];
    if (block.kind !== 'subagent_run') continue;
    const callId = block.records[0].parentToolCallId;
    if (!firstRailByCallId.has(callId)) firstRailByCallId.set(callId, index);
  }
  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index];
    const callId = block.kind === 'subagent_interrupted'
      ? block.call.toolCallId
      : block.kind === 'tool_pair' && block.compactSubagentResult && block.result.toolName === 'run_subagent'
        ? block.call.toolCallId
        : undefined;
    if (callId === undefined) continue;
    const railIndex = firstRailByCallId.get(callId);
    if (railIndex === undefined) continue;
    const start = Math.min(railIndex, index);
    dependencyEnds[start] = Math.max(dependencyEnds[start], railIndex, index);
  }

  const units: TranscriptBlock[][] = [];
  for (let start = 0; start < blocks.length;) {
    let end = dependencyEnds[start];
    for (let index = start + 1; index <= end; index += 1) end = Math.max(end, dependencyEnds[index]);
    units.push(blocks.slice(start, end + 1));
    start = end + 1;
  }
  return units;
}

/**
 * 把 transcript records 投影成完整 block 字符串，保留实时 append 所需的尾部换行。
 * 需要按行追加的视图直接消费本次排版的非空块和来源，避免单独重画尾部。
 */
export function renderTranscriptBlocks(
  records: TranscriptRecord[] = [],
  width = 80,
  theme: RenderState['theme'] = DEFAULT_TUI_THEME,
  renderPreferences: RenderState['renderPreferences'] = DEFAULT_RENDER_PREFERENCES,
  showUnexpectedSubagentInterruption = false,
  subagentAppendState?: SubagentAppendRenderState,
  activeSubagentRunId?: string,
  onBlock?: BlockVisitor
): string[] {
  const visibleRecords = renderPreferences.showReasoningSummary
    ? records
    : records.filter((record) => record.role !== 'reasoning_summary');
  const renderRecords = subagentAppendState
    ? prepareSubagentAppendRecords(visibleRecords, subagentAppendState)
    : visibleRecords;
  return groupTranscriptRecords(renderRecords, showUnexpectedSubagentInterruption, subagentAppendState?.terminalCallIds, activeSubagentRunId, subagentAppendState?.parallelParentToolCallIds, subagentAppendState?.localParentToolCallIds)
    .map((block) => {
      const rendered = renderTranscriptBlock(block, width, theme, subagentAppendState?.runIds);
      if (rendered) onBlock?.(blockSource(block), splitRenderedBlock(rendered));
      return rendered;
    })
    .filter((block) => block.length > 0);
}

/**
 * 实时追加时把内部 call 留在 footer，result 到达后再把完整工具对一次写入历史区。
 * transcript 已在调用方独立持久化；这里的缓冲只影响终端投影，不改变审计顺序。
 */
function prepareSubagentAppendRecords(records: TranscriptRecord[], state: SubagentAppendRenderState): TranscriptRecord[] {
  const prepared: TranscriptRecord[] = [];

  for (const record of records) {
    if (record.role !== 'subagent') {
      prepared.push(record);
      continue;
    }

    const key = createSubagentToolCallKey(record.runId, record.event.kind === 'tool_call' || record.event.kind === 'tool_result'
      ? record.event.toolCallId
      : '');
    if (record.event.kind === 'tool_call') {
      state.pendingToolCalls.set(key, record);
      continue;
    }

    if (record.event.kind === 'tool_result') {
      const call = state.pendingToolCalls.get(key);
      if (call) {
        prepared.push(call);
        state.pendingToolCalls.delete(key);
      }
      prepared.push(record);
      continue;
    }

    if (record.event.kind !== 'start') {
      for (const [pendingKey, call] of state.pendingToolCalls) {
        if (call.runId === record.runId) {
          prepared.push(call);
          state.pendingToolCalls.delete(pendingKey);
        }
      }
    }
    prepared.push(record);
  }

  return prepared;
}

/** 为运行内工具调用生成不会跨 run 冲突的瞬时渲染键。 */
function createSubagentToolCallKey(runId: string, toolCallId: string): string {
  return `${runId}\u0000${toolCallId}`;
}

/** 主窗口投影过滤并行子运行的全部过程记录；外层 tool pair 保留并负责展示最终报告。 */
export function filterParallelSubagentRecords(records: TranscriptRecord[], parallelRunIds: Set<string>): TranscriptRecord[] {
  if (parallelRunIds.size === 0) {
    return records;
  }
  return records.filter((record) => record.role !== 'subagent' || !parallelRunIds.has(record.runId));
}

/**
 * 快照路径过滤仍由 footer 展示的活跃 run 内部调用，避免同一调用重复投影。
 */
export function filterPendingSubagentToolCallRecords(records: TranscriptRecord[], state: SubagentAppendRenderState): TranscriptRecord[] {
  return records.filter((record) => record.role !== 'subagent' || record.event.kind !== 'tool_call' ||
    !state.pendingToolCalls.has(createSubagentToolCallKey(record.runId, record.event.toolCallId)));
}
/**
 * 顺序扫描 transcript，把相邻且同 call id 的工具调用和结果聚合为一个渲染块；
 * 单委派已出现 start 且结果为合成中断时，以过程栏取消终态代替外层工具对。
 * 不可见 role 不输出候选块，但其物理位置仍可隔开相邻工具对与 run 分组。
 */
export function groupTranscriptRecords(records: TranscriptRecord[], showUnexpectedSubagentInterruption = false, knownTerminalCallIds?: Set<string>, activeSubagentRunId?: string, knownParallelToolCallIds?: Set<string>, knownLocalToolCallIds?: Set<string>): TranscriptBlock[] {
  const blocks: TranscriptBlock[] = [];
  const subagentTerminalCallIds = new Set(knownTerminalCallIds || []);
  const parallelToolCallIds = new Set(knownParallelToolCallIds || []);
  const localToolCallIds = new Set(knownLocalToolCallIds || []);
  const interruptedCallIds = new Set<string>();
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index];
    const nextRecord = records[index + 1];
    if (record.role === 'subagent') {
      if (record.event.kind === 'start') {
        // start 在场的路径（快照/重放/退出）自行携带身份；增量批次由 appendState 补充。
        if (record.event.parallelSize !== undefined) parallelToolCallIds.add(record.parentToolCallId);
        else localToolCallIds.add(record.parentToolCallId);
      } else if (record.event.kind === 'completed' || record.event.kind === 'failed' || record.event.kind === 'cancelled') {
        subagentTerminalCallIds.add(record.parentToolCallId);
        knownTerminalCallIds?.add(record.parentToolCallId);
      }
    }
    if (record.role === 'tool_call' && record.toolName === 'run_subagent' && record.toolCallId !== '' &&
        nextRecord?.role === 'tool_result' && record.toolCallId === nextRecord.toolCallId && nextRecord.toolName === 'run_subagent' &&
        nextRecord.details.kind === 'generic' && nextRecord.details.interrupted === true) {
      interruptedCallIds.add(record.toolCallId);
    }
  }
  // 必须在整份记录的 start 身份收集完成后才判定候选；不能依赖 call 与 start 的物理先后。
  const interruptedLocalCallIds = new Set([...interruptedCallIds].filter((callId) => localToolCallIds.has(callId)));

  for (let index = 0; index < records.length; index += 1) {
    const record = records[index];
    const nextRecord = records[index + 1];

    if (record.role === 'subagent') {
      const runRecords = [record];
      while (true) {
        const following = records[index + 1];
        if (!following || following.role !== 'subagent' || following.runId !== record.runId) {
          break;
        }
        runRecords.push(following);
        index += 1;
      }
      blocks.push({
        kind: 'subagent_run',
        records: runRecords,
        showUnexpectedInterruption: showUnexpectedSubagentInterruption && record.runId !== activeSubagentRunId && !interruptedLocalCallIds.has(record.parentToolCallId)
      });
      continue;
    }

    if (
      record.role === 'tool_call' &&
      nextRecord?.role === 'tool_result' &&
      record.toolCallId !== '' &&
      record.toolCallId === nextRecord.toolCallId
    ) {
      if (interruptedLocalCallIds.has(record.toolCallId)) {
        // 收到真实取消终态的路径已有 rail 状态；否则只补一条同栏状态，避免伪造运行耗时。
        if (!subagentTerminalCallIds.has(record.toolCallId)) {
          blocks.push({kind: 'subagent_interrupted', call: record});
        }
        index += 1;
        continue;
      }
      blocks.push({
        kind: 'tool_pair',
        call: record,
        result: nextRecord,
        // 并行 run 的过程 rail 不进主窗口，外层 pair 必须展开报告正文，避免父 Agent 结论无处可看。
        compactSubagentResult: record.toolName === 'run_subagent' && subagentTerminalCallIds.has(record.toolCallId) && !parallelToolCallIds.has(record.toolCallId)
      });
      index += 1;
      continue;
    }

    // 不可见记录仍参与相邻边界判断，但不成为预算候选，也无需净化或排版正文。
    if (record.role !== 'system' && record.role !== 'extension') blocks.push({ kind: 'record', record });
  }

  return blocks;
}

/**
 * 按聚合后的 transcript block 类型选择对应 renderer。
 */
export function renderTranscriptBlock(block: TranscriptBlock, width: number, theme: RenderState['theme'], appendedSubagentRuns?: Set<string>): string {
  if (block.kind === 'subagent_interrupted') {
    return renderSubagentInterruptedBlock(width, theme);
  }

  if (block.kind === 'tool_pair') {
    return renderToolPairBlock(block.call, block.result, width, theme, block.compactSubagentResult);
  }

  if (block.kind === 'subagent_run') {
    if (appendedSubagentRuns) {
      const runId = block.records[0]?.runId || '';
      const continuation = appendedSubagentRuns.has(runId);
      appendedSubagentRuns.add(runId);
      return renderSubagentRunAppendBlock(block.records, width, theme, continuation);
    }
    return renderSubagentRunBlock(block.records, width, theme, block.showUnexpectedInterruption);
  }

  return renderRecordBlock(block.record, width, theme);
}

/**
 * 按 record role 选择对应的 transcript block renderer。
 * user record 的 plan mode 颜色依赖提交时写入的 metadata，避免重绘时受当前 mode 影响。
 *
 */
function renderRecordBlock(record: TranscriptRecord, width: number, theme: RenderState['theme']): string {
  const safeRecord = sanitizeRecordDisplayText(record);
  if (safeRecord.role === 'user') {
    const reference = safeRecord.metadata?.conversationReference;
    const referenceBlock = reference
      ? renderConversationReferenceBlock(reference.title, reference.projectionMode, width, theme)
      : '';
    return `${referenceBlock}${renderUserBlock(getUserDisplayText(safeRecord), width, theme, safeRecord.metadata?.interactionMode)}`;
  }

  if (safeRecord.role === 'assistant') {
    return renderAssistantBlock(safeRecord.text, width, theme);
  }

  if (safeRecord.role === 'tool_call' || safeRecord.role === 'tool_result') {
    return renderToolRecordBlock(safeRecord, width, theme);
  }

  if (safeRecord.role === 'shell') {
    return renderShellBlock(safeRecord.text, width, theme);
  }

  if (safeRecord.role === 'error') {
    return renderErrorBlock(safeRecord.text, width, theme);
  }

  if (safeRecord.role === 'compaction_notice') {
    return renderCompactionNoticeBlock(safeRecord.text, width, theme);
  }

  if (safeRecord.role === 'local_notice') {
    return renderLocalNoticeBlock(safeRecord.text, width, theme);
  }

  if (safeRecord.role === 'reasoning_summary') {
    return renderReasoningSummaryBlock(safeRecord.text, width, theme);
  }

  return '';
}

function getUserDisplayText(record: UserTranscriptRecord): string {
  return record.displayText && record.displayText.trim() !== '' ? record.displayText : record.text;
}

/**
 * 把 block 字符串拆成逐行数组，并去掉仅用于 block 拼接的末尾空行。
 *
 */
export function splitRenderedBlock(block: string): string[] {
  const lines = String(block).split('\n');

  if (lines[lines.length - 1] === '') {
    // block 末尾的换行只表示下一个 block 从新行开始，拼接数组时不能再额外放大一行。
    lines.pop();
  }

  return lines;
}
