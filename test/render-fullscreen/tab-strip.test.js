const test = require('node:test');
const assert = require('node:assert/strict');

const { createTuiTheme } = require('../../src/config/theme-config');
const { displayWidth, stripAnsi } = require('../../src/render/layout');
const { TAB_BAR_OWNER, renderTabStrip } = require('../../src/render-fullscreen/tab-bar/tab-strip');

const theme = createTuiTheme({});

function item(id, title, overrides = {}) {
  return { id, title, active: false, running: false, unread: false, waiting: false, ...overrides };
}

function strip(items, columns, extra = {}) {
  return renderTabStrip({ items, shimmerStep: 0, ...extra }, columns, theme);
}

/** 区域 → 可读片段；断言列区间而不是渲染细节。 */
function regionsOf(render) {
  return render.regions.map((region) => ({
    action: region.target.action,
    id: region.target.id,
    start: region.columnStart,
    end: region.columnEnd
  }));
}

test('等宽槽位：活动标签带关闭位，末尾固定新建与溢出入口', () => {
  const render = strip([item('tab-1', '重构状态面板', { active: true })], 80);
  const plain = stripAnsi(render.line);

  assert.equal(displayWidth(render.line) <= 79, true);
  assert.match(plain, /重构状态面板/u);
  assert.match(plain, /×/u);
  assert.match(plain, /\+.*⋯/u);
  // 单标签也显示标签栏，槽位宽度收敛在 18..26 列之间。
  assert.deepEqual(regionsOf(render), [
    { action: 'activate', id: 'tab-1', start: 1, end: 26 },
    { action: 'close', id: 'tab-1', start: 24, end: 26 },
    { action: 'new', id: undefined, start: 28, end: 30 },
    { action: 'list', id: undefined, start: 31, end: 33 }
  ]);
});

test('状态只由前景色表达：等待确认、运行中与未读各占一色', () => {
  const items = [
    item('tab-1', '重构状态面板', { active: true }),
    item('tab-2', '排查测试', { running: true }),
    item('tab-3', '文档整理', { unread: true }),
    item('tab-4', '发布清单', { waiting: true })
  ];
  const render = strip(items, 120, { hoveredRegionId: `${TAB_BAR_OWNER}:tab:activate:tab-2` });
  const plain = stripAnsi(render.line);

  assert.equal(displayWidth(render.line) <= 119, true);
  for (const title of ['重构状态面板', '排查测试', '文档整理', '发布清单']) {
    assert.ok(plain.includes(title), `missing ${title}`);
  }
  // 标签栏不再带状态字形：等待确认也不占列，全部状态由前景色承载。
  assert.doesNotMatch(plain, /●/u);
  assert.equal(titleForeground(render.line, '重构状态面板'), '0;200;220');   // 活动：强调色
  assert.equal(titleForeground(render.line, '发布清单'), '240;190;120');     // 等待确认：warning
  assert.equal(titleForeground(render.line, '排查测试'), '205;213;222');     // 运行中压过 hover
  assert.equal(titleForeground(render.line, '文档整理'), '96;210;165');      // 未读：success
  // 运行中标签的亮带只改背景：同一槽位的可见文本在不同步进下保持一致。
  const later = strip(items, 120, { shimmerStep: 6 });
  assert.equal(stripAnsi(later.line), plain);
  assert.notEqual(later.line, render.line);
});

/** 取标题所在的文本片段最近一次设置的前景色 RGB；用来断言「状态由颜色表达」。 */
function titleForeground(line, title) {
  const plain = stripAnsi(line);
  const target = displayWidth(plain.slice(0, plain.indexOf(title)));
  let foreground = null;
  let column = 0;

  for (const token of line.match(/\x1b\[[0-9;]*m|[^\x1b]+/g)) {
    if (token.startsWith('\x1b[')) {
      // 槽位把前景与背景写在同一个 SGR 里，因此要按参数逐个解析，不能整串匹配。
      const params = token.slice(2, -1).split(';');

      for (let index = 0; index < params.length; index += 1) {
        if (params[index] === '39') {
          foreground = null;
        }

        if (params[index] === '38' && params[index + 1] === '2') {
          foreground = params.slice(index + 2, index + 5).join(';');
        }
      }

      continue;
    }

    // 槽位逐格上色：走到标题首格时，当前前景色就是标题色。
    if (column === target) return foreground;
    column += displayWidth(token);
  }

  return null;
}

test('窗口只跟随活动标签移动，溢出时保留溢出入口', () => {
  const items = Array.from({ length: 6 }, (_value, index) => item(`tab-${index + 1}`, `会话 ${index + 1}`, { active: index === 5 }));
  const render = strip(items, 80);
  const plain = stripAnsi(render.line);

  // 80 列放得下四个 18 列槽位；活动标签在末尾时窗口右移。
  assert.equal(render.visibleCount, 4);
  assert.equal(render.visibleStart, 2);
  assert.match(plain, /会话 4.*会话 5.*会话 6/u);
  assert.equal(plain.includes('会话 1'), false);
  assert.equal(plain.includes('会话 2'), false);
  assert.ok(plain.includes('⋯'));
});

test('窄终端降级：先压缩标题，新建与溢出入口始终保留', () => {
  const items = [item('tab-1', '重构状态面板', { active: true }), item('tab-2', '排查测试')];
  const render = strip(items, 24);
  const plain = stripAnsi(render.line);

  assert.equal(displayWidth(render.line) <= 23, true);
  // 只剩活动标签，但鼠标下的新建与关闭路径不能消失。
  assert.equal(plain.includes('+'), true);
  assert.equal(plain.includes('×'), true);
  assert.ok(plain.includes('⋯'));
  assert.deepEqual(regionsOf(render).map((region) => region.action), ['activate', 'close', 'new', 'list']);

  // 极窄终端连槽位都放不下：整行只剩溢出入口，帧仍然合法。
  const tiny = strip(items, 6);
  assert.equal(displayWidth(tiny.line) <= 5, true);
  assert.deepEqual(regionsOf(tiny).map((region) => region.action), ['list']);
});

test('三档底色：活动点亮并偏强调色，运行中保持局部底色，空闲凹陷一档', () => {
  const items = [
    item('tab-1', '重构状态面板', { active: true }),
    item('tab-2', '排查测试', { running: true }),
    item('tab-3', '空闲会话')
  ];
  const tiers = strip(items, 120);
  const tiersPlain = stripAnsi(tiers.line);

  // 活动档：在局部底色上点亮一档并向强调色混合，因此是 RGB 背景而不是主题索引。
  assert.match(tiers.line, /\x1b\[48;2;61;89;92m/);
  // 运行中档：保持主题局部底色（default 主题 256 色 236）。
  assert.match(tiers.line, /\x1b\[48;5;236m/);
  // 空闲档：凹陷一档（从 236 退到 234，跨两个索引步长才看得出边界）。
  assert.match(tiers.line, /\x1b\[48;5;234m/);
  // 标签栏只画自己占用的列：行尾留白交给终端默认底色。
  assert.ok(displayWidth(tiers.line) < 119);
  // 入口静息态不铺底色。
  assert.equal(tiers.line.endsWith('\x1b[39m'), true);

  const hovered = strip(items, 120, { hoveredRegionId: `${TAB_BAR_OWNER}:tab:activate:tab-1` });
  assert.notEqual(hovered.line, tiers.line);
  // 悬停只换背景，不改文本。
  assert.equal(stripAnsi(hovered.line), tiersPlain);
});

test('运行中亮带只改背景，且使用与底色同色系的中性灰', () => {
  const items = [item('tab-1', '重构状态面板', { active: true }), item('tab-2', '排查测试', { running: true })];
  const still = strip(items, 80);
  const swept = strip(items, 80, { shimmerStep: 6 });

  assert.equal(stripAnsi(swept.line), stripAnsi(still.line));
  assert.notEqual(swept.line, still.line);

  const tints = [...new Set(swept.line.match(/\x1b\[48;2;\d+;\d+;\d+m/gu) || [])];
  const isNeutral = (sequence) => {
    const [red, green, blue] = sequence.match(/\d+/gu).slice(2).map(Number);
    return Math.abs(red - green) <= 4 && Math.abs(green - blue) <= 4;
  };
  // 亮带是多段中性灰，而不是主题强调的青色。
  assert.ok(tints.filter(isNeutral).length >= 3, 'expected a multi-step neutral gradient');
  // 唯一的非中性底色只来自活动档自身；亮带不改变它的色相。
  assert.deepEqual(tints.filter((sequence) => !isNeutral(sequence)), ['\x1b[48;2;61;89;92m']);
});

test('溢出列表打开时入口保持强调色，关闭后回到普通色', () => {
  const items = [item('tab-1', '重构状态面板', { active: true })];
  const closed = strip(items, 80);
  const opened = strip(items, 80, { listOpen: true });

  // 没有隐藏标签时入口本应是 muted；列表打开期间要能看出「已展开」。
  assert.match(closed.line, /\x1b\[38;2;130;150;168m ⋯ \x1b\[39m/u);
  assert.match(opened.line, /\x1b\[38;2;0;200;220m ⋯ \x1b\[39m/u);
  assert.equal(stripAnsi(opened.line), stripAnsi(closed.line));
});

test('入口悬停只提亮前景，不铺底色', () => {
  const items = [item('tab-1', '重构状态面板', { active: true })];
  const still = strip(items, 80);
  const hovered = strip(items, 80, { hoveredRegionId: `${TAB_BAR_OWNER}:tab:new:` });

  // ` + ` 与状态栏的 model / effort 一样，悬停换成 white 前景。
  assert.match(hovered.line, /\x1b\[38;2;235;245;248m \+ \x1b\[39m/u);
  // 悬停不引入任何背景色变化：整行没有跨列的背景色块。
  const backgrounds = (line) => line.match(/\x1b\[48;[0-9;]+m/gu) || [];
  assert.deepEqual(backgrounds(hovered.line), backgrounds(still.line));
  assert.equal(stripAnsi(hovered.line), stripAnsi(still.line));
});

test('没有快照内容时保持空行语义', () => {
  const render = strip([], 80);
  assert.equal(render.line, '');
  assert.deepEqual(render.regions, []);
});
