'use strict';

const {footer: {colors}} = require('../../src/config/themes/default.json');

const segmenter = new Intl.Segmenter(undefined, {granularity: 'grapheme'});
const cells = (text) => Array.from(segmenter.segment(text), ({segment}) => segment);
const size = (cell) => /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe6f\uff01-\uff60\uffe0-\uffe6\u{20000}-\u{3fffd}]|\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(cell) ? 2 : 1;
const widthOf = (text) => cells(text).reduce((sum, cell) => sum + size(cell), 0);
const spaces = (n) => ' '.repeat(Math.max(0, n));
const TAB_MIN_WIDTH = 18;
const TAB_MAX_WIDTH = 26;
const TAB_CHROME = 2;
const CLOSE_WIDTH = 3;
const SPLIT_MIN_COLUMNS = 80;
const SHIMMER_ACTIVE_FRAMES = 30;
const SHIMMER_PAUSE_FRAMES = 10;
const SHIMMER_FEATHER = 2.8;
const SHIMMER_LIGHT = [102, 109, 116];
// 三档标签底色（默认主题 codeBackground = ANSI 236）：活动点亮并偏强调色、运行中保持局部底色、空闲凹陷一档。
const TAB_ACTIVE_BACKGROUND = [61, 89, 92];
const TAB_IDLE_BACKGROUND = {ansi256: 234};
const TAB_HOVER_BACKGROUND = [52, 66, 76];
const TAB_UNREAD_FOREGROUND = [96, 210, 165];
// 默认主题的灰底（ANSI 236）与列表选中底色（ANSI 23）。
const SWEEP_BASES = {codeBackground: [48, 48, 48], selectionBackground: [0, 95, 95]};

function take(items, cap, offset = 0) {
  let end = offset;
  while (end < items.length && (cap -= size(items[end])) >= 0) end++;
  return end;
}

function clip(text, cap) {
  if (cap <= 0) return '';
  const items = cells(text);
  return take(items, cap) === items.length ? text : items.slice(0, take(items, cap - 1)).join('') + '…';
}

function transcriptWindow(session, width, budget) {
  const rows = session.entries.flatMap(([text, tone], entry) => {
    const items = cells(text);
    const lines = [];
    let offset = 0;
    do {
      const end = take(items, width, offset);
      lines.push({text: items.slice(offset, end).join(''), tone, entry, offset});
      offset = end;
    } while (offset < items.length);
    return lines;
  });
  const bottom = Math.max(0, rows.length - budget);
  const {anchor} = session;
  const anchorRow = anchor ? rows.findLastIndex(({entry, offset}) => entry < anchor.entry || (entry === anchor.entry && offset <= anchor.offset)) : bottom;
  const top = Math.min(Math.max(0, anchorRow), bottom);
  return {rows, top, bottom, budget};
}

function composerWindow(session, width) {
  const items = cells(session.draft);
  let start = 0;
  let before = items.slice(0, session.caret).reduce((sum, cell) => sum + size(cell), 0);
  // 右端至少留一格，让光标不会落进安全末列或覆盖截断符。
  while (before + Number(start > 0) >= width - 1) before -= size(items[start++]);
  const left = start ? '‹' : '';
  const cap = width - left.length;
  let end = take(items, cap, start);
  if (end < items.length) end = take(items, cap - 1, start);
  const text = items.slice(start, end).join('');
  const right = end < items.length ? spaces(cap - widthOf(text) - 1) + '›' : '';
  return {left, text, right, caret: left.length + before};
}

function renderSessionTabs(state, columns, height, plain) {
  const lines = Array(height).fill('');
  const hits = [];
  const safe = columns - 1;
  if (columns < 24 || height < 9) {
    if (safe > 0 && height) lines[0] = clip('窗口太小 · Ctrl+C 退出', safe);
    return {lines, hits};
  }

  const {sessions, active, split, mode, listIndex, listTop, confirmClose} = state;
  const session = sessions[active];
  const showSplit = !!split && columns >= SPLIT_MIN_COLUMNS;
  const inner = safe - 2;
  const status = height - 1;
  const footerTop = status - (mode === 'confirm' ? 3 : 2);
  // 矮屏先保留两行列表和两行未被盖住的对话，再给浮层加上下留白。
  const listPadY = height >= 11 ? 1 : 0;
  const listCapacity = mode === 'list' ? Math.min(sessions.length, height - 7 - 2 * listPadY, 8) : 0;
  const listStart = Math.max(0, Math.min(listTop, listIndex, sessions.length - listCapacity));
  const firstListEntry = listCapacity ? Math.max(listStart, listIndex - listCapacity + 1) : 0;
  const transcriptTop = showSplit ? 2 : 1;
  // 等宽槽位不受标题或选中态影响；只在当前标签离开可见范围时移动窗口。
  const tabBudget = inner - 8;
  const tabCount = Math.min(sessions.length, Math.max(1, Math.floor(tabBudget / TAB_MIN_WIDTH)));
  const tabWidth = Math.min(TAB_MAX_WIDTH, Math.floor(tabBudget / tabCount));
  const tabStart = Math.max(active - tabCount + 1, Math.min(state.tabStart, active, sessions.length - tabCount));
  const visibleTabs = sessions.slice(tabStart, tabStart + tabCount);
  const targets = [...visibleTabs.map((tab) => tab.id), 'new', 'list'];
  const tabFocus = targets.includes(state.tabFocus) ? state.tabFocus : 'list';

  function paint(text, tone, {background, bold, underline} = {}) {
    if (!text || plain) return text;
    const color = (token, base) => {
      const value = typeof token === 'string' ? colors[token] : token;
      return Array.isArray(value) ? `${base};2;${value.join(';')}` : `${base};5;${value.ansi256}`;
    };
    const codes = [tone && color(tone, 38), background && color(background, 48), bold && '1', underline && '4'].filter(Boolean);
    return codes.length ? `\x1b[${codes.join(';')}m${text}\x1b[0m` : text;
  }

  // 亮带以亚列步长向外传播；宽字按各显示列的亮度取平均，文字本身不拆开。
  function paintSweep(text, tone, style, width, offset = 0) {
    const phase = state.shimmerStep % (SHIMMER_ACTIVE_FRAMES + SHIMMER_PAUSE_FRAMES);
    if (plain || phase >= SHIMMER_ACTIVE_FRAMES) return paint(text, tone, style);
    const center = width / 2;
    const radius = phase * (center - 0.5 + SHIMMER_FEATHER) / (SHIMMER_ACTIVE_FRAMES - 1);
    const strength = 0.72 * (0.45 + 0.55 * Math.min(phase / 4, 1));
    const base = Array.isArray(style.background) ? style.background : SWEEP_BASES[style.background];
    return cells(text).map((cell) => {
      const columns = size(cell);
      let sum = 0;
      for (let i = 0; i < columns; i++) {
        const distance = Math.abs(Math.abs(offset + i + 0.5 - center) - radius);
        if (distance < SHIMMER_FEATHER) sum += (1 + Math.cos(Math.PI * distance / SHIMMER_FEATHER)) / 2;
      }
      offset += columns;
      const tint = base.map((channel, i) => Math.round(channel + (SHIMMER_LIGHT[i] - channel) * strength * sum / columns));
      const background = tint.some((channel, i) => channel !== base[i]) ? tint : style.background;
      return paint(cell, tone, {...style, background});
    }).join('');
  }

  let x = 1;
  lines[0] = ' ';
  function tabSegment(text, tone, style, target, sweep) {
    lines[0] += sweep ? paintSweep(text, tone, style, sweep.width, x - sweep.start) : paint(text, tone, style);
    const end = x + widthOf(text);
    if (target !== undefined) hits.push({row: 0, start: x, end, target});
    x = end;
  }

  for (const tab of visibleTabs) {
    const current = tab === session;
    const running = tab.pending.length > 0;
    const nameWidth = tabWidth - TAB_CHROME - CLOSE_WIDTH;
    const name = clip(tab.title, nameWidth);
    const hovered = mode !== 'confirm' && state.pointerColumn >= x && state.pointerColumn < x + tabWidth;
    const style = {background: hovered ? TAB_HOVER_BACKGROUND : current ? TAB_ACTIVE_BACKGROUND : running ? 'codeBackground' : TAB_IDLE_BACKGROUND, bold: current, underline: mode === 'tabs' && tabFocus === tab.id};
    const sweep = running ? {start: x, width: tabWidth} : null;
    const tone = current ? 'accent' : !running && tab.unread ? TAB_UNREAD_FOREGROUND : hovered ? 'white' : running ? 'text' : 'muted';
    tabSegment(' ' + name + spaces(nameWidth - widthOf(name) + 1), tone, style, tab.id, sweep);
    // 未选中时，关闭按钮的预留位仍属于标签的点击区域。
    if (current) tabSegment('×' + spaces(CLOSE_WIDTH - 1), 'muted', {background: style.background}, 'close', sweep);
    else tabSegment(spaces(CLOSE_WIDTH), null, style, tab.id, sweep);
  }
  tabSegment(' ', null);
  tabSegment(' + ', 'accent', {underline: mode === 'tabs' && tabFocus === 'new'}, 'new');
  const listColumn = x;
  tabSegment(' ⋯ ', visibleTabs.length < sessions.length || mode === 'list' ? 'accent' : 'muted', {underline: mode === 'tabs' && tabFocus === 'list'}, 'list');

  const paneWidth = showSplit ? Math.floor((safe - 1) / 2) : safe;
  const panes = (showSplit ? split.map((id) => sessions.find((tab) => tab.id === id)) : [session]).map((tab, index) => {
    const width = paneWidth - 2;
    const transcript = transcriptWindow(tab, width, footerTop - transcriptTop);
    const visible = transcript.rows.length ? transcript.rows.slice(transcript.top, transcript.top + transcript.budget)
      : [{text: clip('新会话 · 输入消息开始', width), tone: 'muted'}];
    const start = index * (paneWidth + 1);
    return {id: tab.id, start, end: start + paneWidth, transcript, visible, tab};
  });
  const transcript = panes.find(({id}) => id === session.id).transcript;
  const transcriptLines = Array.from({length: footerTop - 1}, () => []);
  if (showSplit) {
    for (const [row, spans] of transcriptLines.entries()) {
      panes.forEach(({tab, visible}, index) => {
        if (index) spans.push({text: '│', tone: 'rail'});
        spans.push({text: ' '});
        let used = 1;
        if (row === 0) {
          const current = tab === session;
          const hint = tab.anchor ? (current ? '历史 · End' : '历史') : '';
          const hintWidth = hint ? widthOf(hint) + 1 : 0;
          const title = clip(tab.title, paneWidth - 4 - hintWidth);
          const heading = `${current ? '› ' : '  '}${title}`;
          spans.push({text: heading, tone: current ? 'accent' : 'muted', bold: current});
          used += widthOf(heading);
          if (hint) {
            spans.push({text: spaces(paneWidth - used - hintWidth) + hint, tone: 'muted'});
            used = paneWidth - 1;
          }
        } else if (visible[row - 1]) {
          const {text, tone} = visible[row - 1];
          spans.push({text, tone});
          used += widthOf(text);
        }
        if (!index) spans.push({text: spaces(paneWidth - used)});
      });
    }
  } else {
    panes[0].visible.forEach(({text, tone}, i) => {
      transcriptLines[i].push({text: ' '}, {text, tone});
    });
  }
  transcriptLines.forEach((spans, i) => {
    lines[i + 1] = spans.map((span) => paint(span.text, span.tone, span)).join('');
  });

  let listBounds;
  if (listCapacity) {
    const width = Math.min(inner, 48);
    const start = Math.max(1, Math.min(listColumn + 3 - width, safe - width - 1));
    const end = start + width;
    listBounds = {top: 1, bottom: 2 + listCapacity + 2 * listPadY, start, end};
    const padX = 2;
    const contentWidth = width - 2 * padX;
    const style = {background: 'codeBackground'};
    const inset = paint(spaces(padX), null, style);
    // 按显示列保留矩形外的原样式；跨边界的宽字不拆开，露出的半格用空格补齐。
    function paintSlice(spans, from, to, padEnd = false) {
      let column = 0;
      let last = from;
      let output = '';
      for (const span of spans) {
        let text = '';
        let start;
        for (const cell of cells(span.text)) {
          const next = column + size(cell);
          if (column >= from && next <= to) {
            start ??= column;
            text += cell;
          }
          column = next;
        }
        if (text) {
          output += spaces(start - last) + paint(text, span.tone, span);
          last = start + widthOf(text);
        }
      }
      return output + (padEnd ? spaces(to - last) : '');
    }
    function overlay(row, content) {
      const spans = transcriptLines[row - 1];
      lines[row] = paintSlice(spans, 0, start, true) + content + paintSlice(spans, end, safe);
    }
    const headingRow = 1 + listPadY;
    if (listPadY) {
      const blank = paint(spaces(width), null, style);
      overlay(listBounds.top, blank);
      overlay(listBounds.bottom - 1, blank);
    }
    const page = `${listIndex + 1}/${sessions.length}`;
    const title = '会话标签';
    overlay(headingRow, inset + paint(title + spaces(contentWidth - widthOf(title) - page.length) + page, 'muted', {...style, bold: true}) + inset);
    for (let i = 0; i < listCapacity; i++) {
      const row = headingRow + 1 + i;
      const index = firstListEntry + i;
      const tab = sessions[index];
      const action = index === active ? '' : ' 分屏';
      const actionWidth = widthOf(action);
      const nameWidth = contentWidth - 4 - actionWidth;
      const name = clip(tab.title, nameWidth);
      const rowStyle = index === listIndex ? {background: 'selectionBackground'} : style;
      const tone = index === active ? 'accent' : !tab.pending.length && tab.unread ? TAB_UNREAD_FOREGROUND : 'text';
      overlay(row, inset + paint(index === listIndex ? '› ' : '  ', 'accent', rowStyle)
        + (tab.pending.length ? paintSweep(name, tone, rowStyle, widthOf(name)) : paint(name, tone, rowStyle))
        + paint(spaces(nameWidth - widthOf(name)), null, rowStyle)
        + paint(index === active ? ' ✓' : '  ', 'accent', rowStyle)
        + paint(action, 'accent', rowStyle) + inset);
      const actionStart = end - padX - actionWidth;
      hits.push({row, start: start + padX, end: actionStart, target: tab.id});
      if (actionWidth) hits.push({row, start: actionStart, end: end - padX, target: tab.id, action: 'split'});
    }
  }

  let caret;
  if (mode === 'confirm') {
    const reason = session.pending.length && session.draft ? '会停止生成并丢弃草稿'
      : session.pending.length ? '会停止生成' : session.draft ? '有未发送草稿' : '只关闭这个标签';
    const style = {background: 'codeBackground'};
    const title = clip(`关闭「${session.title}」？`, inner);
    lines[footerTop] = paint(` ${title}${spaces(safe - 1 - widthOf(title))}`, 'text', {...style, bold: true});
    lines[footerTop + 1] = paint(` ${reason}${spaces(safe - 1 - widthOf(reason))}`, 'warning', style);
    lines[footerTop + 2] = paint(' ', null, style)
      + paint(' 取消 ', confirmClose ? 'muted' : 'accent', {...style, bold: !confirmClose, underline: !confirmClose})
      + paint(' 关闭 ', confirmClose ? 'danger' : 'muted', {...style, bold: confirmClose, underline: confirmClose})
      + paint(spaces(safe - 13), null, style);
    hits.push({row: footerTop + 2, start: 1, end: 7, target: 'cancel-close'}, {row: footerTop + 2, start: 7, end: 13, target: 'confirm-close'});
  } else {
    const exitLabel = split ? (inner >= 27 ? ' 退出分屏 F8' : ' 退出分屏') : '';
    const exitWidth = widthOf(exitLabel);
    const hintRoom = inner - exitWidth - 1;
    const hint = showSplit ? '' : split ? (session.anchor ? '已折叠 · End 回底部' : '分屏已折叠')
      : session.anchor ? '历史消息 · End 回到底部' : '';
    const scrollHint = clip(hint, hintRoom);
    const railWidth = inner - exitWidth - (scrollHint ? widthOf(scrollHint) + 1 : 0);
    const rail = showSplit ? '─'.repeat(paneWidth - 1) + '┴' + '─'.repeat(railWidth - paneWidth) : '─'.repeat(railWidth);
    lines[footerTop] = ' ' + paint(rail, 'rail') + (scrollHint ? paint(' ' + scrollHint, 'muted') : '') + paint(exitLabel, 'accent');
    if (split) hits.push({row: footerTop, start: safe - 1 - exitWidth, end: safe - 1, target: 'exit-split'});
    const prefix = split ? ` 发往「${clip(session.title, Math.min(24, safe - 19))}」 › ` : ' › ';
    const prefixWidth = widthOf(prefix);
    const draftWidth = safe - prefixWidth - 1;
    const view = composerWindow(session, draftWidth);
    const placeholder = !session.draft && mode !== 'composer' ? clip('输入消息', draftWidth) : '';
    lines[footerTop + 1] = ' ' + paint(prefix.slice(1), 'accent') + paint(view.left, 'muted') + paint(view.text, 'text') + paint(view.right || placeholder, 'muted');
    if (mode === 'composer') caret = {row: footerTop + 2, column: prefixWidth + 1 + view.caret};
  }

  const left = `gpt-5 · ${session.project}`;
  const right = mode === 'list' ? (inner >= 46 ? '↑↓ 选择 · S 分屏 · Esc 返回' : '↑↓ · S 分屏')
    : mode === 'tabs' ? '←→ 选择 · Enter 打开' : mode === 'confirm' ? 'Esc 取消'
    : session.pending.length ? '生成中 · Esc 停止' : session.context ? `ctx ${session.context}` : '样例会话';
  const withHint = `${left}  F6 标签${split ? ' · F7 换栏' : ''}`;
  const leftMax = inner - widthOf(right) - 2;
  const statusLeft = mode === 'composer' && widthOf(withHint) <= leftMax ? withHint : clip(left, leftMax);
  lines[status] = leftMax > 0 ? ' ' + paint(statusLeft, 'muted')
    + spaces(inner - widthOf(statusLeft) - widthOf(right)) + paint(right, 'muted') : ' ' + paint(clip(right, inner), 'muted');

  return {lines, hits, caret, targets, tabFocus, tabStart, panes, transcript, transcriptTop, footerTop, firstListEntry, listCapacity, listBounds};
}

module.exports = {cells, renderSessionTabs};
