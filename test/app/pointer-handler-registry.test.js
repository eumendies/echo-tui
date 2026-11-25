const assert = require('node:assert/strict');
const test = require('node:test');

const {createPointerHandlerRegistry} = require('../../src/app/pointer/handler-registry');

test('handler registry resolves exact ids before matching rules', () => {
  const registry = createPointerHandlerRegistry();
  registry.register({id: 'viewport', handleWheel() {}});
  registry.register({id: 'command', matches: (owner) => owner.startsWith('session-'), handlePointer() {}});

  assert.equal(registry.resolve('viewport').id, 'viewport');
  assert.equal(registry.resolve('session-1').id, 'command');
  assert.equal(registry.resolve('viewport').id, 'viewport');
});

test('handler registry returns null for owners no handler claims', () => {
  const registry = createPointerHandlerRegistry();
  registry.register({id: 'command', matches: (owner) => owner === 'session-1', handlePointer() {}});

  assert.equal(registry.resolve('session-2'), null);
  assert.equal(registry.resolve('transcript'), null);
});

test('handler registry replaces a duplicate id and keeps registration order for matching', () => {
  const registry = createPointerHandlerRegistry();
  const calls = [];
  const unregisterFirst = registry.register({id: 'command', matches: () => true, handlePointer() { calls.push('first'); }});
  const unregisterSecond = registry.register({id: 'command', matches: () => true, handlePointer() { calls.push('second'); }});

  registry.resolve('session-1').handlePointer();
  assert.deepEqual(calls, ['second']);

  // 注销已注册的处理器时不得移除被替换后的实例。
  unregisterFirst();
  assert.equal(registry.resolve('session-1')?.handlePointer !== undefined, true);
  unregisterSecond();
  assert.equal(registry.resolve('session-1'), null);
});
