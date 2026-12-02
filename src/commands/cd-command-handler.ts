import {INPUT_EVENTS} from '../input/event-types';

import type {CommandHandler, CommandHost, CommandSession, CommandWorkspaceSwitchResult, InfoCommandSurface} from '../types/command';
import type {InputEvent} from '../types/input';

// `/cd` 之后必须是空白或字符串结束，避免把 `/cdx` 这类输入吞成目录参数。
const CD_COMMAND_PATTERN = /^\/cd(?:\s|$)/;

/** 取出 `/cd` 之后的路径参数；只有空白时视为无参数。 */
function parseCdArgument(text: string): string | null {
  const argument = text.trim().slice('/cd'.length).trim();

  return argument === '' ? null : argument;
}

/** 把切换结果投影为一次性反馈 surface；成功与失败共用同一关闭语义。 */
function createCdResultSurface(result: CommandWorkspaceSwitchResult, previousCwd: string): InfoCommandSurface {
  if (!result.ok) {
    return {
      kind: 'info',
      title: '/cd 失败',
      lines: [result.error, `当前目录：${previousCwd}`],
      dismissal: 'enter-or-esc'
    };
  }

  if (!result.changed) {
    return {
      kind: 'info',
      title: '/cd',
      lines: [`已在当前目录：${result.cwd}`],
      dismissal: 'enter-or-esc'
    };
  }

  return {
    kind: 'info',
    title: '/cd 已切换',
    lines: [
      `目录已切换至: ${result.cwd}`
    ],
    dismissal: 'enter-or-esc'
  };
}

/** 无参数时展示用法与当前目录；不改变任何会话状态。 */
function createCdUsageSurface(currentCwd: string): InfoCommandSurface {
  return {
    kind: 'info',
    title: '/cd',
    lines: [
      '用法: /cd <path>',
      `当前目录：${currentCwd}`
    ],
    dismissal: 'enter-or-esc'
  };
}

export class CdCommandHandler implements CommandHandler {
  name = 'cd';
  description = '切换目录并迁移当前会话';

  match(text: string): boolean {
    return CD_COMMAND_PATTERN.test(text.trim());
  }

  /**
   * 直接执行切换：迁移成功时先追加迁移 notice，再打开结果 surface。
   *
   * notice 先于 surface 打开，是为了让整屏重建与 notice 追加共用同一条 transcript 渲染路径；
   * 迁移失败、目标等于当前目录与空会话都不写 notice。
   */
  start(text: string, host: CommandHost): void {
    const target = parseCdArgument(text);
    const previousCwd = host.workspace.getCurrent();

    if (!target) {
      host.session.open({
        commandName: 'cd',
        handler: this,
        surface: createCdUsageSurface(previousCwd),
        data: null
      });
      return;
    }

    // journal 迁移成功后 session id 不变；后台任务按 sessionId 索引而不按 cwd，迁移前后取到的是同一批任务。
    const leavingSessionId = host.transcript.getCurrentSessionId();
    const result = host.workspace.switchTo(target);

    if (result.ok && result.changed) {
      void host.transcript.stopSessionTasks(leavingSessionId).catch(() => {});
    }

    if (result.ok && result.migrated) {
      host.transcript.append({
        role: 'local_notice',
        text: `会话已迁移到 ${result.cwd}（来源 ${previousCwd}）`
      });
    }

    host.session.open({
      commandName: 'cd',
      handler: this,
      surface: createCdResultSurface(result, previousCwd),
      data: null
    });
  }

  /** Enter 或 Esc 关闭反馈；其他输入不改变会话。 */
  handleEvent(_session: CommandSession, event: InputEvent, host: CommandHost): void {
    if (event.type === INPUT_EVENTS.SUBMIT || event.type === INPUT_EVENTS.ESCAPE) {
      host.session.close();
    }
  }
}

export {createCdResultSurface, createCdUsageSurface, parseCdArgument};
