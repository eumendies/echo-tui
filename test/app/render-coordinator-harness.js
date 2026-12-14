const {SurfaceViewStore} = require('../../src/app/command/surface-view-store');

/**
 * 协调器测试脚手架。
 *
 * 只替换终端、指针路由与 renderer，投影来源全部按真实构造顺序组装：
 * 两种后端读同一份 `projection`，差别只在各自协调器额外要求的输入。
 */
function createCoordinatorHarness() {
  const frames = [];
  const pointerFrames = [];
  const observedBatches = [];
  const recoveredSizes = [];
  const recoveredCounts = [];
  const syncedMain = [];
  const viewBatches = [];
  const size = {columns: 80, rows: 24};
  let stopped = false;
  let btwActive = false;
  let viewActive = false;
  let modalActive = false;
  let hoveredRegionKey = null;
  const appContext = {
    isMouseInteractionEnabled: () => true,
    createRenderState: (options) => options,
    renderContext: {
      previousColumns: 0,
      previousRows: 0,
      createBannerContext: () => ({variant: 'main'})
    },
    transcriptContext: {
      records: [{role: 'user', text: 'main'}], baseRecordIndex: 0, compaction: null,
      getResidentRecords() { return this.records; },
      getRecordCount() { return this.baseRecordIndex + this.records.length; }
    },
    turnContext: {canInterruptAssistantTurn: () => false, hasTimedActivity: () => true},
    subagentRunContext: {hasTimedActivity: () => false}
  };
  const renderer = {
    syncMainTranscript(snapshot, pending) { syncedMain.push({snapshot, pending}); },
    renderInitial(options) { frames.push({kind: 'initial', options}); return {version: frames.length}; },
    render(options, finalized) { frames.push({kind: 'footer', options, finalized}); return {version: frames.length}; },
    renderRecords(options) { frames.push({kind: 'records', options}); return {version: frames.length}; },
    renderDestructive(options) { frames.push({kind: 'destructive', options}); return {version: frames.length}; },
    clearFooter() { frames.push({kind: 'clear-footer'}); }
  };

  const projection = {
    appContext,
    viewStore: new SurfaceViewStore(),
    btwConversation: {
      isActive: () => btwActive,
      createRenderState: (state) => state,
      getRecords: () => [{role: 'user', text: 'btw'}],
      getParentActivity: () => 'MAIN working',
      hasTimedActivity: () => false
    },
    getActiveInputResolver: () => ({
      getSurface: (owner) => ({kind: 'info', title: owner}),
      getPointerConsumer: () => ({id: 'pointer'}),
      getActiveModalSurface: () => modalActive ? {kind: 'info'} : null
    }),
    getHoveredRegionId: () => hoveredRegionKey,
    getToolApproval: () => null,
    isStopped: () => stopped,
    observation: {
      transcriptBatchRendered: ({records}) => observedBatches.push(records),
      resizeRecovered: ({terminalSize, recordCount}) => { recoveredSizes.push(terminalSize); recoveredCounts.push(recordCount); }
    },
    pointerRouter: {
      hoveredRegionKey: () => hoveredRegionKey,
      update: (frame) => pointerFrames.push(frame)
    },
    renderer,
    subagentView: {
      isActive: () => viewActive,
      getView: () => {
        if (!viewActive) return null;
        const selectedRun = {runId: 'run-1', start: null, terminal: null, activity: null};
        return {selectedRun, runs: [selectedRun], records: [{role: 'subagent', runId: 'run-1'}]};
      },
      appendRecords: (records) => {
        viewBatches.push(records);
        return records.some((record) => record.runId === 'run-1');
      },
      hasTimedActivity: () => false
    },
    terminal: {getSize: () => ({...size})}
  };

  return {
    appContext, frames, observedBatches, pointerFrames, projection, recoveredCounts, recoveredSizes, syncedMain, size, viewBatches,
    setBtwActive: (value) => { btwActive = value; },
    setHoveredRegionKey: (value) => { hoveredRegionKey = value; },
    setModalActive: (value) => { modalActive = value; },
    setViewActive: (value) => { viewActive = value; },
    stop: () => { stopped = true; }
  };
}

module.exports = {createCoordinatorHarness};
