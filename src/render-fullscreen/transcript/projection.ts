import type {PendingState} from '../../types/render';

/** 取 footer 当前活动的所有子运行身份，复数 pending 也受逐出与工具调用恢复保护。 */
export function getActiveSubagentRunIds(pending: PendingState | null): string[] {
  if (pending?.kind === 'subagent') {
    return [pending.runId];
  }

  return pending?.kind === 'subagents' ? pending.runs.map((run) => run.runId) : [];
}
