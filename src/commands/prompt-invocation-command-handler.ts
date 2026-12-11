import {INPUT_EVENTS} from '../input/event-types';

import type {CommandHandler, CommandHost, CommandSession, CommandStartResult} from '../types/command';
import type {InputEvent} from '../types/input';

type ParsedPromptInvocation = {
  argumentsText?: string; // 命令后追加到正文末尾的原始参数；无参数时缺省。
  name: string; // 预设名称，不含前导 `/`。
};

/**
 * 解析 `/<name> [arguments]`：命令名不能含斜杠，参数可包含空白与换行。
 */
function parsePromptInvocationText(text: string): ParsedPromptInvocation | null {
  const match = /^\/([^/\s]+)(?:\s+([\s\S]*))?$/u.exec(text);

  if (!match) {
    return null;
  }

  const name = match[1].trim();

  if (name === '') {
    return null;
  }

  const argumentsText = match[2]?.trim();
  return {name, argumentsText: argumentsText || undefined};
}

/**
 * 预设提示词的斜杠调用。
 *
 * `match` 必须精确到「当前确实存在这个预设」：它排在 skill 万能 fallback 之前，
 * 一旦这里认领了不存在的名字，skill 就再也没有机会命中。
 *
 * 因此名称集合由构造参数注入，而不是在 `start` 里查失败后回落到 `not_matched`。
 */
export class PromptInvocationCommandHandler implements CommandHandler {
  constructor(private readonly listPromptNames: () => readonly string[]) {}

  match(text: string): boolean {
    const parsed = parsePromptInvocationText(text);
    return parsed !== null && this.listPromptNames().includes(parsed.name);
  }

  start(text: string, host: CommandHost): CommandStartResult {
    const parsed = parsePromptInvocationText(text);

    if (!parsed) {
      return {kind: 'not_matched'};
    }

    const result = host.prompts.createSubmission(parsed.name, parsed.argumentsText);

    if (!result.ok) {
      if (result.reason === 'missing') {
        return {kind: 'not_matched'};
      }

      // 存储不可读时明确告诉用户原因，而不是把 `/<name>` 当成普通消息发给模型。
      host.session.open({
        commandName: 'prompt-invocation',
        handler: this,
        surface: {
          kind: 'info',
          title: `/${parsed.name}`,
          lines: [result.message]
        },
        data: null
      });
      return {kind: 'handled'};
    }

    return {
      kind: 'submit_user_message',
      text: result.text,
      displayText: text,
      metadata: result.metadata
    };
  }

  /**
   * 存储不可读时打开的是普通 info 面板，command runtime 不会替 handler 处理退出键，
   * 因此这里必须自己消费 Esc，否则用户会被一块只读提示卡住。
   */
  handleEvent(_session: CommandSession, event: InputEvent, host: CommandHost): void {
    if (event.type === INPUT_EVENTS.ESCAPE) {
      host.session.close();
    }
  }
}

export {
  parsePromptInvocationText
};
