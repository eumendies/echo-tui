'use strict';

const PREFIX = '\x1b[<';
const REPORT = /^\x1b\[<(\d{1,3});(\d{1,4});(\d{1,4})([Mm])/;
const PARTIAL = /^\x1b\[<\d{0,3}(?:;\d{0,4}(?:;\d{0,4})?)?$/;

// 鼠标报告先于 readline 分流；短暂保留前缀，支持分块输入但不吞掉裸 Esc。
function createMouseFilter(onKeyData, onMouse, {motion = false} = {}) {
  let pending = '';
  let timer;

  function feed(input) {
    clearTimeout(timer);
    let chunk = pending + input;
    pending = '';
    while (chunk) {
      const next = chunk.indexOf(PREFIX);
      if (next < 0) {
        const tail = chunk.endsWith('\x1b[') ? 2 : chunk.endsWith('\x1b') ? 1 : 0;
        if (tail) pending = chunk.slice(-tail);
        if (chunk.length > tail) onKeyData(chunk.slice(0, chunk.length - tail));
        break;
      }
      if (next > 0) onKeyData(chunk.slice(0, next));
      chunk = chunk.slice(next);
      const match = chunk.match(REPORT);
      if (!match) {
        if (PARTIAL.test(chunk)) {
          pending = chunk;
          break;
        }
        chunk = chunk.slice(PREFIX.length);
        continue;
      }
      const [, flags, x, y, terminator] = match;
      const code = Number(flags) & ~28;
      const button = motion && code === 35 ? 'move' : ({0: 'click', 64: 'wheel-up', 65: 'wheel-down'})[code];
      if (button && terminator === 'M' && +x > 0 && +y > 0) onMouse({button, column: +x - 1, row: +y - 1});
      chunk = chunk.slice(match[0].length);
    }
    if (pending) timer = setTimeout(() => {
      const rest = pending;
      pending = '';
      if (!rest.startsWith(PREFIX)) onKeyData(rest);
    }, 30);
  }

  return {feed, stop() { clearTimeout(timer); pending = ''; }};
}

module.exports = {createMouseFilter};
