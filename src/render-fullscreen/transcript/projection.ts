/**
 * 全屏后端专用的 transcript 投影 bookkeeping。
 *
 * 与 `src/render/app-renderer.ts` 中的同名逻辑语义一致：主会话驻留边界变化时逐出子运行身份，
 * 主窗口与 BTW/子 Agent 窗口各自持有一份并行 run 过滤状态。v1 先复制而不是抽公共模块，
 * 以免为第二个后端改动 inline 的私有结构；后续 inline 下线时两处一起删除。
 */
import { createSubagentAppendRenderState, pruneSubagentAppendState, rebuildSubagentAppendState } from '../../render/transcript-renderer';

import type { PendingState, FullscreenRenderState } from '../../types/render';
import type { SubagentAppendRenderState } from '../../render/transcript-renderer';
import type { TranscriptRecord } from '../../types/transcript';

export type FullscreenProjectionState = {
  subagent: SubagentAppendRenderState; // 非主 owner（BTW、子 Agent 窗口）的并行 run 过滤与续写状态。
  mainSubagent: SubagentAppendRenderState; // 主会话专用的同源状态。
  mainBaseRecordIndex: number | null; // 上次同步的主会话驻留起点；相同则跳过逐出。
  mainProjectionVisible: boolean; // 上一帧是否投影主会话，用于检测从其他 owner 返回。
};

export function createFullscreenProjectionState(): FullscreenProjectionState {
  return {
    subagent: createSubagentAppendRenderState(),
    mainSubagent: createSubagentAppendRenderState(),
    mainBaseRecordIndex: null,
    mainProjectionVisible: false
  };
}

/** 驻留起点变化时清理主投影缓存；即使其他 owner 接管屏幕也不保留被逐出的原始工具调用。 */
export function syncMainBaseRecordIndex(
  state: FullscreenProjectionState,
  snapshot: { records: TranscriptRecord[]; baseRecordIndex: number },
  pending: PendingState | null
): void {
  if (state.mainBaseRecordIndex === snapshot.baseRecordIndex) {
    return;
  }

  pruneSubagentAppendState(state.mainSubagent, snapshot.records, getActiveSubagentRunIds(pending));
  state.mainBaseRecordIndex = snapshot.baseRecordIndex;
}

/**
 * 主窗口身份与其他窗口分离：返回主窗口时释放历史投影的原始调用，
 * 但不抹掉仍在活动的主运行身份。
 */
export function getSubagentAppendState(state: FullscreenProjectionState, options: FullscreenRenderState): SubagentAppendRenderState {
  const isMain = Boolean(options.mainTranscript);

  if (isMain && !state.mainProjectionVisible) {
    rebuildSubagentAppendState(state.subagent, []);
  }

  state.mainProjectionVisible = isMain;
  return isMain ? state.mainSubagent : state.subagent;
}

/** 取 footer 当前活动的所有子运行身份，复数 pending 也受逐出与工具调用恢复保护。 */
export function getActiveSubagentRunIds(pending: PendingState | null): string[] {
  if (pending?.kind === 'subagent') {
    return [pending.runId];
  }

  return pending?.kind === 'subagents' ? pending.runs.map((run) => run.runId) : [];
}
