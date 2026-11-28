import {INPUT_EVENTS} from '../input/event-types';
import {resolveSelectionIndex} from '../types/command/selection';

import type {
  CommandHandler,
  CommandHost,
  CommandSession,
  CopyableMessageRecord,
  CopyCommandSurface,
  InfoCommandSurface
} from '../types/command';
import type {InputEvent, MouseWheelDirection} from '../types/input';
import type {FooterMouseTarget, FooterWheelPane} from '../types/render';

type CopyCommandData = {
  messages: CopyableMessageRecord[];
  notice?: string;
  selectedIds: string[];
  selectedId: string; // 光标所在消息 id；多选状态由 selectedIds 独立表达。
};

// 列表分页步长：handler 不读终端尺寸，真实窗口高度由渲染层决定，与 /resume 同策略。
const COPY_LIST_PAGE_STEP = 10;

function createEmptyCopySurface(): InfoCommandSurface {
  return {
    kind: 'info',
    title: '/copy 复制消息',
    lines: ['当前会话没有可复制的 user 或 assistant 消息。']
  };
}

function createUnavailableCopySurface(): InfoCommandSurface {
  return {
    kind: 'info',
    title: '/copy 复制消息',
    lines: ['无法读取当前会话的完整历史，请稍后重试。']
  };
}

function createInitialCopyData(messages: CopyableMessageRecord[]): CopyCommandData {
  const assistantIndex = findLastIndex(messages, (message) => message.role === 'assistant');
  const selectedIndex = assistantIndex >= 0 ? assistantIndex : Math.max(0, messages.length - 1);
  const selected = messages[selectedIndex];

  return {
    messages,
    selectedIds: selected ? [selected.id] : [],
    selectedId: selected?.id ?? ''
  };
}

function createCopySurface(data: CopyCommandData): CopyCommandSurface {
  return {
    kind: 'copy',
    title: '/copy 复制消息',
    messages: data.messages.map((message) => ({
      ...message,
      selected: data.selectedIds.includes(message.id)
    })),
    notice: data.notice,
    selectedIds: [...data.selectedIds],
    selectedId: data.selectedId
  };
}

function updateCopySession(data: CopyCommandData, host: CommandHost): void {
  host.session.update({data, surface: createCopySurface(data)});
}

function moveSelection(session: CommandSession<CopyCommandData>, direction: number, host: CommandHost): void {
  const data = session.data;

  if (!data) {
    return;
  }

  const currentIndex = resolveSelectionIndex(data.messages, (message) => message.id, data.selectedId);
  const nextIndex = Math.min(Math.max(0, currentIndex + direction), data.messages.length - 1);
  const selectedId = data.messages[nextIndex]?.id ?? data.selectedId;

  if (selectedId === data.selectedId) {
    // 边界：只清掉上一次的提示，不重置预览偏移。
    if (data.notice !== undefined) {
      updateCopySession({...data, notice: undefined, selectedId}, host);
    }
    return;
  }

  // 预览展示的是当前消息：换一条就回到首行，与指针选择同一口径。
  host.view.resetContentScroll(session.surface);
  updateCopySession({...data, notice: undefined, selectedId}, host);
}

/**
 * 分页与首尾：内容焦点滚动原文，列表焦点移动当前消息。
 * 预览按一屏或首尾滚动；列表按固定步长移动，边界与未变化路径不写 session。
 */
function handlePaging(session: CommandSession<CopyCommandData>, event: InputEvent, host: CommandHost): void {
  const data = session.data;

  if (!data || data.messages.length === 0) {
    return;
  }

  if (host.view.focusedPane() === 'content') {
    const changed = event.type === INPUT_EVENTS.PAGE_UP || event.type === INPUT_EVENTS.PAGE_DOWN
      ? host.view.scrollContentByPage(session.surface, event.type === INPUT_EVENTS.PAGE_UP ? -1 : 1)
      : host.view.scrollContentToEdge(session.surface, event.type === INPUT_EVENTS.MOVE_HOME ? 'start' : 'end');

    if (changed) {
      host.ui.render();
    }
    return;
  }

  const currentIndex = resolveSelectionIndex(data.messages, (message) => message.id, data.selectedId);
  const lastIndex = data.messages.length - 1;
  const target = event.type === INPUT_EVENTS.MOVE_HOME
    ? 0
    : event.type === INPUT_EVENTS.MOVE_END
      ? lastIndex
      : currentIndex + (event.type === INPUT_EVENTS.PAGE_UP ? -COPY_LIST_PAGE_STEP : COPY_LIST_PAGE_STEP);

  moveSelection(session, Math.min(Math.max(0, target), lastIndex) - currentIndex, host);
}

function toggleCurrent(session: CommandSession<CopyCommandData>, host: CommandHost): void {
  const data = session.data;
  const current = data?.messages[resolveSelectionIndex(data.messages, (message) => message.id, data.selectedId)];

  if (!data || !current) {
    return;
  }

  const selectedIds = data.selectedIds.includes(current.id)
    ? data.selectedIds.filter((id) => id !== current.id)
    : [...data.selectedIds, current.id];

  updateCopySession({...data, notice: undefined, selectedIds}, host);
}

function selectCopyMessage(session: CommandSession<CopyCommandData>, id: string, activate: boolean, host: CommandHost): void {
  const data = session.data;
  const message = data?.messages.find((candidate) => candidate.id === id);

  if (!data || !message) {
    return;
  }

  const selectedIds = activate
    ? data.selectedIds.includes(message.id)
      ? data.selectedIds.filter((id) => id !== message.id)
      : [...data.selectedIds, message.id]
    : data.selectedIds;
  const nextData = {
    ...data,
    notice: undefined,
    selectedId: message.id,
    selectedIds
  };

  const focusChanged = host.view.focusPane('list');
  const scrollChanged = host.view.resetContentScroll(session.surface);
  const dataChanged = nextData.selectedId !== data.selectedId
    || nextData.notice !== data.notice
    || nextData.selectedIds !== data.selectedIds;

  if (dataChanged) {
    updateCopySession(nextData, host);
    return;
  }

  // 悬停当前项只改视图态：不写 session，但仍要把焦点条和偏移的变化画出来。
  if (focusChanged || scrollChanged) {
    host.ui.render();
  }
}

function formatCopyText(messages: CopyableMessageRecord[], selectedIds: string[]): string {
  const selected = messages.filter((message) => selectedIds.includes(message.id));

  if (selected.length === 1) {
    return selected[0].text;
  }

  return selected.map((message) => `${message.role === 'user' ? 'User' : 'Assistant'}:\n${message.text}`).join('\n\n');
}

async function confirmCopy(session: CommandSession<CopyCommandData>, host: CommandHost): Promise<void> {
  const data = session.data;

  if (!data) {
    return;
  }

  if (data.selectedIds.length === 0) {
    const nextData = {...data, notice: '请先选择至少一条消息。'};
    host.session.update({data: nextData, surface: createCopySurface(nextData)});
    return;
  }

  const selectedCount = data.messages.filter((message) => data.selectedIds.includes(message.id)).length;
  const result = await host.clipboard.writeText(formatCopyText(data.messages, data.selectedIds));

  if (host.session.getActive() !== session) {
    return;
  }

  if (!result.ok) {
    const nextData = {...data, notice: `复制失败：${result.error}`};
    host.session.update({data: nextData, surface: createCopySurface(nextData)});
    return;
  }

  host.session.close();
  // 复制结果是「刚才那一下」的反馈：不进 transcript，避免污染会话与 resume 后的历史。
  host.notice.notify({level: 'success', text: `已复制 ${selectedCount} 条消息`});
}

function findLastIndex<T>(items: T[], predicate: (item: T) => boolean): number {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    if (predicate(items[index])) {
      return index;
    }
  }

  return -1;
}

export class CopyCommandHandler implements CommandHandler<CopyCommandData> {
  name = 'copy';
  description = '复制会话消息';
  allowDuringAssistantTurn = true;

  /**
   * 只匹配 /copy 和尾随空白，避免带参数时误消费普通消息。
   */
  match(text: string): boolean {
    return text.trimEnd() === '/copy';
  }

  /**
   * 启动消息复制面板，使用当前 transcript 的 user/assistant 快照。
   */
  start(_text: string, host: CommandHost): void {
    const messages = host.transcript.listCopyableRecords();

    if (!messages) {
      host.session.open({
        commandName: 'copy',
        handler: this,
        surface: createUnavailableCopySurface(),
        data: null
      });
      return;
    }

    if (messages.length === 0) {
      host.session.open({
        commandName: 'copy',
        handler: this,
        surface: createEmptyCopySurface(),
        data: null
      });
      return;
    }

    const data = createInitialCopyData(messages);
    host.session.open({
      commandName: 'copy',
      handler: this,
      surface: createCopySurface(data),
      data
    });
  }

  /**
   * copy surface 支持上下移动、Space 多选、Enter 复制和 Esc 取消。
   */
  handleEvent(session: CommandSession<CopyCommandData>, event: InputEvent, host: CommandHost): void | Promise<void> {
    if (!session.data) {
      if (event.type === INPUT_EVENTS.ESCAPE) {
        host.session.close();
      }
      return;
    }

    if (event.type === INPUT_EVENTS.PAGE_UP || event.type === INPUT_EVENTS.PAGE_DOWN
      || event.type === INPUT_EVENTS.MOVE_HOME || event.type === INPUT_EVENTS.MOVE_END) {
      handlePaging(session, event, host);
      return;
    }

    if (event.type === INPUT_EVENTS.MOVE_UP || event.type === INPUT_EVENTS.MOVE_DOWN) {
      const direction = event.type === INPUT_EVENTS.MOVE_UP ? -1 : 1;

      if (host.view.focusedPane() === 'content') {
        if (host.view.scrollContent(session.surface, direction)) {
          host.ui.render();
        }
        return;
      }

      moveSelection(session, direction, host);
      return;
    }

    if (event.type === INPUT_EVENTS.MOVE_RIGHT || event.type === INPUT_EVENTS.TAB) {
      if (host.view.focusPane('content')) {
        host.ui.render();
      }
      return;
    }

    if (event.type === INPUT_EVENTS.MOVE_LEFT) {
      if (host.view.focusPane('list')) {
        host.ui.render();
      }
      return;
    }

    if (event.type === INPUT_EVENTS.TEXT && event.value === ' ') {
      toggleCurrent(session, host);
      return;
    }

    if (event.type === INPUT_EVENTS.SUBMIT) {
      return confirmCopy(session, host);
    }

    if (event.type === INPUT_EVENTS.ESCAPE) {
      host.session.close();
    }
  }

  handlePointer(session: CommandSession<CopyCommandData>, target: FooterMouseTarget, activate: boolean, host: CommandHost): void {
    if (target.kind === 'command_copy_message' && session.surface.kind === 'copy') {
      selectCopyMessage(session, target.id, activate, host);
    }
  }

  /** 仅滚动当前消息的右侧预览，不改变消息选择或剪贴板状态。 */
  handleWheel(session: CommandSession<CopyCommandData>, _pane: FooterWheelPane, direction: MouseWheelDirection, host: CommandHost): void {
    const data = session.data;
    if (session.surface.kind !== 'copy' || !data || data.messages.length === 0) {
      return;
    }
    const step = direction === 'up' ? -1 : 1;
    if (host.view.scrollContent(session.surface, step)) {
      host.view.focusPane('content');
      host.ui.render();
    }
  }
}

export {createCopySurface, formatCopyText};
