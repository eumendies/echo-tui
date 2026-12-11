import { INPUT_EVENTS } from '../input/event-types';
import type { CommandHandler, CommandHost, CommandSession, InfoCommandSurface } from '../types/command';
import type { InputEvent } from '../types/input';

const HELP_SURFACE: InfoCommandSurface = {
  kind: 'info',
  title: '/help',
  lines: [
    '输入：Enter 发送 · Ctrl+J 换行 · Up/Down 历史/垂直移动',
    '编辑：Ctrl+A/E 行首/行尾 · Ctrl+U/K 快速删除 · Ctrl/Alt+←/→ 按词移动 · Ctrl/Alt+Delete 删后一词',
    '删词：Alt+Backspace 删前一词（Ctrl+W 现用于关闭标签）',
    '控制：Shift+Tab 工具授权 · Esc 中断 response 或关闭当前面板 · Ctrl+C/Ctrl+D 退出',
    '标签：Ctrl+T 新建 · Ctrl+P/N 前后切换 · Ctrl+W 关闭 · Alt+1..9 直跳（需 Option as Meta）',
    '提示：输入 / 显示命令/skill 候选 · Tab 补全 · Up/Down 选择',
    '参数：/cd 与 /mode 支持参数提示 · Tab 补全路径/枚举 · Enter 直接提交已完整的输入',
    '会话：/cd <path> 切换目录并把当前会话迁移过去',
    '工作流：/init 生成或评审当前指令文件 · /review 审查当前代码变更',
    '旁路：/btw [问题] 打开临时只读多轮会话 · Esc 丢弃并返回主会话',
    'Skills：/<skill-name> [arguments] 调用已启用 skill',
    '预设：/prompts 管理预设提示词 · /<name> [补充说明] 发送正文'
  ]
};

/**
 * 为 /help 创建独立的 info surface，避免共享可变数组引用。
 *
 */
export function createHelpSurface(): InfoCommandSurface {
  return {
    ...HELP_SURFACE,
    lines: [...HELP_SURFACE.lines]
  };
}

export class HelpCommandHandler implements CommandHandler {
  name = 'help';
  description = '查看帮助';
  allowDuringAssistantTurn = true;

  /**
   * 只匹配 /help 和尾随空白，保持当前最小行为不变。
   *
   */
  match(text: string): boolean {
    return text.trimEnd() === '/help';
  }

  /**
   * 启动 /help，通过 host 打开 info surface。
   *
   */
  start(_text: string, host: CommandHost): void {
    host.session.open({
      commandName: 'help',
      handler: this,
      surface: createHelpSurface(),
      data: null
    });
  }

  /**
   * /help 活跃时只消费 Esc，其余事件交给运行时忽略。
   *
   */
  handleEvent(_session: CommandSession, event: InputEvent, host: CommandHost): void {
    if (event.type !== INPUT_EVENTS.ESCAPE) {
      return;
    }

    host.session.close();
  }
}
