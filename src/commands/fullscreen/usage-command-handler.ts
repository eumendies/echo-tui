/**
 * fullscreen 后端的 `/usage`：同屏双栏 + 焦点制的交互实现。
 *
 * 共用 handler 是「日期视图 / 当日模型视图」两个互斥状态，一次只能看一份列表；整屏页面能同时
 * 放下两栏，交互因此变成「两栏各自的窗口 + 活动栏」。这类差异只体现在操作逻辑上，数据读取与
 * 空状态文案仍与共用实现一致，因此这里只替换 handler，surface 协议与渲染层保持单份。
 */
import {INPUT_EVENTS} from '../../input/event-types';
import {clampIndex, createUsageUnavailableSurface} from '../usage-command-handler';

import type {CommandHandler, CommandHost, CommandSession, UsageCommandSurface} from '../../types/command';
import type {InputEvent, MouseWheelDirection} from '../../types/input';
import type {FooterMouseTarget, FooterWheelPane} from '../../types/render';
import type {UsageDailyAggregate, UsageModelAggregate} from '../../types/usage';

const PAGE_TITLE = 'Token 用量'; // 整屏页面标题；两栏各自的栏头由页面排版。

type FullscreenUsageCommandData = {
  dailyOffset: number; // 日期列表可见窗口的起始索引。
  dailyUsage: UsageDailyAggregate[]; // 全部记录按本地日期聚合后的稳定快照。
  dayModels: UsageModelAggregate[]; // 活动日期的 provider/模型聚合；随选中日期刷新。
  modelOffset: number; // 当日模型列表可见窗口的起始索引。
  selectedDayIndex: number; // 当前选择日期在 dailyUsage 中的绝对索引。
  view: UsageCommandSurface['view']; // 活动栏：页面据此决定焦点与窄屏可见栏。
};

type UsageNavigation = {
  maxOffset: number; // 该栏允许的最大窗口起始索引。
  pageSize: number; // 该栏一屏可见项数。
};

/**
 * command 层拥有的 surface 投影：数据 + 两栏窗口起点 + 活动栏。
 * 页面同屏两栏，因此模型窗口始终随 surface 一起提供；viewport 尺寸一律由视图端口推导。
 */
function createUsageSurface(data: FullscreenUsageCommandData): UsageCommandSurface {
  return {
    kind: 'usage',
    view: data.view,
    title: PAGE_TITLE,
    dailyUsage: data.dailyUsage,
    modelUsage: data.dayModels,
    selectedIndex: clampIndex(data.selectedDayIndex, data.dailyUsage.length),
    offset: data.dailyOffset,
    modelOffset: data.modelOffset
  };
}

/**
 * 打开面板时的初始状态：活动栏是日期列表，默认选中最新一天，窗口停在含选中项的最末一页。
 * 当日模型与日期一起预取，双栏同屏时换栏不再有数据等待。
 */
function createCommandData(dailyUsage: UsageDailyAggregate[], host: CommandHost): FullscreenUsageCommandData {
  const selectedDayIndex = clampIndex(dailyUsage.length - 1, dailyUsage.length);
  const data: FullscreenUsageCommandData = {
    view: 'daily',
    dailyUsage,
    selectedDayIndex,
    dailyOffset: 0,
    modelOffset: 0,
    dayModels: queryDayModels(dailyUsage[selectedDayIndex], host)
  };

  return {...data, dailyOffset: resolveNavigation(data, host).maxOffset};
}

/** 读取某一天的模型聚合；没有日期时返回空列表，账本读取失败由 store 内部降级。 */
function queryDayModels(day: UsageDailyAggregate | undefined, host: CommandHost): UsageModelAggregate[] {
  return day ? host.usage.listModelUsage({fromDay: day.localDay, toDay: day.localDay}) : [];
}

/** 读取数据所声明活动栏的窗口大小与上界；栏位由 `view` 决定，handler 不读终端尺寸。 */
function resolveNavigation(data: FullscreenUsageCommandData, host: CommandHost): UsageNavigation {
  const metrics = host.view.pageMetrics(createUsageSurface(data));
  return {maxOffset: metrics.maxOffset, pageSize: Math.max(1, metrics.pageSize)};
}

/**
 * 选中某一天：保持选中项落在可见窗口内，并刷新当日模型聚合。
 * 日期变化后模型窗口回到首行；只有选中项与窗口都没变时才返回同一对象。
 */
function selectDay(data: FullscreenUsageCommandData, index: number, host: CommandHost, navigation: UsageNavigation): FullscreenUsageCommandData {
  const selectedDayIndex = clampIndex(index, data.dailyUsage.length);
  const pageSize = Math.max(1, navigation.pageSize);
  let dailyOffset = Math.min(data.dailyOffset, navigation.maxOffset);

  if (selectedDayIndex < dailyOffset) {
    dailyOffset = selectedDayIndex;
  } else if (selectedDayIndex >= dailyOffset + pageSize) {
    dailyOffset = selectedDayIndex - pageSize + 1;
  }

  const clampedOffset = Math.max(0, Math.min(navigation.maxOffset, dailyOffset));

  if (selectedDayIndex === data.selectedDayIndex) {
    return clampedOffset === data.dailyOffset ? data : {...data, dailyOffset: clampedOffset};
  }

  return {
    ...data,
    selectedDayIndex,
    dailyOffset: clampedOffset,
    modelOffset: 0,
    dayModels: queryDayModels(data.dailyUsage[selectedDayIndex], host)
  };
}

/** 把模型窗口起点钳制到当前上界内；未变化时返回同一对象。 */
function scrollModels(data: FullscreenUsageCommandData, nextOffset: number, navigation: UsageNavigation): FullscreenUsageCommandData {
  const modelOffset = Math.max(0, Math.min(navigation.maxOffset, nextOffset));
  return modelOffset === data.modelOffset ? data : {...data, modelOffset};
}

function updateUsageSession(data: FullscreenUsageCommandData, host: CommandHost): void {
  host.session.update({
    data,
    surface: createUsageSurface(data)
  });
}

export class FullscreenUsageCommandHandler implements CommandHandler {
  name = 'usage';
  description = '查看每日 token 用量与当日模型明细';
  allowDuringAssistantTurn = true;

  /**
   * 只匹配 /usage 和尾随空白，与共用实现保持同一份提交语义。
   */
  match(text: string): boolean {
    return text.trimEnd() === '/usage';
  }

  /**
   * 启动 /usage：读取账本、预取最新一天的模型聚合，并以日期栏为活动栏打开页面。
   */
  start(_text: string, host: CommandHost): void {
    const dailyUsage = host.usage.listDailyUsage();

    if (dailyUsage.length === 0) {
      host.session.open({
        commandName: 'usage',
        handler: this,
        surface: createUsageUnavailableSurface(),
        data: null
      });
      return;
    }

    const data = createCommandData(dailyUsage, host);
    host.session.open({
      commandName: 'usage',
      handler: this,
      surface: createUsageSurface(data),
      data
    });
  }

  /**
   * 双栏只读页面：方向键与翻页只作用于活动栏，`Tab` 换栏，`Enter` 下钻当日模型，
   * `Esc`/`Backspace` 在模型栏回到日期栏、`Esc` 在日期栏关闭页面。
   */
  handleEvent(session: CommandSession<FullscreenUsageCommandData>, event: InputEvent, host: CommandHost): void {
    if (event.type === INPUT_EVENTS.EXIT) {
      return;
    }

    const data = session.data;

    if (!data) {
      if (event.type === INPUT_EVENTS.ESCAPE || event.type === INPUT_EVENTS.SUBMIT || event.type === INPUT_EVENTS.TEXT) {
        host.session.close();
      }
      return;
    }

    if (event.type === INPUT_EVENTS.TEXT && event.value === 'q') {
      host.session.close();
      return;
    }

    if (event.type === INPUT_EVENTS.TAB || event.type === INPUT_EVENTS.SHIFT_TAB) {
      this.showPane(data, data.view === 'daily' ? 'dayModels' : 'daily', host);
      return;
    }

    if (event.type === INPUT_EVENTS.ESCAPE) {
      if (data.view === 'dayModels') {
        this.showPane(data, 'daily', host);
        return;
      }

      host.session.close();
      return;
    }

    if (event.type === INPUT_EVENTS.BACKSPACE) {
      if (data.view === 'dayModels') {
        this.showPane(data, 'daily', host);
      }
      return;
    }

    if (event.type === INPUT_EVENTS.SUBMIT) {
      if (data.view === 'daily') {
        this.showPane(data, 'dayModels', host);
      }
      return;
    }

    if (data.view === 'dayModels') {
      this.scrollModelPane(data, event, host);
      return;
    }

    this.moveDaySelection(data, event, host);
  }

  /** 点击日期行把活动栏切回日期列表；直接激活时沿用「下钻当日模型」语义。 */
  handlePointer(session: CommandSession<FullscreenUsageCommandData>, target: FooterMouseTarget, activate: boolean, host: CommandHost): void {
    // hover 只做视觉（区域声明 highlight），这里只接收点击。
    if (!activate || target.kind !== 'command_usage_day' || session.surface.kind !== 'usage' || !session.data) {
      return;
    }

    const data = session.data;
    // 命中标识是日期本身；账本变化后该日可能已不存在，此时不动选择。
    const index = data.dailyUsage.findIndex((day) => day.localDay === target.id);
    if (index < 0) {
      return;
    }

    // 命中当前日期：在日期视图与当日模型视图之间切换（下钻或收起）。
    if (index === data.selectedDayIndex) {
      const view = data.view === 'dayModels' ? 'daily' : 'dayModels';
      if (view !== data.view) {
        updateUsageSession({...data, view}, host);
      }
      return;
    }

    // 未选中：选中该日期、刷新模型栏并回到日期视图。
    const navigation = resolveNavigation({...data, view: 'daily'}, host);
    const next = selectDay(data, index, host, navigation);
    const view = 'daily';

    if (next.view !== view) {
      updateUsageSession({...next, view}, host);
      return;
    }

    if (next !== data) {
      updateUsageSession(next, host);
    }
  }

  /**
   * 左栏滚轮逐天移动选中并刷新模型栏；模型栏滚轮只移动窗口且把活动栏交给它。
   * 两个栏位都不触发下钻，下钻仍要求点击已选中的日期或按 Enter。
   */
  handleWheel(session: CommandSession<FullscreenUsageCommandData>, pane: FooterWheelPane, direction: MouseWheelDirection, host: CommandHost): void {
    if (session.surface.kind !== 'usage' || !session.data) {
      return;
    }

    const data = session.data;
    const step = direction === 'up' ? -1 : 1;

    if (pane === 'list') {
      const lastIndex = Math.max(0, data.dailyUsage.length - 1);
      const target = Math.min(Math.max(0, data.selectedDayIndex + step), lastIndex);
      // 边界上不切视图、不写 session。
      if (target === data.selectedDayIndex) {
        return;
      }

      const navigation = resolveNavigation({...data, view: 'daily'}, host);
      const selected = selectDay(data, target, host, navigation);
      if (selected.view !== 'daily') {
        updateUsageSession({...selected, view: 'daily'}, host);
      } else {
        updateUsageSession(selected, host);
      }
      return;
    }

    const navigation = resolveNavigation({...data, view: 'dayModels'}, host);
    const scrolled = scrollModels(data, data.modelOffset + step, navigation);
    const next = scrolled.view === 'dayModels' ? scrolled : {...scrolled, view: 'dayModels' as const};

    if (next !== data) {
      updateUsageSession(next, host);
    }
  }

  /** 切换活动栏：只改 surface 的 `view`，两栏窗口与选中日期都保持不变。 */
  private showPane(data: FullscreenUsageCommandData, view: FullscreenUsageCommandData['view'], host: CommandHost): void {
    if (data.view === view) {
      return;
    }

    updateUsageSession({...data, view}, host);
  }

  /** 日期栏的移动、翻页与首尾跳转；选中项变化时刷新当日模型。 */
  private moveDaySelection(data: FullscreenUsageCommandData, event: InputEvent, host: CommandHost): void {
    const navigation = resolveNavigation(data, host);
    const lastIndex = Math.max(0, data.dailyUsage.length - 1);
    let target: number | null = null;

    if (event.type === INPUT_EVENTS.MOVE_UP || event.type === INPUT_EVENTS.MOVE_LEFT) {
      target = data.selectedDayIndex - 1;
    } else if (event.type === INPUT_EVENTS.MOVE_DOWN || event.type === INPUT_EVENTS.MOVE_RIGHT) {
      target = data.selectedDayIndex + 1;
    } else if (event.type === INPUT_EVENTS.PAGE_UP) {
      target = data.selectedDayIndex - navigation.pageSize;
    } else if (event.type === INPUT_EVENTS.PAGE_DOWN) {
      target = data.selectedDayIndex + navigation.pageSize;
    } else if (event.type === INPUT_EVENTS.MOVE_HOME) {
      target = 0;
    } else if (event.type === INPUT_EVENTS.MOVE_END) {
      target = lastIndex;
    }

    if (target === null) {
      return;
    }

    const next = selectDay(data, target, host, navigation);

    if (next !== data) {
      updateUsageSession(next, host);
    }
  }

  /** 模型栏的滚动：只移动窗口，不改变选中日期。 */
  private scrollModelPane(data: FullscreenUsageCommandData, event: InputEvent, host: CommandHost): void {
    const navigation = resolveNavigation(data, host);
    let target: number | null = null;

    if (event.type === INPUT_EVENTS.MOVE_UP || event.type === INPUT_EVENTS.MOVE_LEFT) {
      target = data.modelOffset - 1;
    } else if (event.type === INPUT_EVENTS.MOVE_DOWN || event.type === INPUT_EVENTS.MOVE_RIGHT) {
      target = data.modelOffset + 1;
    } else if (event.type === INPUT_EVENTS.PAGE_UP) {
      target = data.modelOffset - navigation.pageSize;
    } else if (event.type === INPUT_EVENTS.PAGE_DOWN) {
      target = data.modelOffset + navigation.pageSize;
    } else if (event.type === INPUT_EVENTS.MOVE_HOME) {
      target = 0;
    } else if (event.type === INPUT_EVENTS.MOVE_END) {
      target = navigation.maxOffset;
    }

    if (target === null) {
      return;
    }

    const next = scrollModels(data, target, navigation);

    if (next !== data) {
      updateUsageSession(next, host);
    }
  }
}
