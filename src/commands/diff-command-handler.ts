import {INPUT_EVENTS} from '../input/event-types';
import {resolveSelectionId, resolveSelectionIndex} from '../types/command/selection';

import type {CommandHandler, CommandHost, CommandSession, DiffCommandSurface, InfoCommandSurface} from '../types/command';
import type {DiffFile, DiffSourceInfo, DiffSourceResult} from '../types/diff';
import type {InputEvent, MouseWheelDirection} from '../types/input';
import type {FooterMouseTarget, FooterWheelPane} from '../types/render';

type DiffCommandData = {
  files: DiffFile[];
  notices: string[];
  selectedId: string; // 光标所在文件的 path；重新读取 diff 后不复用位置。
  source: DiffSourceInfo;
};

/**
 * 创建 `/diff` 空状态信息面板。
 */
function createDiffInfoSurface(result: DiffSourceResult): InfoCommandSurface {
  return {
    kind: 'info',
    title: '/diff',
    lines: [
      ...result.notices,
      '当前没有可展示差异。'
    ],
    dismissal: 'enter-or-esc'
  };
}

/**
 * 将 diff command data 投影成 renderer 使用的 surface。
 */
function createDiffSurface(data: DiffCommandData): DiffCommandSurface {
  return {
    kind: 'diff',
    title: '/diff',
    source: data.source,
    files: data.files,
    notices: data.notices,
    selectedId: data.selectedId
  };
}

function createDiffData(result: Extract<DiffSourceResult, {status: 'ready'}>): DiffCommandData {
  return {
    source: result.source,
    files: result.files,
    notices: result.notices,
    selectedId: result.files[0]?.path ?? ''
  };
}

function normalizeDiffData(data: Partial<DiffCommandData> | null | undefined): DiffCommandData {
  const files = Array.isArray(data?.files) ? data.files : [];

  return {
    source: data?.source || {kind: 'history', label: 'controlled file edit history'},
    files,
    notices: Array.isArray(data?.notices) ? data.notices : [],
    selectedId: resolveSelectionId(files, (file) => file.path, data?.selectedId)
  };
}

function updateDiffSession(session: CommandSession<DiffCommandData>, host: CommandHost, patch: Partial<DiffCommandData>): void {
  const nextData = normalizeDiffData({
    ...(session.data || {}),
    ...patch
  });

  host.session.update({
    data: nextData,
    surface: createDiffSurface(nextData)
  });
}

function selectDiffFile(session: CommandSession<DiffCommandData>, id: string, host: CommandHost): void {
  const data = normalizeDiffData(session.data);

  if (!data.files.some((file) => file.path === id)) {
    return;
  }

  const focusChanged = host.view.focusPane('list');
  const scrollChanged = host.view.resetContentScroll(session.surface);

  if (data.selectedId !== id) {
    updateDiffSession(session, host, {selectedId: id});
    return;
  }

  // 悬停当前文件只改视图态，必须显式重绘。
  if (focusChanged || scrollChanged) {
    host.ui.render();
  }
}

class DiffCommandHandler implements CommandHandler<DiffCommandData> {
  name = 'diff';
  description = '查看当前文件差异';

  match(text: string): boolean {
    return text.trimEnd() === '/diff';
  }

  start(_text: string, host: CommandHost): void {
    const result = host.diff.getSource();

    if (result.status === 'empty') {
      host.session.open({
        commandName: 'diff',
        handler: this,
        surface: createDiffInfoSurface(result),
        data: null
      });
      return;
    }

    const data = createDiffData(result);
    host.session.open({
      commandName: 'diff',
      handler: this,
      surface: createDiffSurface(data),
      data
    });
  }

  handleEvent(session: CommandSession<DiffCommandData>, event: InputEvent, host: CommandHost): void {
    if (event.type === INPUT_EVENTS.ESCAPE || event.type === INPUT_EVENTS.SUBMIT) {
      host.session.close();
      return;
    }

    if (!session.data) {
      return;
    }

    const data = normalizeDiffData(session.data);

    if (event.type === INPUT_EVENTS.TEXT && event.value === 'v') {
      if (host.view.toggleDiffView(session.surface)) {
        // 切换后继续按方向键就是滚动详情；与 demo 一致把焦点交给详情。
        host.view.focusPane('content');
        host.ui.render();
      }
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

    if (event.type !== INPUT_EVENTS.MOVE_UP && event.type !== INPUT_EVENTS.MOVE_DOWN) {
      return;
    }

    const direction = event.type === INPUT_EVENTS.MOVE_UP ? -1 : 1;

    if (host.view.focusedPane() === 'list') {
      const currentIndex = resolveSelectionIndex(data.files, (file) => file.path, data.selectedId);
      const nextIndex = Math.min(Math.max(0, currentIndex + direction), Math.max(0, data.files.length - 1));
      host.view.resetContentScroll(session.surface);
      updateDiffSession(session, host, {selectedId: data.files[nextIndex]?.path ?? data.selectedId});
      return;
    }

    if (host.view.scrollContent(session.surface, direction)) {
      host.ui.render();
    }
  }

  handlePointer(session: CommandSession<DiffCommandData>, target: FooterMouseTarget, _activate: boolean, host: CommandHost): void {
    if (target.kind === 'command_diff_file' && session.surface.kind === 'diff') {
      selectDiffFile(session, target.id, host);
    }
  }

  /** 仅右栏滚动当前文件详情；缩屏后的过期偏移和可见边界不抢焦点。 */
  handleWheel(session: CommandSession<DiffCommandData>, _pane: FooterWheelPane, direction: MouseWheelDirection, host: CommandHost): void {
    if (session.surface.kind !== 'diff' || !session.data || session.data.files.length === 0) {
      return;
    }
    const step = direction === 'up' ? -1 : 1;
    if (host.view.scrollContent(session.surface, step)) {
      host.view.focusPane('content');
      host.ui.render();
    }
  }
}

export {
  DiffCommandHandler,
  createDiffInfoSurface,
  createDiffSurface
};

export type {
  DiffCommandData
};
