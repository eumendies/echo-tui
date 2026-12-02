import path from 'node:path';

import {INPUT_EVENTS} from '../input/event-types';

import type {CommandArgumentSuggestion, CommandArgumentSuggestionInput, CommandArgumentSuggestionResult, CommandArgumentSuggestionWorkspace, CommandHandler, CommandHost, CommandSession, CommandWorkspaceSwitchResult, InfoCommandSurface} from '../types/command';
import type {InputEvent} from '../types/input';

// `/cd` 之后必须是空白或字符串结束，避免把 `/cdx` 这类输入吞成目录参数。
const CD_COMMAND_PATTERN = /^\/cd(?:\s|$)/;

/** 取出 `/cd` 之后的路径参数；只有空白时视为无参数。 */
function parseCdArgument(text: string): string | null {
  const argument = text.trim().slice('/cd'.length).trim();

  return argument === '' ? null : argument;
}

/** 参数建议把用户输入拆成的三段事实，同时服务候选生成与完整性判定。 */
type ParsedDirectoryArgument = {
  absoluteBase: string; // 待枚举的绝对目录，已展开 `~` 与相对路径。
  namePrefix: string; // 用户已输入的目录名前缀，可能是空串。
  writtenBase: string; // 回写时保留的用户写法前缀，例如 `~/`、`../` 或空串。
  absoluteTarget: string; // 用户当前完整输入的绝对路径。
};

/**
 * 把参数拆成基目录与名称前缀：取最后一个 `/` 作为分界，分隔符本身留在基目录里，
 * 使回写时能原样保留 `~/`、`../` 这类用户写法。
 *
 * 基目录由 `workspace.resolvePath` 解析，与 `/cd` 执行时共用同一套 `~` 语义；
 * 执行层不支持的写法（例如 `~user/`）返回 null，让建议层直接放弃。
 */
function parseDirectoryArgument(
  argumentText: string,
  workspace: CommandArgumentSuggestionWorkspace
): ParsedDirectoryArgument | null {
  // 单独的 `~` 视为正在输入 home：按空前缀列出 home 的直接子目录，补全后自然补上斜杠。
  const text = argumentText === '~' ? '~/' : argumentText;
  const separatorIndex = text.lastIndexOf('/');
  const writtenBase = separatorIndex < 0 ? '' : text.slice(0, separatorIndex + 1);
  const namePrefix = separatorIndex < 0 ? text : text.slice(separatorIndex + 1);
  const resolvedBase = workspace.resolvePath(writtenBase);

  if (!resolvedBase.ok) {
    return null;
  }

  return {
    absoluteBase: resolvedBase.path,
    namePrefix,
    writtenBase,
    absoluteTarget: path.resolve(resolvedBase.path, namePrefix)
  };
}

/**
 * `/cd` 的参数候选。
 *
 * 前缀为空时额外给出父目录条目，使 `..` 可通过选中完成；前缀非空时不出现，
 * 因为它不会匹配任何目录名，出现只会干扰过滤结果。
 */
function suggestCdArguments(input: CommandArgumentSuggestionInput): CommandArgumentSuggestionResult {
  const parsed = parseDirectoryArgument(input.argumentText, input.workspace);

  // 执行层不支持的路径写法不提供候选，避免建议与 `/cd` 的实际结果互相矛盾。
  if (!parsed) {
    return {options: [], argumentComplete: false};
  }

  const names = input.workspace.listDirectories(parsed.absoluteBase);
  const matched = parsed.namePrefix === ''
    ? names
    : names.filter((name) => name.startsWith(parsed.namePrefix));
  // 候选集合本身就是目录，`label` 的斜杠后缀已经表达这一点，不再重复标注。
  const suggestions: CommandArgumentSuggestion[] = matched.map((name) => ({
    label: `${name}/`,
    completion: `/cd ${parsed.writtenBase}${name}/`
  }));

  // 没有上级时给出 `../` 只会补全成 `/cd /../` 这种绕回自身的写法。
  if (parsed.namePrefix === '' && path.dirname(parsed.absoluteBase) !== parsed.absoluteBase) {
    suggestions.unshift({
      label: '../',
      completion: `/cd ${parsed.writtenBase}../`
    });
  }

  return {
    options: suggestions,
    argumentComplete: input.workspace.isDirectory(parsed.absoluteTarget)
  };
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
  suggestArguments = suggestCdArguments;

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
