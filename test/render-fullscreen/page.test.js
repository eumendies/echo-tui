const test = require('node:test');
const assert = require('node:assert/strict');

const {createTuiTheme} = require('../../src/config/theme-config');
const {resolveFooterTheme} = require('../../src/render/colors');
const {displayWidth, stripAnsi} = require('../../src/render/layout');
const {fitColumn, pageJoinColumns} = require('../../src/render-fullscreen/pages/page');

const footerTheme = resolveFooterTheme(createTuiTheme({}));

function firstDividerColumn(line) {
  let column = 0;
  for (const char of stripAnsi(line)) {
    if (char === '│') return column;
    column += displayWidth(char);
  }
  return -1;
}

test('fitColumn pads and truncates content to the exact column width', () => {
  assert.equal(stripAnsi(fitColumn('abc', 6)), 'abc   ');
  assert.equal(stripAnsi(fitColumn('abcdefgh', 4)).trimEnd(), 'abcd');
  assert.equal(fitColumn('', 4), '    ');
  assert.equal(fitColumn('abc', 0), '');
});

test('fitColumn keeps wide characters whole at the truncation boundary', () => {
  const fitted = fitColumn('视图视图', 5);

  assert.equal(displayWidth(fitted), 5);
  assert.equal(stripAnsi(fitted), '视图 ');
});

test('fitColumn keeps styling when it truncates', () => {
  const fitted = fitColumn(`\u001b[31m${'x'.repeat(12)}\u001b[0m`, 5);

  assert.equal(displayWidth(fitted), 5);
  assert.match(fitted, /\u001b\[31m/);
});

test('pageJoinColumns pins the divider to the left column width', () => {
  const overlong = 'x'.repeat(40);
  const rows = [
    pageJoinColumns('left', 'right', 12, 10, footerTheme),
    pageJoinColumns(overlong, '', 12, 10, footerTheme),
    pageJoinColumns('', overlong, 12, 10, footerTheme),
    pageJoinColumns(overlong, overlong, 12, 10, footerTheme)
  ];

  for (const row of rows) {
    assert.equal(displayWidth(row), 12 + 3 + 10);
    // 0-based 列：左栏 12 列之后是分隔用的空格，竖线落在第 13 列。
    assert.equal(firstDividerColumn(row), 12 + 1);
  }
});
