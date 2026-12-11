/**
 * fullscreen 后端下**操作逻辑有变动**的 slash command 集合。
 *
 * 只有「整屏呈现让交互方式也跟着变」的命令才需要在这里替换实现；其余命令继续使用共用 handler。
 * 选择发生在组合根（`ui.renderMode` 决定装配哪一套），handler 自身不读取渲染后端，也不判断终端
 * 能力，因此单个 handler 仍然只表达业务语义。
 */
import {FullscreenConfigCommandHandler} from './config-command-handler';
import {FullscreenEffortCommandHandler} from './effort-command-handler';
import {FullscreenUsageCommandHandler} from './usage-command-handler';

import type {MatchableCommandHandler} from '../../types/command';

/**
 * 把默认 handler 列表中的命令替换为 fullscreen 实现；命中条件是命令名，未列出的命令原样保留。
 * 新增 fullscreen 变体时只改这一处，不需要让共用 handler 感知后端。
 */
export function createFullscreenCommandHandlers(handlers: MatchableCommandHandler[]): MatchableCommandHandler[] {
  return handlers.map((handler) => {
    if (handler.name === 'usage') return new FullscreenUsageCommandHandler();
    if (handler.name === 'config') return new FullscreenConfigCommandHandler();
    if (handler.name === 'effort') return new FullscreenEffortCommandHandler();
    return handler;
  });
}
