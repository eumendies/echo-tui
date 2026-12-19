const assert = require('node:assert/strict');
const {TranscriptHistorySource} = require('../../src/app/fullscreen/transcript-history-source');
const {createFullscreenAppRenderer} = require('../../src/render-fullscreen/app-renderer');

// 模拟协调器先更新驻留记录、再通知渲染器。独立视图不改动主会话记录。
function createRenderer(output, options = {}) {
  let records = [];
  let state;
  const context = {
    baseRecordIndex: 0,
    getResidentRecords: () => records,
    getRecordCount: () => context.baseRecordIndex + records.length,
    getSessionGeneration: () => 0
  };
  const renderer = createFullscreenAppRenderer(output, {
    ...options,
    history: {
      source: new TranscriptHistorySource(context),
      unavailable: () => assert.fail('unexpected history read failure'),
      internalError: assert.fail,
      refresh: () => renderer.render(state)
    }
  });
  for (const method of ['renderInitial', 'renderDestructive', 'renderRecords', 'render']) {
    const paint = renderer[method].bind(renderer);
    renderer[method] = (input, final) => {
      state = input;
      if (input.mainTranscript) {
        context.baseRecordIndex = input.mainTranscript.baseRecordIndex;
        if (method === 'renderDestructive') records = input.records.slice();
        if (method === 'renderRecords') records = records.concat(input.records);
        if (final) records.push(final);
      }
      return paint(input, final);
    };
  }
  return renderer;
}

module.exports = {createFullscreenAppRenderer: createRenderer};
