import {INPUT_EVENTS} from '../input/event-types';
import type {
  CommandHandler,
  CommandHost,
  CommandSession,
  CommandStatusSnapshot,
  StatusCommandPage,
  StatusCommandDeepseekBalanceState,
  StatusCommandOpencodeUsageState,
  StatusCommandSurface,
  StatusCommandUsageState
} from '../types/command';
import type {InputEvent, MouseWheelDirection} from '../types/input';
import type {FooterMouseTarget, FooterWheelPane} from '../types/render';

type StatusCommandData = {
  requestId: number; // 本次异步账户查询的隔离标识，过期结果不得覆盖当前 surface。
  snapshot: CommandStatusSnapshot; // 打开或手动刷新时取得的本地运行与会话状态快照。
  usage: StatusCommandUsageState; // Codex 用量的异步查询状态。
  deepseekBalance: StatusCommandDeepseekBalanceState; // DeepSeek 余额的异步查询状态。
  opencodeUsage: StatusCommandOpencodeUsageState; // OpenCode Go 用量的异步查询状态。
  page: StatusCommandPage; // 当前打开的只读页面。
};

const STATUS_PAGES: StatusCommandPage[] = ['overview', 'compaction', 'todos'];

/**
 * 把 status command session 的数据投影为 footer surface；账户异步状态和本地阅读位置保持在同一快照内。
 */
function createStatusSurface(data: StatusCommandData): StatusCommandSurface {
  return {
    kind: 'status',
    title: 'Status',
    snapshot: data.snapshot,
    usage: data.usage,
    deepseekBalance: data.deepseekBalance,
    opencodeUsage: data.opencodeUsage,
    page: data.page
  };
}

export class StatusCommandHandler implements CommandHandler<StatusCommandData> {
  name = 'status';
  description = '查看运行状态、账户用量与会话计划';
  allowDuringAssistantTurn = true;
  private nextRequestId = 0;

  /**
   * 只匹配 `/status` 和尾随空白，带参数输入继续走普通 slash fallback。
   */
  match(text: string): boolean {
    return text.trimEnd() === '/status';
  }

  /**
   * 立即打开本地状态面板；Codex 用量与 DeepSeek 余额随后异步填充。
   */
  start(_text: string, host: CommandHost): void {
    const snapshot = host.status.createSnapshot();
    const requestId = ++this.nextRequestId;
    const data: StatusCommandData = {
      requestId,
      snapshot,
      usage: {status: 'loading'},
      deepseekBalance: {status: 'loading'},
      opencodeUsage: {status: 'loading'},
      page: 'overview',
    };

    host.session.open({
      commandName: 'status',
      handler: this,
      surface: createStatusSurface(data),
      data
    });

    void this.loadCodexUsage(data, host);
    void this.loadDeepseekBalance(data, host);
    void this.loadOpencodeUsage(data, host);
  }

  /**
   * 在只读 status surface 内处理页签、详情滚动和本地刷新；不会写入 transcript 或会话元数据。
   */
  handleEvent(session: CommandSession<StatusCommandData>, event: InputEvent, host: CommandHost): void {
    if (event.type === INPUT_EVENTS.EXIT) {
      return;
    }

    if (event.type === INPUT_EVENTS.ESCAPE || event.type === INPUT_EVENTS.SUBMIT || (event.type === INPUT_EVENTS.TEXT && event.value === 'q')) {
      host.session.close();
      return;
    }

    const data = session.data;
    if (!data) {
      return;
    }

    if (event.type === INPUT_EVENTS.TAB || event.type === INPUT_EVENTS.SHIFT_TAB) {
      data.page = movePage(data.page, event.type === INPUT_EVENTS.TAB ? 1 : -1);
      updateStatusSession(data, host);
      return;
    }

    if (event.type === INPUT_EVENTS.TEXT && event.value === 'r') {
      data.snapshot = host.status.createSnapshot();
      updateStatusSession(data, host);
      return;
    }

    if (event.type === INPUT_EVENTS.MOVE_HOME) {
      host.view.scrollContentToEdge(session.surface, 'start');
      host.ui.render();
      return;
    }

    if (event.type === INPUT_EVENTS.MOVE_END) {
      host.view.scrollContentToEdge(session.surface, 'end');
      host.ui.render();
      return;
    }

    if (event.type === INPUT_EVENTS.MOVE_UP || event.type === INPUT_EVENTS.MOVE_DOWN) {
      if (host.view.scrollContent(session.surface, event.type === INPUT_EVENTS.MOVE_UP ? -1 : 1)) {
        host.ui.render();
      }
      return;
    }

    if (event.type === INPUT_EVENTS.PAGE_UP || event.type === INPUT_EVENTS.PAGE_DOWN) {
      if (host.view.scrollContentByPage(session.surface, event.type === INPUT_EVENTS.PAGE_UP ? -1 : 1)) {
        host.ui.render();
      }
      return;
    }
  }

  /** 点击页签切换页面；点击只影响只读 page，不修改 snapshot 或 transcript。 */
  handlePointer(session: CommandSession<StatusCommandData>, target: FooterMouseTarget, activate: boolean, host: CommandHost): void {
    if (!activate || target.kind !== 'command_status_page' || !session.data || session.surface.kind !== 'status') {
      return;
    }

    if (target.page === session.surface.page) {
      return;
    }

    session.data.page = target.page;
    updateStatusSession(session.data, host);
  }

  /** 滚轮只滚动当前 status 页正文；transcript 的视口滚轮由 fullscreen 路由处理。 */
  handleWheel(session: CommandSession<StatusCommandData>, pane: FooterWheelPane, direction: MouseWheelDirection, host: CommandHost): void {
    if (pane !== 'secondary' || !session.data) {
      return;
    }

    if (host.view.scrollContent(session.surface, direction === 'up' ? -3 : 3)) {
      host.ui.render();
    }
  }

  private async loadCodexUsage(data: StatusCommandData, host: CommandHost): Promise<void> {
    try {
      data.usage = await host.status.queryCodexUsage();
    } catch (error: unknown) {
      data.usage = {
        status: 'unavailable',
        error: error instanceof Error && error.message.trim() !== '' ? error.message : 'Codex 用量不可用'
      };
    }

    this.updateSurface(data, host);
  }

  private async loadDeepseekBalance(data: StatusCommandData, host: CommandHost): Promise<void> {
    try {
      data.deepseekBalance = await host.status.queryDeepseekBalance();
    } catch (error: unknown) {
      data.deepseekBalance = {
        status: 'unavailable',
        error: error instanceof Error && error.message.trim() !== '' ? error.message : 'DeepSeek 余额不可用'
      };
    }

    this.updateSurface(data, host);
  }

  private async loadOpencodeUsage(data: StatusCommandData, host: CommandHost): Promise<void> {
    try {
      data.opencodeUsage = await host.status.queryOpencodeUsage();
    } catch (error: unknown) {
      data.opencodeUsage = {
        status: 'unavailable',
        error: error instanceof Error && error.message.trim() !== '' ? error.message : 'OpenCode Go 用量不可用'
      };
    }

    this.updateSurface(data, host);
  }

  /**
   * 把最新用量/余额写入仍处于激活状态的 surface；会话关闭或 requestId 过期时丢弃结果。
   */
  private updateSurface(data: StatusCommandData, host: CommandHost): void {
    const active = host.session.getActive() as CommandSession<StatusCommandData> | null;

    if (active?.handler !== this || active.commandName !== 'status' || active.data?.requestId !== data.requestId) {
      return;
    }

    host.session.update({
      data,
      surface: createStatusSurface(data)
    });
    host.ui.render();
  }
}

/**
 * 按固定顺序循环切换 status 页面，概览和两个详情页面不共享滚动位置。
 */
function movePage(page: StatusCommandPage, delta: number): StatusCommandPage {
  const current = STATUS_PAGES.indexOf(page);
  return STATUS_PAGES[(current + delta + STATUS_PAGES.length) % STATUS_PAGES.length];
}

/**
 * 将同步交互后的 data 重新投影为 surface；command runtime 负责在事件返回后统一重绘。
 */
function updateStatusSession(data: StatusCommandData, host: CommandHost): void {
  host.session.update({data, surface: createStatusSurface(data)});
}

export {
  createStatusSurface
};

export type {
  StatusCommandData
};
