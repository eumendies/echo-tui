/**
 * fullscreen 后端的 `/config`：整屏页面的页面级焦点与常规页内联编辑。
 *
 * 领域状态转移仍由共享的 `ConfigCommandHandler` 完成：本类只拦截常规页的分组导航、
 * 数值行内联编辑与 Esc 层级，其余事件（模型/工具/外观/子页面/保存/放弃确认）原样委托。
 */
import { HISTORY_RENDER_LINE_LIMIT_OPTIONS } from '../../config/app-settings-config';
import { INPUT_EVENTS } from '../../input/event-types';
import { ConfigCommandHandler } from '../config/handler';
import { createConfigSurface, getGeneralConfigGroups, getGeneralConfigRowIds, saveGeneralConfigDraft } from '../config/state';

import type { ConfigCommandData, GeneralConfigGroup } from '../config/state';
import type { InputEvent } from '../../types/input';
import type { CommandHandler, CommandHost, CommandSession, ConfigTabId, GeneralConfigState } from '../../types/command';

const INLINE_NUMERIC_ROWS = new Set(['compactionThreshold', 'skillCatalogRatio', 'slashSuggestionLimit']);

/** 页面级焦点对应的默认位置：常规/模型从列表开始，工具/外观直接进入内容区。 */
function defaultFocus(tab: ConfigTabId): 'list' | 'content' {
  return tab === 'general' || tab === 'models' ? 'list' : 'content';
}

function cloneGeneral(state: GeneralConfigState): GeneralConfigState {
  return structuredClone(state);
}

/**
 * 常规页数值行的内联编辑：只维护文本与提交校验，保存仍由共享 handler 负责。
 * 百分比输入按整数百分比解释，落盘时换算回 0–1 的比率。
 */
function commitInlineEdit(state: GeneralConfigState): {error?: string; state: GeneralConfigState} {
  const edit = state.inlineEdit;

  if (!edit) {
    return {state};
  }

  const text = edit.text.trim();
  const number = Number(text);
  const next = cloneGeneral(state);
  let error: string | undefined;

  if (!/^\d+$/u.test(text) || !Number.isSafeInteger(number)) {
    error = '请输入整数';
  } else if (edit.rowId === 'compactionThreshold' && (number < 50 || number > 95)) {
    error = '自动压缩阈值应在 50–95 之间';
  } else if (edit.rowId === 'skillCatalogRatio' && (number < 1 || number > 10)) {
    error = '技能列表占比应在 1–10 之间';
  } else if (edit.rowId === 'slashSuggestionLimit' && (number < 1 || number > 20)) {
    error = 'Slash 建议上限应在 1–20 之间';
  }

  if (error) {
    return {error, state: {...next, error}};
  }

  if (edit.rowId === 'compactionThreshold') {
    next.draft.compactionThresholdRatio = number / 100;
  } else if (edit.rowId === 'skillCatalogRatio') {
    next.draft.skillCatalogContextRatio = number / 100;
  } else {
    next.draft.slashSuggestionMaxVisible = number;
  }

  next.inlineEdit = undefined;
  next.error = undefined;
  return {state: next};
}

/** 数值行的初始编辑文本：比率显示为整数百分比。 */
function inlineEditText(state: GeneralConfigState, rowId: string): string {
  if (rowId === 'compactionThreshold') {
    return String(Math.round(state.draft.compactionThresholdRatio * 100));
  }

  if (rowId === 'skillCatalogRatio') {
    return String(Math.round(state.draft.skillCatalogContextRatio * 100));
  }

  return String(state.draft.slashSuggestionMaxVisible);
}

export class FullscreenConfigCommandHandler implements CommandHandler<ConfigCommandData> {
  name = 'config';
  description = '配置常规设置、指令文件、模型、主 Agent 工具、沙箱和主题';
  private readonly base = new ConfigCommandHandler();

  match(text: string): boolean {
    return this.base.match(text);
  }

  /**
   * 复用共享 handler 的初始化与端口读取，但把 session 的所有权交回本 handler；
   * 页面初始焦点在常规分组列表。
   */
  start(text: string, host: CommandHost): void {
    let opened: CommandSession<ConfigCommandData> | null = null;
    const captureHost: CommandHost = {
      ...host,
      session: {
        ...host.session,
        open(session) {
          opened = session as CommandSession<ConfigCommandData>;
        }
      }
    };
    this.base.start(text, captureHost);

    if (!opened) {
      return;
    }

    const session = opened as CommandSession<ConfigCommandData>;

    if (!session.data) {
      return;
    }

    const data = this.withInitialGroupRow(session.data);
    host.session.open({...session, handler: this, data, surface: createConfigSurface(data)});
    host.view.focusPane(defaultFocus(data.activeTab));
  }

  async handleEvent(session: CommandSession<ConfigCommandData>, event: InputEvent, host: CommandHost): Promise<void> {
    if (this.handlePageEvent(session, event, host)) {
      return;
    }

    const wasTab = event.type === INPUT_EVENTS.TAB;
    await this.base.handleEvent(session, event, host);

    const active = host.session.getActive() as CommandSession<ConfigCommandData> | null;

    if (!active?.data) {
      return;
    }

    if (wasTab) {
      host.view.focusPane(defaultFocus(active.data.activeTab));
      host.ui.render();
    }
  }

  /** 常规页的分组导航、内联编辑与 Esc 层级；返回 true 表示事件已被页面消费。 */
  private handlePageEvent(session: CommandSession<ConfigCommandData>, event: InputEvent, host: CommandHost): boolean {
    const data = session.data;

    if (!data || data.activeTab !== 'general' || data.discardConfirm || data.systemPrompt || data.statusLine || data.sandboxOpen) {
      return false;
    }

    const general = data.general?.state;

    if (!general) {
      return false;
    }

    if (general.inlineEdit) {
      this.handleInlineEdit(data, general, event, host);
      return true;
    }

    const rows = getGeneralConfigRowIds(general);
    const groups = getGeneralConfigGroups(general);
    const selectedIndex = Math.min(Math.max(0, general.selectedIndex), Math.max(0, rows.length - 1));
    const currentGroup = groups.find((group) => group.rowIds.includes(rows[selectedIndex])) ?? groups[0];
    const focus = host.view.focusedPane();

    if (event.type === INPUT_EVENTS.TAB) {
      return false;
    }

    if (event.type === INPUT_EVENTS.ESCAPE) {
      if (focus === 'content') {
        host.view.focusPane('list');
        host.ui.render();
        return true;
      }
      return false;
    }

    if (focus === 'list') {
      if (event.type === INPUT_EVENTS.MOVE_UP || event.type === INPUT_EVENTS.MOVE_DOWN) {
        const nextGroup = this.moveGroup(groups, currentGroup, event.type === INPUT_EVENTS.MOVE_UP ? -1 : 1);
        this.updateGeneral(data, {...cloneGeneral(general), error: undefined, feedback: undefined, selectedIndex: rows.indexOf(nextGroup.rowIds[0])}, host);
        return true;
      }

      // 「保存」组只有一行动作、没有可浏览的详情：列表上 Enter 直接落盘，焦点留在列表；
      // 左右方向键也不再切到右栏，避免进入一个没有任何内容的详情区。
      if (rows[selectedIndex] === 'save') {
        if (event.type === INPUT_EVENTS.SUBMIT) {
          const outcome = saveGeneralConfigDraft(general, host.config.saveSettings);
          this.updateGeneral(data, outcome.ok
            ? outcome.state
            : {...cloneGeneral(general), error: outcome.error, feedback: undefined}, host);
        }
        return true;
      }

      if (event.type === INPUT_EVENTS.SUBMIT || event.type === INPUT_EVENTS.MOVE_RIGHT) {
        host.view.focusPane('content');
        host.ui.render();
        return true;
      }

      return true;
    }

    if (event.type === INPUT_EVENTS.MOVE_UP || event.type === INPUT_EVENTS.MOVE_DOWN) {
      const rowIds = currentGroup?.rowIds ?? [];
      const index = rowIds.indexOf(rows[selectedIndex]);
      const next = Math.min(Math.max(0, index + (event.type === INPUT_EVENTS.MOVE_UP ? -1 : 1)), Math.max(0, rowIds.length - 1));
      const rowId = rowIds[next];

      if (rowId !== undefined && rowId !== rows[selectedIndex]) {
        this.updateGeneral(data, {...cloneGeneral(general), error: undefined, feedback: undefined, selectedIndex: rows.indexOf(rowId)}, host);
      }
      return true;
    }

    if (event.type === INPUT_EVENTS.MOVE_LEFT) {
      host.view.focusPane('list');
      host.ui.render();
      return true;
    }

    // 分组焦点模型下，字段区右方向键不再承担“调值”；数值调整统一走 Enter 内联编辑。
    if (event.type === INPUT_EVENTS.MOVE_RIGHT) {
      return true;
    }

    if (event.type === INPUT_EVENTS.SUBMIT) {
      const rowId = rows[selectedIndex];

      if (INLINE_NUMERIC_ROWS.has(rowId)) {
        const next = cloneGeneral(general);
        next.error = undefined;
        next.feedback = undefined;
        next.inlineEdit = {replace: true, rowId, text: inlineEditText(general, rowId)};
        this.updateGeneral(data, next, host);
        return true;
      }

      if (rowId === 'historyRenderLineLimit') {
        const current = HISTORY_RENDER_LINE_LIMIT_OPTIONS.indexOf(general.draft.historyRenderLineLimit);
        const next = HISTORY_RENDER_LINE_LIMIT_OPTIONS[(Math.max(0, current) + 1) % HISTORY_RENDER_LINE_LIMIT_OPTIONS.length];
        const state = cloneGeneral(general);
        state.draft.historyRenderLineLimit = next;
        state.error = undefined;
        state.feedback = undefined;
        this.updateGeneral(data, state, host);
        return true;
      }

      // 开关、入口行与保存行交给共享 handler。
      return false;
    }

    return false;
  }

  /** 内联编辑只消费文本、退格、提交与取消；其余按键忽略，避免误触页面导航。 */
  private handleInlineEdit(data: ConfigCommandData, general: GeneralConfigState, event: InputEvent, host: CommandHost): void {
    const edit = general.inlineEdit;

    if (!edit) {
      return;
    }

    if (event.type === INPUT_EVENTS.ESCAPE) {
      const next = cloneGeneral(general);
      next.inlineEdit = undefined;
      next.error = undefined;
      this.updateGeneral(data, next, host);
      return;
    }

    if (event.type === INPUT_EVENTS.SUBMIT) {
      const result = commitInlineEdit(general);
      this.updateGeneral(data, result.state, host);
      return;
    }

    if (event.type === INPUT_EVENTS.BACKSPACE) {
      const next = cloneGeneral(general);
      next.inlineEdit = {replace: false, rowId: edit.rowId, text: Array.from(edit.text).slice(0, -1).join('')};
      next.error = undefined;
      this.updateGeneral(data, next, host);
      return;
    }

    if (event.type === INPUT_EVENTS.TEXT && typeof event.value === 'string' && !/\p{Cc}/u.test(event.value)) {
      const next = cloneGeneral(general);
      next.inlineEdit = {replace: false, rowId: edit.rowId, text: (edit.replace ? '' : edit.text) + event.value};
      next.error = undefined;
      this.updateGeneral(data, next, host);
    }
  }

  private moveGroup(groups: GeneralConfigGroup[], current: GeneralConfigGroup | undefined, direction: number): GeneralConfigGroup {
    const index = Math.max(0, groups.findIndex((group) => group.id === current?.id));
    return groups[Math.min(Math.max(0, index + direction), Math.max(0, groups.length - 1))];
  }

  private updateGeneral(data: ConfigCommandData, general: GeneralConfigState, host: CommandHost): void {
    const next = {...data, general: {state: general}};
    host.session.update({data: next, surface: createConfigSurface(next)});
  }

  /** 初始选中第一个分组的第一行，让分组列表与字段区从同一位置开始。 */
  private withInitialGroupRow(data: ConfigCommandData): ConfigCommandData {
    const general = data.general?.state;

    if (!general) {
      return data;
    }

    const rows = getGeneralConfigRowIds(general);
    const first = getGeneralConfigGroups(general)[0]?.rowIds[0];

    if (!first) {
      return data;
    }

    return {...data, general: {state: {...general, selectedIndex: Math.max(0, rows.indexOf(first))}}};
  }
}
