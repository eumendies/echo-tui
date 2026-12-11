const test = require('node:test');
const assert = require('node:assert/strict');

const { DEFAULT_TUI_THEME, createTuiTheme } = require('../../src/config/theme-config');
const { colorToRgb } = require('../../src/render/colors');
const { displayWidth, safeRenderWidth, stripAnsi } = require('../../src/render/layout');
const { getCommittableMarkdownText, renderMarkdownLines } = require('../../src/render/markdown');
const { getCommittableStreamingText } = require('../../src/render/blocks/streaming-text');

// 默认主题的 markdown/syntax 语义 token 才是断言对象；不要把默认调色板复制成字面量。
const fgCode = (style) => `\x1b[38;2;${colorToRgb(style.foreground).join(';')}m`;
const MARKDOWN = DEFAULT_TUI_THEME.markdown.styles;
const SYNTAX = DEFAULT_TUI_THEME.syntax;
const OSC8_OPEN = /\x1b]8;[^;]*;([^\x07\x1b]*)(?:\x07|\x1b\\)/g;
const OSC8_CLOSE = /\x1b]8;[^;]*;\x1b\\/g;

function hyperlinkTargets(line) {
  return [...line.matchAll(OSC8_OPEN)].map((match) => match[1]).filter(Boolean);
}

function countMatches(line, pattern) {
  return [...line.matchAll(pattern)].length;
}

test('renderMarkdownLines projects headings, paragraphs, lists, quotes, and rules', () => {
  const lines = renderMarkdownLines(
    ['## 标题', '普通段落带 `code` 和 **bold**', '- 一个很长的中文列表项用于测试换行对齐', '2. ordered item', '> quoted text', '---'].join('\n'),
    28,
    '◆ '
  );
  const plainLines = lines.map((line) => stripAnsi(line));

  assert.equal(plainLines[0], '◆ 标题');
  assert.ok(plainLines.some((line) => line.includes('普通段落带 code 和 bold')));
  assert.ok(plainLines.some((line) => line.startsWith('  • 一个很长的中文列表')));
  assert.ok(plainLines.some((line) => line.startsWith('    于测试换行对齐')));
  assert.ok(plainLines.some((line) => line.startsWith('  2. ordered item')));
  assert.ok(plainLines.some((line) => line.startsWith('  │ quoted text')));
  assert.ok(plainLines.some((line) => /^  ─+$/.test(line)));

  for (const line of lines) {
    assert.ok(displayWidth(line) <= safeRenderWidth(28));
  }
});

test('renderMarkdownLines 展开行内制表符，渲染行不留裸 TAB', () => {
  // 终端只在输出时展开 TAB；渲染行必须自己按 8 列制表位展开，
  // 否则 displayWidth 与屏幕列数不一致——覆盖该行的浮层会按错误的列号拼接。
  const lines = renderMarkdownLines('- 制表符宽度：`|\ta\t|\tb\t|`', 80, '◆ ');
  const plain = lines.map(stripAnsi);

  assert.equal(plain.some((line) => line.includes('\t')), false);
  // 前缀 16 列 + 首个竖线后 7 列制表位、`a`、7 列、竖线、7 列、`b`、7 列、竖线。
  assert.equal(displayWidth(plain[0]), 49);
  assert.match(plain[0], /^◆ • 制表符宽度：\| {7}a {7}\| {7}b {7}\|$/u);
});

test('renderMarkdownLines 表格单元格内的制表符同样展开成空格', () => {
  // 表格按 displayWidth 的制表位口径算列宽；单元格里留裸 TAB 会让实际宽度大于排版结果。
  const lines = renderMarkdownLines(['| a\tb | c |', '| --- | --- |', '| d | e\tf |'].join('\n'), 60, '');
  const plain = lines.map((line) => stripAnsi(line));
  const widths = new Set(plain.map((line) => displayWidth(line)));

  assert.equal(plain.some((line) => line.includes('\t')), false);
  // 三行仍然等宽：表头、分隔线与内容行共用同一组列宽。
  assert.equal(widths.size, 1);
});

test('renderMarkdownLines keeps quote gutter styled across wrapped quote lines', () => {
  const lines = renderMarkdownLines('> quoted text that is long enough to wrap onto another terminal line', 28, '◆ ');
  const quoteColor = fgCode(MARKDOWN.quote);

  assert.ok(lines.length > 1);
  // 首行与换行后的续行竖线都使用 quote 样式作为引用边界。
  assert.ok(lines.every((line) => line.includes(`${quoteColor}│ `)));
  // 竖线样式在其自身作用域内闭合，正文保持默认前景色。
  assert.ok(lines.every((line) => line.includes('│ \x1b[39m')));
  assert.ok(lines.every((line) => !line.slice(line.lastIndexOf('│ ') + 2).includes(quoteColor)));
});

test('renderMarkdownLines highlights fenced code directly without drawing a box', () => {
  const lines = renderMarkdownLines(['```ts', '  const value = `raw`;', '  // **not bold**', '```'].join('\n'), 80, '◆ ');
  const plainLines = lines.map((line) => stripAnsi(line));

  assert.ok(!plainLines.includes('◆ ts'));
  assert.ok(plainLines.includes('◆   const value = `raw`;'));
  assert.ok(plainLines.includes('    // **not bold**'));
  assert.ok(lines.some((line) => line.includes(`${fgCode(SYNTAX.keyword)}const`)));
  assert.ok(lines.some((line) => line.includes(`${fgCode(SYNTAX.string)}\`raw\``)));
  assert.ok(lines.some((line) => line.includes(`${fgCode(SYNTAX.comment)}// **not bold**`)));
  assert.ok(!plainLines.some((line) => /[╭╮╰╯┌┐└┘]/.test(line)));
});

test('renderMarkdownLines applies cross-line code highlighting', () => {
  const lines = renderMarkdownLines(['```txt', 'const text = "first', 'second";', '```'].join('\n'), 80, '◆ ');

  assert.ok(lines[0].includes(`${fgCode(SYNTAX.string)}"first\x1b[39m`));
  assert.ok(lines[1].includes(`${fgCode(SYNTAX.string)}second"\x1b[39m`));
});

test('renderMarkdownLines treats unclosed fenced code blocks as code to the end', () => {
  const lines = renderMarkdownLines(['```js', 'const x = 1;', '**still code**'].join('\n'), 80, '◇ ');
  const plainLines = lines.map((line) => stripAnsi(line));

  assert.deepEqual(plainLines, ['◇ const x = 1;', '  **still code**']);
});

test('renderMarkdownLines keeps inline style ANSI from affecting display width', () => {
  const width = 80;
  const lines = renderMarkdownLines('中文 `code` **bold** *dim* ~~gone~~ [link](https://example.com)', width, '◆ ');
  const plain = lines.map((line) => stripAnsi(line)).join('\n');

  assert.match(plain, /中文 code bold dim gone link \(https:\/\/example\.com\)/);
  assert.ok(lines.some((line) => line.includes(`${fgCode(MARKDOWN.inlineCode)}code\x1b[39m`)));
  assert.ok(lines.some((line) => line.includes('\x1b[1mbold\x1b[22m')));
  assert.ok(lines.some((line) => line.includes('\x1b[2mdim\x1b[22m')));
  assert.ok(lines.some((line) => line.includes('\x1b[9mgone\x1b[29m')));
  assert.ok(lines.some((line) => line.includes(`${fgCode(MARKDOWN.link)}link (https://example.com)\x1b[39m`)));

  for (const line of lines) {
    assert.ok(displayWidth(line) <= safeRenderWidth(width));
  }
});

test('renderMarkdownLines emits OSC 8 for Markdown links without changing visible width', () => {
  const line = renderMarkdownLines('see [docs](https://example.com/docs) now', 80, '◆ ')[0];

  assert.equal(stripAnsi(line), '◆ see docs (https://example.com/docs) now');
  assert.deepEqual(hyperlinkTargets(line), ['https://example.com/docs']);
  assert.equal(countMatches(line, OSC8_CLOSE), 1);
  assert.equal(displayWidth(line), displayWidth(stripAnsi(line)));
});

test('renderMarkdownLines emits OSC 8 for links in lists and quotes', () => {
  const lines = renderMarkdownLines('- [list](https://example.com/list)\n> [quote](https://example.com/quote)', 80, '◆ ');
  const targets = lines.flatMap(hyperlinkTargets);

  assert.deepEqual(targets, ['https://example.com/list', 'https://example.com/quote']);
  assert.ok(lines.every((line) => hyperlinkTargets(line).length === countMatches(line, OSC8_CLOSE)));
});

test('renderMarkdownLines closes each wrapped link line independently', () => {
  const lines = renderMarkdownLines('[a very long link label with a target](https://example.com/docs)', 20, '◆ ');

  assert.ok(lines.length > 1);
  for (const line of lines) {
    assert.equal(hyperlinkTargets(line).length, 1);
    assert.equal(countMatches(line, OSC8_CLOSE), 1);
    assert.equal(displayWidth(line), displayWidth(stripAnsi(line)));
  }
});

test('renderMarkdownLines closes a table cell hyperlink before the column separator', () => {
  const lines = renderMarkdownLines(
    ['| Link | Value |', '| --- | --- |', '| [docs](https://example.com/docs) | ok |'].join('\n'),
    80,
    '◆ '
  );
  const row = lines.find((line) => stripAnsi(line).includes('docs (https://example.com/docs)'));

  assert.ok(row);
  assert.deepEqual(hyperlinkTargets(row), ['https://example.com/docs']);
  assert.ok(row.indexOf('\x1b]8;;\x1b\\') < row.indexOf('│'));
});

test('renderMarkdownLines only emits OSC 8 for allowed URL schemes', () => {
  for (const target of ['http://example.com', 'https://example.com', 'mailto:user@example.com']) {
    const line = renderMarkdownLines(`[link](${target})`, 80, '◆ ')[0];
    assert.deepEqual(hyperlinkTargets(line), [target]);
  }

  for (const target of ['javascript:alert(1)', 'data:text/plain,x', 'file:///tmp/x', './relative']) {
    const line = renderMarkdownLines(`[link](${target})`, 80, '◆ ')[0];
    assert.equal(hyperlinkTargets(line).length, 0, target);
    assert.ok(!line.includes('\x1b]8;'), target);
  }
});

test('renderMarkdownLines removes control characters from unsafe link targets', () => {
  const line = renderMarkdownLines('[link](https://example.com/\x1b]8;;bad)', 80, '◆ ')[0];

  assert.equal(hyperlinkTargets(line).length, 0);
  assert.ok(!line.includes('\x1b]8;'));
  assert.equal(stripAnsi(line), '◆ link (https://example.com/]8;;bad)');
});

test('renderMarkdownLines renders heading inline styles and links', () => {
  const line = renderMarkdownLines('## 查看 [文档](https://example.com/docs) `code` **bold**', 80, '◆ ')[0];

  assert.equal(stripAnsi(line), '◆ 查看 文档 (https://example.com/docs) code bold');
  assert.deepEqual(hyperlinkTargets(line), ['https://example.com/docs']);
  assert.ok(line.includes(`${fgCode(MARKDOWN.heading)}`));
  assert.ok(line.includes(`${fgCode(MARKDOWN.inlineCode)}code`));
  assert.ok(line.includes('\x1b[1mbold'));
});

test('renderMarkdownLines autolinks bare HTTP(S) URLs and trims trailing punctuation', () => {
  const line = renderMarkdownLines('访问 https://example.com/docs。 和 https://example.com/next). 结束', 80, '◆ ')[0];

  assert.equal(stripAnsi(line), '◆ 访问 https://example.com/docs。 和 https://example.com/next). 结束');
  assert.deepEqual(hyperlinkTargets(line), ['https://example.com/docs', 'https://example.com/next']);
});

test('renderMarkdownLines keeps balanced parentheses in bare URLs', () => {
  const line = renderMarkdownLines('A https://example.com/a_(b) B', 80, '◆ ')[0];

  assert.deepEqual(hyperlinkTargets(line), ['https://example.com/a_(b)']);
  assert.equal(stripAnsi(line), '◆ A https://example.com/a_(b) B');
});

test('renderMarkdownLines keeps balanced parentheses in Markdown link targets', () => {
  const line = renderMarkdownLines('[wiki](https://example.com/Foo_(bar))', 80, '◆ ')[0];

  assert.deepEqual(hyperlinkTargets(line), ['https://example.com/Foo_(bar)']);
  assert.equal(stripAnsi(line), '◆ wiki (https://example.com/Foo_(bar))');
});

test('renderMarkdownLines stops bare URLs at Chinese punctuation', () => {
  for (const punctuation of ['。', '，', '、', '；', '：', '！', '？', '）']) {
    const line = renderMarkdownLines(`https://example.com/path${punctuation}后面`, 80, '◆ ')[0];

    assert.deepEqual(hyperlinkTargets(line), ['https://example.com/path'], punctuation);
    assert.equal(stripAnsi(line), `◆ https://example.com/path${punctuation}后面`);
  }
});

test('renderMarkdownLines degrades overlong hyperlink targets to text', () => {
  const target = `https://example.com/${'a'.repeat(3000)}`;
  const bare = renderMarkdownLines(target, 80, '◆ ').join('\n');
  const markdown = renderMarkdownLines(`[long](${target})`, 80, '◆ ').join('\n');

  assert.equal(hyperlinkTargets(bare).length, 0);
  assert.equal(hyperlinkTargets(markdown).length, 0);
  assert.ok(stripAnsi(markdown).includes('long (https://example.com/'));
});

test('renderMarkdownLines intentionally leaves narrow table fallback unlinked', () => {
  const text = ['| A | B | C |', '| --- | --- | --- |', '| [link](https://example.com) | 1 | 2 |'].join('\n');
  const lines = renderMarkdownLines(text, 12, '◆ ');

  assert.ok(lines.every((line) => !line.includes('\x1b]8;')));
  assert.ok(lines.map(stripAnsi).join('\n').includes('[link]('));
});

test('renderMarkdownLines does not autolink code or duplicate Markdown link targets', () => {
  const codeLines = renderMarkdownLines('`https://example.com`\n\n```\nhttps://example.com\n```', 80, '◆ ');
  const markdownLink = renderMarkdownLines('[https://a.example](https://b.example)', 80, '◆ ')[0];

  assert.ok(codeLines.every((line) => !line.includes('\x1b]8;')));
  assert.deepEqual(hyperlinkTargets(markdownLink), ['https://b.example']);
  assert.equal(stripAnsi(markdownLink), '◆ https://a.example (https://b.example)');
});

test('renderMarkdownLines keeps syntax highlight ANSI from affecting display width', () => {
  const width = 18;
  const lines = renderMarkdownLines(['```js', 'const veryLongIdentifier = "中文中文中文";', '```'].join('\n'), width, '◆ ');

  assert.ok(lines.length > 1);
  assert.ok(lines.some((line) => line.includes(fgCode(SYNTAX.keyword))));
  for (const line of lines) {
    assert.ok(displayWidth(line) <= safeRenderWidth(width));
  }
});

test('renderMarkdownLines renders pipe tables with unicode internal separators', () => {
  const lines = renderMarkdownLines(
    ['| Name | Count | Notes |', '| --- | ---: | :---: |', '| alpha | 1 | short |', '| beta | 23 | longer wrapped note |'].join('\n'),
    80,
    '◆ '
  );
  const plainLines = lines.map((line) => stripAnsi(line));

  assert.equal(plainLines.length, 5);
  assert.match(plainLines[0], /^◆ Name\s+│ Count │\s+Notes\s+$/);
  assert.match(plainLines[1], /^  ─+┼─+┼─+$/);
  assert.match(plainLines[2], /^  alpha\s+│\s+1 │\s+short\s+$/);
  assert.match(plainLines[3], /^  ─+┼─+┼─+$/);
  assert.match(plainLines[4], /^  beta\s+│\s+23 │ longer wrapped note$/);
  assert.ok(plainLines.every((line) => !line.includes('|')));

  for (const line of lines) {
    assert.ok(displayWidth(line) <= safeRenderWidth(80));
  }
});

test('renderMarkdownLines separates every body row without cutting wrapped cells', () => {
  const lines = renderMarkdownLines(
    ['| 名称 | 说明 |', '| --- | --- |', '| 渲染层 | 一个很长的中文说明用于换行 |', '| 输入层 | 短 |'].join('\n'),
    26,
    '◆ '
  );
  const plainLines = lines.map((line) => stripAnsi(line));

  assert.equal(plainLines.length, 6);
  // 表头下方与两个逻辑行之间各有一条分隔线，单行表格不会再额外加线。
  assert.match(plainLines[1], /^  ─+┼─+$/);
  assert.ok(plainLines[3].includes('说明用于换行'));
  assert.match(plainLines[4], /^  ─+┼─+$/);
  assert.equal(plainLines.filter((line) => line.includes('┼')).length, 2);

  for (const line of lines) {
    assert.ok(displayWidth(line) <= safeRenderWidth(26));
  }
});

test('renderMarkdownLines supports no-outer-pipe tables and escaped pipes', () => {
  const lines = renderMarkdownLines(['Name | Note', '--- | ---', String.raw`alpha | a \| b`].join('\n'), 80, '◆ ');
  const plainLines = lines.map((line) => stripAnsi(line));

  assert.equal(plainLines.length, 3);
  assert.ok(plainLines[0].includes('Name'));
  assert.ok(plainLines[0].includes('│'));
  assert.ok(plainLines[2].includes('a | b'));
  assert.equal((plainLines[2].match(/│/g) ?? []).length, 1);
});

test('renderMarkdownLines wraps wide and chinese table cells within safe width', () => {
  const width = 24;
  const lines = renderMarkdownLines(['| 名称 | 说明 |', '| --- | --- |', '| 中文 | 一个很长的中文说明用于换行 |'].join('\n'), width, '◆ ');
  const plainLines = lines.map((line) => stripAnsi(line));

  assert.ok(plainLines.some((line) => line.includes('│ 一个很长的中文')));
  assert.ok(plainLines.some((line) => line.startsWith('       │ 说明用于换行')));

  for (const line of lines) {
    assert.ok(displayWidth(line) <= safeRenderWidth(width));
  }
});

test('renderMarkdownLines keeps long text table columns readable', () => {
  const markdown = [
    '| 模块 | 场景 | 详细说明 | 预期表现 | 备注 |',
    '| --- | --- | --- | --- | --- |',
    '| 渲染层 | 普通长文本 | 这个单元格包含一段非常长的中文描述，用来测试终端 Markdown 表格在列宽不足时是否能够正确换行，尤其是在中文、英文、数字混合出现的情况下，是否会出现错位、截断、重复绘制或者边框不对齐的问题。 | 表格应保持结构稳定，内容可以自动换行，但不应破坏相邻列的布局。 | 适合测试窄终端窗口。 |'
  ].join('\n');
  const lines = renderMarkdownLines(markdown, 100, '◆ ');
  const plainLines = lines.map((line) => stripAnsi(line));
  const bodyLine = plainLines.find((line) => line.includes('渲染层'));

  assert.ok(bodyLine);
  const cells = bodyLine.slice(displayWidth('◆ ')).split('│').map((cell) => cell.trimEnd());

  assert.equal(cells.length, 5);
  assert.ok(displayWidth(cells[2]) >= 16);
  assert.ok(cells[2].includes('这个单元格包含'));
  assert.ok(!plainLines.some((line) => /│ .{0,4} │/.test(line) && line.includes('这个')));

  for (const line of lines) {
    assert.ok(displayWidth(line) <= safeRenderWidth(100));
  }
});

test('renderMarkdownLines keeps table separators aligned with emoji cells', () => {
  const lines = renderMarkdownLines(['| Status | Note |', '| --- | --- |', '| ✅ | done |', '| 🙂 | ok |', '| 👨‍👩‍👧‍👦 | family |'].join('\n'), 80, '◆ ');
  const plainLines = lines.map((line) => stripAnsi(line));
  const rowLines = plainLines.filter((line) => !line.includes('┼'));
  const separatorColumns = rowLines.map((line) => displayWidth(line.slice(0, line.indexOf('│'))));

  assert.deepEqual(separatorColumns, [9, 9, 9, 9]);
  assert.ok(plainLines.filter((line) => line.includes('┼')).every((line) => displayWidth(line.slice(0, line.indexOf('┼'))) === 9));
  assert.ok(plainLines.some((line) => line.includes('✅')));
  assert.ok(plainLines.some((line) => line.includes('🙂')));
  assert.ok(plainLines.some((line) => line.includes('👨‍👩‍👧‍👦')));

  for (const line of lines) {
    assert.ok(displayWidth(line) <= safeRenderWidth(80));
  }
});

test('renderMarkdownLines aligns tables with supplementary-plane and VS16 chars', () => {
  const lines = renderMarkdownLines(
    ['| Char | Width |', '| --- | --- |', '| 𠀀 | 2 |', '| ⚠ | 1 |', '| ⚠️ | 2 |', '| ♠ | 1 |', '| ♠️ | 2 |'].join('\n'),
    80,
    '◆ '
  );
  const plainLines = lines.map((line) => stripAnsi(line));
  const firstColumnWidths = plainLines.filter((line) => !line.includes('┼'))
    .map((line) => displayWidth(line.slice(0, line.indexOf('│'))));

  // 所有行的第一列边界必须落在同一列：CJK 扩展 B 与 VS16 emoji 按 2 列、文本呈现符号按 1 列。
  assert.deepEqual(firstColumnWidths, [7, 7, 7, 7, 7, 7]);

  for (const line of lines) {
    assert.ok(displayWidth(line) <= safeRenderWidth(80));
  }
});

test('renderMarkdownLines keeps zero-width chars from shifting table borders', () => {
  const lines = renderMarkdownLines(
    ['| Word | Note |', '| --- | --- |', '| c\u0301afe | combining |', '| a\u200bb | zwsp |'].join('\n'),
    80,
    '◆ '
  );
  const plainLines = lines.map((line) => stripAnsi(line));
  const firstColumnWidths = plainLines.filter((line) => !line.includes('┼'))
    .map((line) => displayWidth(line.slice(0, line.indexOf('│'))));

  // 组合音标与 ZWSP 不占列：cafe 视觉宽度 4（c+组合音标=1），列宽 4，边界一致。
  assert.deepEqual(firstColumnWidths, [7, 7, 7]);

  for (const line of lines) {
    assert.ok(displayWidth(line) <= safeRenderWidth(80));
  }
});

test('renderMarkdownLines falls back safely when table is too narrow', () => {
  const width = 8;
  const lines = renderMarkdownLines(['| A | B | C |', '|---|---|---|', '| 1 | 2 | 3 |'].join('\n'), width, '◆ ');
  const plainLines = lines.map((line) => stripAnsi(line));

  assert.ok(plainLines.some((line) => line.includes('| A |')));
  assert.ok(plainLines.some((line) => line.includes('|---|')));
  assert.ok(!plainLines.some((line) => line.includes('│')));

  for (const line of lines) {
    assert.ok(displayWidth(line) <= safeRenderWidth(width));
  }
});

test('renderMarkdownLines treats unconfirmed table-like text as ordinary text', () => {
  const lines = renderMarkdownLines('A | B | C', 80, '◆ ').map((line) => stripAnsi(line));

  assert.deepEqual(lines, ['◆ A | B | C']);
});

test('renderMarkdownLines renders inline markdown inside table cells', () => {
  const lines = renderMarkdownLines(['| Name | Value |', '| --- | --- |', '| `code` | **bold** *dim* ~~gone~~ [link](https://example.com) |'].join('\n'), 80, '◆ ');
  const plain = lines.map((line) => stripAnsi(line)).join('\n');

  assert.match(plain, /code/);
  assert.match(plain, /bold dim gone link \(https:\/\/example\.com\)/);
  assert.ok(lines.some((line) => line.includes(`${fgCode(MARKDOWN.inlineCode)}code\x1b[39m`)));
  assert.ok(lines.some((line) => line.includes('\x1b[1mbold\x1b[22m')));
  assert.ok(lines.some((line) => line.includes('\x1b[2mdim\x1b[22m')));
  assert.ok(lines.some((line) => line.includes('\x1b[9mgone\x1b[29m')));
  assert.ok(lines.some((line) => line.includes(`${fgCode(MARKDOWN.link)}link (https://example.com)\x1b[39m`)));

  for (const line of lines) {
    assert.ok(displayWidth(line) <= safeRenderWidth(80));
  }
});

test('renderMarkdownLines applies custom markdown and syntax theme tokens', () => {
  const theme = createTuiTheme({
    markdown: {
      styles: {
        heading: {foreground: [1, 2, 3], bold: true},
        listMarker: {foreground: [4, 5, 6]},
        quote: {foreground: [7, 8, 9], dim: true},
        tableSeparator: {foreground: [10, 11, 12]},
        inlineCode: {foreground: [13, 14, 15]},
        link: {foreground: [16, 17, 18]}
      }
    },
    syntax: {
      keyword: {foreground: [19, 20, 21], bold: true},
      string: {foreground: [22, 23, 24]}
    }
  });
  const markdown = [
    '## Title',
    '- item',
    '> quote',
    '[link](https://example.com) `code`',
    '| A | B |',
    '| --- | --- |',
    '| x | y |',
    '```js',
    'const text = "value";',
    '```'
  ].join('\n');
  const lines = renderMarkdownLines(markdown, 80, '◆ ', theme);
  const rendered = lines.join('\n');

  assert.ok(rendered.includes('\x1b[1m\x1b[38;2;1;2;3mTitle'));
  assert.ok(rendered.includes('\x1b[38;2;4;5;6m•'));
  assert.ok(rendered.includes('\x1b[38;2;7;8;9m│'));
  assert.ok(rendered.includes('quote'));
  assert.ok(rendered.includes('\x1b[38;2;10;11;12m │ '));
  assert.ok(rendered.includes('\x1b[38;2;13;14;15mcode'));
  assert.ok(rendered.includes('\x1b[38;2;16;17;18mlink (https://example.com)'));
  assert.ok(rendered.includes('\x1b[1m\x1b[38;2;19;20;21mconst'));
  assert.ok(rendered.includes('\x1b[38;2;22;23;24m"value"'));
});

test('renderMarkdownLines unwraps markdown fenced tables only when the fence contains a table', () => {
  const tableFence = renderMarkdownLines(['```markdown', '| A | B |', '|---|---|', '| 1 | 2 |', '```'].join('\n'), 80, '◆ ').map((line) => stripAnsi(line));
  const mdCodeFence = renderMarkdownLines(['```md', '# not rendered as heading', '```'].join('\n'), 80, '◆ ').map((line) => stripAnsi(line));
  const tsFence = renderMarkdownLines(['```ts', '| A | B |', '|---|---|', '```'].join('\n'), 80, '◆ ').map((line) => stripAnsi(line));

  assert.ok(tableFence.some((line) => line.includes('│')));
  assert.ok(!tableFence.some((line) => line.includes('```')));
  assert.deepEqual(mdCodeFence, ['◆ # not rendered as heading']);
  assert.deepEqual(tsFence, ['◆ | A | B |', '  |---|---|']);
});

test('renderMarkdownLines unwraps blockquoted markdown fenced tables without affecting non-markdown fences', () => {
  const tableFence = renderMarkdownLines(['> ```markdown', '> | A | B |', '> |---|---|', '> | 1 | 2 |', '> ```'].join('\n'), 80, '◆ ').map((line) =>
    stripAnsi(line)
  );
  const tsFence = renderMarkdownLines(['> ```ts', '> | A | B |', '> |---|---|', '> ```'].join('\n'), 80, '◆ ').map((line) => stripAnsi(line));

  assert.ok(tableFence.some((line) => line.includes('│')));
  assert.ok(!tableFence.some((line) => line.includes('```')));
  assert.deepEqual(tsFence, ['◆ | A | B |', '  |---|---|']);
});

test('getCommittableMarkdownText keeps unstable tail, table candidates, and unclosed fences pending', () => {
  assert.equal(getCommittableMarkdownText('first\n\nsecond'), 'first\n');
  assert.equal(getCommittableStreamingText('| Name | Count |'), '');
  assert.equal(getCommittableStreamingText('| Name | Count |\n| ---'), '');
  assert.equal(getCommittableStreamingText('| Name | Count |\n| --- | --- |\n| a | b |\n'), '');
  assert.match(getCommittableStreamingText('| Name | Count |\n| --- | --- |\n| a | b |\n\nafter'), /\| a \| b \|/);
  assert.equal(getCommittableStreamingText('before\n\n```ts\nconst value = 1;'), 'before\n');
  assert.equal(getCommittableStreamingText('```md\n| A | B |\n| --- | --- |\n| 1 | 2 |\n```'), '');
  assert.match(getCommittableStreamingText('```md\n| A | B |\n| --- | --- |\n| 1 | 2 |\n```\n\nafter'), /```md/);
});
