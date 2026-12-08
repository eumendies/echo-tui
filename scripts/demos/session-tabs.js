'use strict';

const {initialSessions, fixtureReply, user} = require('./session-tabs-fixtures');
const {cells, renderSessionTabs} = require('./session-tabs-layout');

function createSessionTabsDemo({plain = false, scenario = 'normal'} = {}) {
  let nextId = 1;
  let newCount = 0;
  const makeSession = (fixture) => ({
    id: nextId++, draft: '', caret: 0, anchor: null, pending: [], unread: false, ...fixture,
  });
  const sessions = initialSessions(scenario).map(makeSession);
  const state = {sessions, active: 0, split: null, mode: 'composer', tabFocus: sessions[0].id, tabStart: 0, listIndex: 0, listTop: 0, confirmClose: false, shimmerStep: 0};
  let returnMode = 'composer';
  const frame = (width, height) => renderSessionTabs(state, width, height, plain);

  function select(index) {
    if (!sessions[index]) return;
    if (state.split && !state.split.includes(sessions[index].id)) {
      state.split[state.split.indexOf(sessions[state.active].id)] = sessions[index].id;
    }
    state.active = index;
    sessions[index].unread = false;
    state.tabFocus = sessions[index].id;
    state.mode = 'composer';
  }

  function splitWith(index) {
    if (index === state.active || !sessions[index]) return;
    state.split = [sessions[state.active].id, sessions[index].id];
    state.mode = 'composer';
  }

  function otherPaneIndex() {
    const other = state.split.find((id) => id !== sessions[state.active].id);
    return sessions.findIndex(({id}) => id === other);
  }

  function exitSplit() {
    state.split = null;
    state.mode = 'composer';
  }

  function newTab() {
    newCount++;
    sessions.push(makeSession({title: newCount === 1 ? '新会话' : `新会话 ${newCount}`, project: 'echo-tui', entries: []}));
    select(sessions.length - 1);
  }

  function closeActive() {
    if (state.split) {
      const remaining = sessions[otherPaneIndex()];
      sessions.splice(state.active, 1);
      exitSplit();
      select(sessions.indexOf(remaining));
      return;
    }
    sessions.splice(state.active, 1);
    if (!sessions.length) newTab();
    else select(Math.min(state.active, sessions.length - 1));
  }

  function requestClose() {
    const session = sessions[state.active];
    if (!session.draft && !session.pending.length) return closeActive();
    returnMode = state.mode === 'list' ? 'composer' : state.mode;
    state.confirmClose = false;
    state.mode = 'confirm';
  }

  function openList() {
    if (state.mode === 'list') {
      state.mode = returnMode;
      return;
    }
    returnMode = state.mode;
    state.listIndex = state.active;
    state.listTop = Math.max(0, state.active - 2);
    state.mode = 'list';
  }

  function moveList(index, view) {
    state.listIndex = Math.max(0, Math.min(index, sessions.length - 1));
    state.listTop = Math.max(0, Math.min(view.firstListEntry, state.listIndex));
  }

  function scroll(session, {rows, top, bottom}, delta) {
    const next = Math.min(bottom, Math.max(0, top + delta));
    if (delta < 0 && next === top) return;
    session.anchor = next < bottom ? {entry: rows[next].entry, offset: rows[next].offset} : null;
  }

  function activateTarget(target) {
    if (target === 'new') newTab();
    else if (target === 'list') openList();
    else if (target === 'close') requestClose();
    else select(sessions.findIndex(({id}) => id === target));
  }

  function handleKey(key, width, height, text = '') {
    const {name, ctrl, meta} = key;
    if (ctrl && (name === 'c' || name === 'd')) return 'quit';
    // readline 会把单独的 Esc 也标作 meta；它仍应关闭浮层。
    if (ctrl || (meta && key.sequence !== '\x1b')) return;
    const view = frame(width, height);
    if (!view.targets) return;
    state.tabStart = view.tabStart;
    const session = sessions[state.active];

    if (state.mode === 'confirm') {
      if (name === 'escape') state.mode = returnMode;
      else if (name === 'left') state.confirmClose = false;
      else if (name === 'right') state.confirmClose = true;
      else if (name === 'tab') state.confirmClose = !state.confirmClose;
      else if (name === 'return' || name === 'enter') {
        if (state.confirmClose) closeActive();
        else state.mode = returnMode;
      }
      return;
    }

    if (state.split && name === 'f8') return exitSplit();

    if (state.mode === 'list') {
      const page = Math.max(1, view.listCapacity - 1);
      const next = {up: state.listIndex - 1, down: state.listIndex + 1, pageup: state.listIndex - page, pagedown: state.listIndex + page, home: 0, end: sessions.length - 1}[name];
      if (next !== undefined) moveList(next, view);
      else if (name === 'return' || name === 'enter') select(state.listIndex);
      else if (name === 's') splitWith(state.listIndex);
      else if (name === 'escape') state.mode = returnMode;
      else if (name === 'f6') state.mode = 'composer';
      return;
    }

    if (state.split && name === 'f7') return select(otherPaneIndex());

    if (name === 'f6') {
      if (state.mode === 'tabs') state.mode = 'composer';
      else {
        state.mode = 'tabs';
        state.tabFocus = session.id;
      }
      return;
    }
    if (state.mode === 'tabs') {
      const index = view.targets.indexOf(view.tabFocus);
      if (name === 'escape') state.mode = 'composer';
      else if (name === 'left' || name === 'right') state.tabFocus = view.targets[(index + (name === 'right' ? 1 : -1) + view.targets.length) % view.targets.length];
      else if (name === 'home') state.tabFocus = view.targets[0];
      else if (name === 'end') state.tabFocus = 'list';
      else if (name === 'down') openList();
      else if (name === 'delete' && view.tabFocus === session.id) requestClose();
      else if (name === 'return' || name === 'enter') activateTarget(view.tabFocus);
      return;
    }

    const page = Math.max(1, view.transcript.budget - 1);
    if (name === 'pageup' || name === 'pagedown') scroll(session, view.transcript, name === 'pageup' ? -page : page);
    else if (name === 'end' && session.anchor) session.anchor = null;
    else if (name === 'escape' && session.pending.length) {
      session.pending = [];
      session.entries.push(['  已停止模拟回复。', 'muted']);
    } else if (name === 'return' || name === 'enter') {
      if (!session.pending.length && session.draft.trim()) {
        if (!session.entries.length) session.title = cells(session.draft.trim()).slice(0, 40).join('');
        session.entries.push(user(session.draft));
        session.draft = '';
        session.caret = 0;
        session.anchor = null;
        session.pending = [...fixtureReply];
      }
    } else {
      const items = cells(session.draft);
      if (name === 'left') session.caret = Math.max(0, session.caret - 1);
      else if (name === 'right') session.caret = Math.min(items.length, session.caret + 1);
      else if (name === 'home') session.caret = 0;
      else if (name === 'end') session.caret = items.length;
      else if (name === 'backspace' && session.caret) {
        items.splice(--session.caret, 1);
        session.draft = items.join('');
      } else if (name === 'delete' && session.caret < items.length) {
        items.splice(session.caret, 1);
        session.draft = items.join('');
      } else if (text && !/[\x00-\x1f\x7f-\x9f\u2028\u2029]/u.test(text)) {
        const prefix = items.slice(0, session.caret).join('') + text;
        session.draft = prefix + items.slice(session.caret).join('');
        session.caret = Math.min(cells(prefix).length, cells(session.draft).length);
      }
    }
  }

  function handleMouse({button, row, column}, width, height) {
    if (button === 'move') {
      const next = row === 0 && column >= 0 && column < width - 1 ? column : undefined;
      if (next === state.pointerColumn) return false;
      state.pointerColumn = next;
      return true;
    }
    const view = frame(width, height);
    if (!view.targets || column < 0 || column >= width - 1) return;
    state.tabStart = view.tabStart;
    const hit = view.hits.find(({row: y, start, end}) => row === y && column >= start && column < end);
    const bounds = view.listBounds;
    const inList = bounds && row >= bounds.top && row < bounds.bottom && column >= bounds.start && column < bounds.end;
    const pane = row >= 1 && row < view.footerTop
      ? view.panes.find(({start, end}) => column >= start && column < end) : undefined;
    if (button === 'click') {
      if (state.mode === 'confirm') {
        if (hit?.target === 'confirm-close') closeActive();
        else if (hit?.target === 'cancel-close') state.mode = returnMode;
      } else if (hit?.action === 'split') splitWith(sessions.findIndex(({id}) => id === hit.target));
      else if (hit?.target === 'exit-split') exitSplit();
      else if (hit) activateTarget(hit.target);
      else if (state.mode === 'list' && !inList) state.mode = returnMode;
      else if (view.panes.length > 1 && pane && !inList) select(sessions.findIndex(({id}) => id === pane.id));
      else if (state.mode === 'tabs' && row === view.footerTop + 1) state.mode = 'composer';
      return;
    }
    if (button !== 'wheel-up' && button !== 'wheel-down') return;
    const delta = button === 'wheel-up' ? -3 : 3;
    if (state.mode === 'list' && inList) moveList(state.listIndex + delta, view);
    else if (state.mode !== 'list' && state.mode !== 'confirm' && pane && row >= view.transcriptTop) {
      scroll(sessions.find(({id}) => id === pane.id), pane.transcript, delta);
    }
  }

  // 每个会话独立推进；后台只更新标记，不切页或移动焦点。
  function tick() {
    let changed = false;
    sessions.forEach((session, i) => {
      if (!session.pending.length) return;
      changed = true;
      session.entries.push(session.pending.shift());
      if (i !== state.active) session.unread = true;
    });
    return changed;
  }

  function animate() {
    if (!sessions.some((session) => session.pending.length)) return false;
    state.shimmerStep++;
    return true;
  }

  return {frame, handleKey, handleMouse, tick, animate};
}

module.exports = {createSessionTabsDemo};
