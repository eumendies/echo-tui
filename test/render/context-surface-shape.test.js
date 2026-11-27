const test = require('node:test');
const assert = require('node:assert/strict');

const {
  SEGMENT_LABELS,
  contextSegmentToken,
  createContextUsageProjection,
  humanizeTokens
} = require('../../src/render/footer/context-surface/shape');

test('projection aggregates system prompt children and drops empty categories', () => {
  const projection = createContextUsageProjection({
    usedTokens: 46000,
    contextWindow: 128000,
    source: 'provider',
    segments: [
      { category: 'system', tokens: 5000 },
      { category: 'memory', tokens: 2000 },
      { category: 'skills', tokens: 1000 },
      { category: 'tools', tokens: 10000 },
      { category: 'messages', tokens: 28000 },
      { category: 'reasoning', tokens: 0 }
    ]
  });

  // 顶层合计等于 used tokens；Memory/Skills 只作为系统提示词子项，不重复计入。
  assert.equal(projection.topLevelSegments.reduce((sum, segment) => sum + segment.tokens, 0), 46000);
  assert.deepEqual(
    projection.topLevelSegments.map((segment) => [segment.category, segment.tokens]),
    [['system', 8000], ['tools', 10000], ['messages', 28000]]
  );
  assert.deepEqual(
    projection.systemPromptChildren.map((segment) => [segment.category, segment.tokens]),
    [['memory', 2000], ['skills', 1000]]
  );
});

test('projection normalizes invalid usage values and tolerates missing segments', () => {
  const projection = createContextUsageProjection({
    usedTokens: Number.NaN,
    contextWindow: -10,
    source: 'provider'
  });

  assert.equal(projection.usedTokens, 0);
  assert.equal(projection.contextWindow, 0);
  assert.deepEqual(projection.topLevelSegments, []);
  assert.deepEqual(projection.systemPromptChildren, []);
});

test('segment labels and theme tokens stay aligned with the /context card', () => {
  assert.equal(SEGMENT_LABELS.system, '系统提示词');
  assert.equal(contextSegmentToken('system'), 'accent');
  assert.equal(contextSegmentToken('skills'), 'plan');
  assert.equal(contextSegmentToken('tools'), 'success');
});

test('humanizeTokens keeps the compact thresholds shared with /usage', () => {
  assert.equal(humanizeTokens(999), '999');
  assert.equal(humanizeTokens(1000), '1K');
  assert.equal(humanizeTokens(1500), '1.5K');
  assert.equal(humanizeTokens(128000), '128K');
  assert.equal(humanizeTokens(999999), '1000K');
  assert.equal(humanizeTokens(1_000_000), '1M');
  assert.equal(humanizeTokens(Number.NaN), '0');
});
