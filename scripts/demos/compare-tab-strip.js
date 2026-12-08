#!/usr/bin/env node
'use strict';

// 并排对比 demo 与真实实现的标签栏首行：先 npm run build，再运行本脚本。
const { createSessionTabsDemo } = require('./session-tabs');
const { DEFAULT_TUI_THEME } = require('../../dist/src/config/theme-config');
const { renderTabStrip } = require('../../dist/src/render-fullscreen/tab-bar/tab-strip');

const options = { columns: 100, step: 0, hover: null };
for (const arg of process.argv.slice(2)) {
  const [key, value] = arg.replace(/^--/, '').split('=');
  if (key === 'columns') options.columns = Number(value);
  else if (key === 'step') options.step = Number(value);
  else if (key === 'hover') options.hover = value;
}

/** 把一行拆成「颜色状态 + 文本」的分段，肉眼对齐两边。 */
function segments(line) {
  let fg = null;
  let bg = null;
  let bold = false;
  const cells = [];
  for (const part of line.split(/(\x1b\[[0-9;]*m)/u)) {
    if (part.startsWith('\x1b[')) {
      const codes = part.slice(2, -1).split(';').map(Number);
      if (codes[0] === 0 && codes.length === 1) { fg = bg = null; bold = false; continue; }
      for (let index = 0; index < codes.length; index += 1) {
        const code = codes[index];
        if (code === 0) { fg = bg = null; bold = false; }
        else if (code === 1) bold = true;
        else if (code === 22) bold = false;
        else if (code === 39) fg = null;
        else if (code === 49) bg = null;
        else if (code === 38 || code === 48) {
          const mode = codes[index + 1];
          if (mode === 2) {
            const rgb = codes.slice(index + 2, index + 5).join(',');
            if (code === 38) fg = rgb; else bg = rgb;
            index += 4;
          } else if (mode === 5) {
            if (code === 38) fg = 'c' + codes[index + 2]; else bg = 'c' + codes[index + 2];
            index += 2;
          }
        }
      }
      continue;
    }
    for (const char of part) cells.push({ char, fg, bg, bold });
  }
  const runs = [];
  for (const cell of cells) {
    const key = 'bg=' + (cell.bg || 'default') + ' fg=' + (cell.fg || 'default') + (cell.bold ? ' bold' : '');
    const last = runs[runs.length - 1];
    if (last && last.key === key) last.text += cell.char;
    else runs.push({ key, text: cell.char });
  }
  return runs;
}

function report(label, line) {
  console.log(`${label}  可见宽 ${[...String(line).replace(/\x1b\[[0-9;]*m/gu, '')].length}`);
  console.log('  |' + line.replace(/\x1b\[[0-9;]*m/gu, '') + '|');
  for (const run of segments(line)) console.log('    ' + run.key.padEnd(38) + JSON.stringify(run.text));
  console.log('');
}

const demo = createSessionTabsDemo({});
const demoLine = demo.frame(options.columns, 24).lines[0];
report('demo ', demoLine);

const items = [
  { id: 'tab-1', title: '重构状态面板', active: true, running: false, unread: false, waiting: false },
  { id: 'tab-2', title: '排查测试', active: false, running: true, unread: false, waiting: false },
  { id: 'tab-3', title: '文档整理', active: false, running: false, unread: false, waiting: false }
];
const state = { items, shimmerStep: options.step };
if (options.hover) {
  // 入口用固定身份（`new` / `list`），标签槽位用 id。
  const action = options.hover === 'new' || options.hover === 'list' ? options.hover : 'activate';
  const id = action === 'activate' ? options.hover : '';
  state.hoveredRegionId = `tab-bar:tab:${action}:${id}`;
}
report('ours ', renderTabStrip(state, options.columns, DEFAULT_TUI_THEME).line);
