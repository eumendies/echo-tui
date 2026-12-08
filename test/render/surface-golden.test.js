'use strict';

// command surface 渲染基线护栏。
// 目的：在 command/render 解耦与后续视图改造中，证明「除显式声明的行为变化外，
// 21 种 surface 在多种终端宽度下的渲染输出逐字节不变」。
// 更新方式：确认差异确属预期后运行 `node tmp/gen-surface-golden.js` 重新生成指纹。

const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const test = require('node:test');

const {DEFAULT_TUI_THEME} = require('../../src/config/theme-config');
const {renderCommandSurface} = require('../../src/render/footer/command-surfaces');
const {createSurfaceFixtures} = require('../fixtures/command-surfaces');
const {SURFACE_GOLDEN} = require('./surface-golden.snapshot');

const WIDTHS = [48, 80, 120];
const MAX_LINES = 24;

// 覆盖断言：新增 surface kind 时必须同步新增 fixture，避免基线静默漏测。
const EXPECTED_SURFACE_KINDS = [
  'agents',
  'btw',
  'choice',
  'config',
  'confirm',
  'context',
  'copy',
  'diff',
  'effort',
  'file_picker',
  'hooks',
  'info',
  'mcp',
  'memory',
  'prompts',
  'resume',
  'scale',
  'select',
  'skills',
  'status',
  'tasks',
  'usage'
];

const fixtures = createSurfaceFixtures();

/** 把一组 surface 在指定宽度下的渲染行压成稳定指纹。 */
function fingerprint(surfaces, width) {
  const rendered = surfaces.map((surface) => renderCommandSurface(surface, width, {
    maxLines: MAX_LINES,
    theme: DEFAULT_TUI_THEME
  }).lines.join('\n'));

  return createHash('sha1').update(rendered.join('\n\u0000\n')).digest('hex');
}

test('surface golden covers every fixture at every width', () => {
  const names = Object.keys(fixtures).sort();
  assert.deepEqual(names, Object.keys(SURFACE_GOLDEN).sort());
  assert.equal(names.length > 0, true);
});

test('surface fixtures cover every command surface kind', () => {
  const kinds = new Set(Object.values(fixtures).flat().map((surface) => surface.kind));
  assert.deepEqual(Array.from(kinds).sort(), EXPECTED_SURFACE_KINDS.slice().sort());
});

for (const width of WIDTHS) {
  test(`surface golden is stable at ${width} columns`, () => {
    for (const name of Object.keys(fixtures).sort()) {
      const actual = fingerprint(fixtures[name], width);
      assert.equal(
        actual,
        SURFACE_GOLDEN[name][width],
        `${name} @ ${width} 列的渲染输出已变化。若差异确属预期，请重新生成基线快照。`
      );
    }
  });
}

test('surface golden renders without writing the last terminal column', () => {
  const {displayWidth} = require('../../src/render/layout');

  for (const name of Object.keys(fixtures).sort()) {
    for (const width of WIDTHS) {
      for (const surface of fixtures[name]) {
        const layout = renderCommandSurface(surface, width, {maxLines: MAX_LINES, theme: DEFAULT_TUI_THEME});

        for (const line of layout.lines) {
          assert.equal(
            displayWidth(line) <= width,
            true,
            `${name} @ ${width} 列出现超出终端宽度的渲染行：${JSON.stringify(line)}`
          );
        }
      }
    }
  }
});
