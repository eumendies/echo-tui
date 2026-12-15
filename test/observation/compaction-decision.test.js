const test = require('node:test');
const assert = require('node:assert/strict');

const {createCompositeObservation, disabledObservation} = require('../../src/observation/observation');
const {createObservation} = require('../../src/observation/observation-projector');

const scope = {conversationKind: 'primary', interactionMode: 'normal', cwd: '/private/project'};

test('disabled debug emits no compaction event even when lifecycle hooks are enabled', () => {
  const calls = [];
  const observation = createObservation({enabled: false, emit: name => calls.push(name)}, {
    emit: name => calls.push(name)
  });
  observation.compactionDecided({scope, decision: {mode: 'forced'}, result: 'no_boundary'});
  assert.deepEqual(calls, []);
});

test('a failing decision observer cannot block later consumers or change the result', () => {
  const calls = [];
  const input = {scope, decision: {mode: 'forced'}, result: 'no_boundary'};
  const observation = createCompositeObservation([
    {...disabledObservation, compactionDecided() { calls.push('failed'); throw new Error('debug failed'); }},
    {...disabledObservation, compactionDecided(event) { calls.push(event); }}
  ]);
  observation.compactionDecided(input);
  assert.deepEqual(calls, ['failed', input]);
});

test('forced decisions emit only scope, mode and outcome, without hooks or estimates', () => {
  const events = [];
  const observation = createObservation({enabled: true, emit: (name, payload) => events.push({name, payload})}, {
    emit: (name) => events.push({hook: name})
  });
  observation.compactionDecided({
    scope,
    decision: {mode: 'forced', estimated: 123, imageBytes: 2, summaryText: 'private summary'},
    result: 'compacted'
  });
  assert.deepEqual(events, [{
    name: 'compaction_decision',
    payload: {conversationKind: 'primary', interactionMode: 'normal', mode: 'forced', result: 'compacted'}
  }]);
});

test('automatic decision diagnostics preserve zeroes, fallback and trigger flags but exclude request material', () => {
  const events = [];
  const observation = createObservation({enabled: true, emit: (name, payload) => events.push({name, payload})});
  const identity = {agentName: 'worker', parentToolCallId: 'call-1', runId: 'run-1'};
  const subagentScope = {...scope, conversationKind: 'subagent', subagent: {...identity, task: 'secret'}};
  const incremental = {
    mode: 'incremental', baseline: 100, delta: 0, estimated: 100, contextWindow: 1000, threshold: 800,
    imageBytes: 0, imageBudget: 400, tokensExceeded: false, imagesExceeded: false
  };
  const full = {
    mode: 'full', fallback: 'images', estimated: 200,
    imageBytes: 401, imageBudget: 400, tokensExceeded: false, imagesExceeded: true
  };
  const privateFields = {records: [{text: 'secret'}], prompt: 'secret', apiKey: 'secret', anchor: {hash: 'secret'}};
  observation.compactionDecided({scope: subagentScope, decision: {...incremental, ...privateFields}, result: 'below_threshold'});
  observation.compactionDecided({scope, decision: {...full, ...privateFields}, result: 'no_boundary'});
  assert.deepEqual(events, [
    {name: 'compaction_decision', payload: {
      conversationKind: 'subagent', interactionMode: 'normal', ...identity, ...incremental, result: 'below_threshold'
    }},
    {name: 'compaction_decision', payload: {
      conversationKind: 'primary', interactionMode: 'normal', ...full, result: 'no_boundary'
    }}
  ]);
});
