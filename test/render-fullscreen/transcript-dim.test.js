const test = require('node:test');
const assert = require('node:assert/strict');

const { dimTranscriptLine } = require('../../src/render-fullscreen/transcript/dim');

const palette = { foreground: [220, 220, 220], background: [20, 20, 20] };

test('dims default and colored text without clearing bold or filling the terminal background', () => {
  const row = dimTranscriptLine('plain\x1b[1;31mred\x1b[22m still red\x1b[0m default', palette);
  assert.equal(row, '\x1b[38;2;160;160;160mplain\x1b[1;31m\x1b[38;2;96;6;6mred\x1b[22m still red\x1b[0m\x1b[38;2;160;160;160m default');
  assert.equal(dimTranscriptLine('   ', palette), '   ');
  assert.equal(dimTranscriptLine('', palette), '');
});

test('blends foreground toward the explicit background without replacing its fill', () => {
  const row = dimTranscriptLine('\x1b[48;5;236;38;2;0;200;100mcode\x1b[49m tail\x1b[39m default', palette);
  assert.match(row, /\x1b\[48;5;236;38;2;0;200;100m\x1b\[38;2;14;154;84mcode/);
  assert.match(row, /\x1b\[49m\x1b\[38;2;6;146;76m tail/);
  assert.match(row, /\x1b\[39m\x1b\[38;2;160;160;160m default/);
});

test('reverse styling keeps the visible fill and restores the background when disabled', () => {
  const row = dimTranscriptLine('\x1b[48;5;232;7m badge \x1b[27m after', palette);
  assert.match(row, /\x1b\[48;5;232;7m\x1b\[39;48;2;72;72;72m badge /);
  assert.match(row, /\x1b\[27m\x1b\[48;5;232;38;2;156;156;156m after/);
});

test('a light theme softens dark ink instead of making it darker', () => {
  assert.equal(dimTranscriptLine('light', {foreground: [20, 20, 20], background: [220, 220, 220]}), '\x1b[38;2;80;80;80mlight');
});

// apply-patch 的增删行是真实生产者：bgGreen/bgRed 会先用 97（亮白）铺前景，再压 256 色背景。
// 一旦 90-97 不再参与混合，亮白正文会原样透出，浮层背后的对比度就降不下来。
test('bright-white diff rows blend through 90-97 instead of leaking the raw foreground', () => {
  const added = '\x1b[97m\x1b[48;5;22m+ added\x1b[49m\x1b[39m';
  assert.equal(
    dimTranscriptLine(added, palette),
    '\x1b[38;2;160;160;160m\x1b[97m\x1b[38;2;185;185;185m\x1b[48;5;22m\x1b[38;2;179;207;179m+ added\x1b[49m\x1b[38;2;185;185;185m\x1b[39m\x1b[38;2;160;160;160m'
  );

  // 无背景的纯 97 行同样必须被压暗，否则整行会保持原亮度。
  assert.equal(
    dimTranscriptLine('\x1b[97mgamma\x1b[39m', palette),
    '\x1b[38;2;160;160;160m\x1b[97m\x1b[38;2;185;185;185mgamma\x1b[39m\x1b[38;2;160;160;160m'
  );
});
