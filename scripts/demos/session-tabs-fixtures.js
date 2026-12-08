'use strict';

const user = (text) => [`› ${text}`, 'accent'];
const reply = (text) => [`◆ ${text}`, 'text'];
const note = (text) => [text, 'muted'];

const fixtureReply = [
  reply('我把问题收敛到了窗口尺寸改变后的第一次刷新。'),
  ['  ✓ 复现：从宽屏缩到窄屏后，仍按旧宽度计算可见行。', 'success'],
  note('    修正思路：先更新宽度，再按原来的消息锚点重新排版。'),
  ['  ✓ 复查：回到底部和停在历史消息的两种情况都覆盖到了。', 'success'],
  reply('结论：切回这个标签，应该看到完整的回复。'),
];

function initialSessions(scenario) {
  const sessions = [
    {
      title: '重构状态面板', project: 'echo-tui', context: '41%',
      draft: '接着看宽屏的布局', caret: 4,
      entries: [
        user('把状态信息挪到一个只替换输入区的底部面板。'),
        ['  ✓ 已整理概览、运行时与任务列表的布局。', 'success'],
        note(''),
        user('切换会话的时候，草稿和光标也要留在原处。'),
        reply('可以先切到「排查测试」，再回来继续编辑这一行。'),
      ],
    },
    {
      title: '排查测试', project: 'echo-tui', context: '26%', pending: [...fixtureReply],
      entries: [user('帮我看下为什么宽窄屏来回切换后，滚动位置会变。'), note('  正在用样例数据复查…'), note('')],
    },
    {
      title: '文档整理', project: 'docs', context: '18%', anchor: {entry: 0, offset: 0},
      entries: [
        user('整理一下这周的界面改动，先看历史讨论。'),
        ...['底部面板', '选项说明', '原始 Markdown', '窄屏布局', '用量构成', '状态提示', '快捷键', '终端恢复', '滚动锚点', '会话标签'].flatMap((name, i) => [
          note(''), reply(`${i + 1}. ${name}`), note('    保留当前任务需要看的信息，不打断正在编辑的内容。'),
        ]),
        note(''), reply('文档目录已列好。按 End 可以直接回到底部。'),
      ],
    },
  ];
  if (scenario === 'overflow') {
    for (const title of ['迁移布局说明与宽窄屏回归', '整理发布清单', '检查终端兼容性', '设计会话恢复', '更新使用示例', '梳理状态栏文案']) {
      sessions.push({title, project: 'echo-tui', entries: [user(`先在这个标签处理「${title}」。`), reply('这是一段独立的样例对话。')]});
    }
  }
  return sessions;
}

module.exports = {initialSessions, fixtureReply, user};
