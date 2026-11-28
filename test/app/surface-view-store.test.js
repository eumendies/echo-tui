const test = require('node:test');
const assert = require('node:assert/strict');

const {SurfaceViewStore} = require('../../src/app/command/surface-view-store');

test('the view store owns the diff layout preference and resets it with the session', () => {
  const store = new SurfaceViewStore();

  assert.equal(store.diffView(), 'auto');
  assert.equal(store.setDiffView('split'), true);
  assert.equal(store.diffView(), 'split');
  assert.equal(store.setDiffView('split'), false);

  store.focusPane('content');
  store.setScroll('content', 3);
  store.reset();

  assert.equal(store.diffView(), 'auto');
  assert.equal(store.focusedPane(), 'list');
  assert.equal(store.scrollOf('content'), 0);
});
