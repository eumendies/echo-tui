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

  host.view.focusPane('list');
  host.view.resetContentScroll(session.surface);
  updateDiffSession(session, host, {selectedId: id});
}

/**
 * 列表逐项移动：键盘上下键与列表滚轮共用，选中即把详情回到顶部。
 * 返回是否真的换了当前文件；边界上不重置详情偏移、不写 session。
 */
function moveListSelection(session: CommandSession<DiffCommandData>, direction: number, host: CommandHost): boolean {
  const data = normalizeDiffData(session.data);
  const currentIndex = resolveSelectionIndex(data.files, (file) => file.path, data.selectedId);
  const nextIndex = Math.min(Math.max(0, currentIndex + direction), Math.max(0, data.files.length - 1));

  if (nextIndex === currentIndex) {
    return false;
  }

  host.view.resetContentScroll(session.surface);
  updateDiffSession(session, host, {selectedId: data.files[nextIndex]?.path ?? data.selectedId});
  return true;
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
      moveListSelection(session, direction, host);
      return;
    }

    if (host.view.scrollContent(session.surface, direction)) {
      host.ui.render();
    }
  }

  /**
   * 两级点击：未选中的文件行只切当前文件；已选中的文件行把焦点交给详情栏。
   * 页面没有可"提交"的文件动作（Enter 是关闭），因此第二级落在焦点转移上。
   */
  handlePointer(session: CommandSession<DiffCommandData>, target: FooterMouseTarget, activate: boolean, host: CommandHost): void {
    // hover 只做视觉（区域声明 highlight），这里只接收点击。
    if (!activate || target.kind !== 'command_diff_file' || session.surface.kind !== 'diff') {
      return;
    }

    const data = normalizeDiffData(session.data);

    if (!data.files.some((file) => file.path === target.id)) {
      return;
    }

    // 命中当前文件：只转移焦点，不重选文件、也不把详情滚回顶部。
    if (data.selectedId === target.id) {
      if (host.view.focusPane('content')) {
        host.ui.render();
      }
      return;
    }

    selectDiffFile(session, target.id, host);
  }

  /** 左侧列表列逐项移动当前文件；右栏只滚动详情且不抢选中项。 */
  handleWheel(session: CommandSession<DiffCommandData>, pane: FooterWheelPane, direction: MouseWheelDirection, host: CommandHost): void {
    if (session.surface.kind !== 'diff' || !session.data || session.data.files.length === 0) {
      return;
    }
    const step = direction === 'up' ? -1 : 1;

    if (pane === 'list') {
      // 边界上不切焦点、不重置详情偏移。
      if (moveListSelection(session, step, host)) {
        host.view.focusPane('list');
      }
      return;
    }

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
