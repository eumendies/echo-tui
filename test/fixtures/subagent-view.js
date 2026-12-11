/** 生成与控制器快照同形的语义事实，供两种 renderer 的纯布局测试使用。 */
function createSubagentView({count = 3, activeCount = 2, selectedIndex = 1, model, effort} = {}) {
  const recordsByRun = [];
  const runs = Array.from({length: count}, (_, index) => {
    const runId = `run-${index + 1}`;
    const task = `task ${index + 1}`;
    const start = {
      role: 'subagent', runId, agentName: 'explorer', parentToolCallId: `call-${index + 1}`, text: task,
      event: {kind: 'start', task, ...(model ? {model} : {}), ...(effort ? {reasoningEffort: effort} : {})}
    };
    const terminal = index < activeCount ? null : {
      ...start, text: '', event: {kind: 'completed', durationMs: 1000}
    };
    recordsByRun.push(terminal ? [start, terminal] : [start]);
    return {
      runId, start, terminal,
      activity: index < activeCount ? {agentName: 'explorer', task, phase: 'thinking', elapsedMs: 1000} : null
    };
  });
  return {runs, selectedRun: runs[selectedIndex], records: recordsByRun[selectedIndex]};
}

module.exports = {createSubagentView};
