/**
 * fullscreen 后端的 `/config`：整屏页面的页面级焦点与常规页展开编辑。
 *
 * 状态栏开关与沙箱行直接并入常规页右栏，因此本类接管常规页的全部事件（分组导航、
 * 行内编辑、切换、保存与 Esc 层级）；其他 Tab、系统提示词子视图与放弃确认原样委托
 * 共享 handler。inline 后端的行集合与子页面保持原样，两者只共享 GeneralConfigState 数据。
 */
import {INPUT_EVENTS} from '../../input/event-types';
import {adjustGeneralValue, ConfigCommandHandler, SANDBOX_PATH_INPUT_MAX} from '../config/handler';
import {
  attachSandboxDraft,
  createConfigSurface,
  createInitialSystemPromptConfigState,
  cycleSandboxMode,
  saveGeneralConfigDraft
} from '../config/state';
import {getFullscreenGeneralGroups, getFullscreenGeneralRowIds} from './general-config-rows';

import type {FullscreenGeneralGroup, FullscreenGeneralRowId} from './general-config-rows';
import type {ConfigCommandData} from '../config/state';
import type {StatusLineSegment} from '../../config/app-settings-config';
import type {InputEvent} from '../../types/input';
import type {CommandHandler, CommandHost, CommandSession, ConfigTabId, GeneralConfigState} from '../../types/command';

const INLINE_NUMERIC_ROWS = new Set(['compactionThreshold', 'skillCatalogRatio', 'slashSuggestionLimit']);

/** 页面级焦点对应的默认位置：常规/模型从列表开始，工具/外观直接进入内容区。 */
function defaultFocus(tab: ConfigTabId): 'list' | 'content' {
  return tab === 'general' || tab === 'models' ? 'list' : 'content';
}

function cloneGeneral(state: GeneralConfigState): GeneralConfigState {
  return structuredClone(state);
}

/** 沙箱档位与网络开关直接改常规页草稿，保存时再统一写入配置。 */
function adjustSandboxRow(state: GeneralConfigState, rowId: string): GeneralConfigState {
  const next = cloneGeneral(state);
  const sandbox = next.sandbox;

  if (!sandbox) {
    return next;
  }

  if (rowId === 'sandbox:mode') {
    cycleSandboxMode(sandbox, 1);
  } else {
    sandbox.network = !sandbox.network;
  }

  return next;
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

/** 数值行提交：只接受范围内整数，失败时保留编辑缓冲并把原因写回状态行。 */
function commitInlineNumeric(state: GeneralConfigState): {error?: string; state: GeneralConfigState} {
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

/** 沙箱目录提交：校验绝对路径、非空与去重，失败时保留输入以便修正。 */
function commitSandboxPath(state: GeneralConfigState): {error?: string; state: GeneralConfigState} {
  const edit = state.inlineEdit;
  const sandbox = state.sandbox;

  if (!edit || !sandbox) {
    return {state};
  }

  const path = edit.text.trim();
  const next = cloneGeneral(state);
  let error: string | undefined;

  if (path === '') {
    error = '路径不能为空';
  } else if (!path.startsWith('/')) {
    error = '请输入绝对路径（以 / 开头）';
  } else if (sandbox.extraWritablePaths.includes(path)) {
    error = '该目录已在列表中';
  }

  if (error) {
    return {error, state: {...next, error}};
  }

  // cloneGeneral 保留全部字段；前面的 sandbox 判空已经保证这里存在。
  const nextSandbox = next.sandbox ?? sandbox;
  nextSandbox.extraWritablePaths.push(path);
  next.inlineEdit = undefined;
  next.error = undefined;
  const rows = getFullscreenGeneralRowIds(next);
  next.selectedIndex = Math.max(0, rows.indexOf(`sandbox:path:${nextSandbox.extraWritablePaths.length - 1}`));
  return {state: next};
}

export class FullscreenConfigCommandHandler implements CommandHandler<ConfigCommandData> {
  name = 'config';
  description = '配置常规设置、指令文件、模型、主 Agent 工具、沙箱和主题';
  private readonly base = new ConfigCommandHandler();

  match(text: string): boolean {
    return this.base.match(text);
  }

  /**
   * 复用共享 handler 的初始化与端口读取，再补上 fullscreen 独占的两件事：
   * 读取沙箱草稿并入常规页，以及把初始焦点落到第一个分组的第一行。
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

    const data = this.withInitialGroupRow(this.withSandboxDraft(session.data));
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

  /** 常规页的分组导航、行内编辑与 Esc 层级；返回 true 表示事件已被页面消费。 */
  private handlePageEvent(session: CommandSession<ConfigCommandData>, event: InputEvent, host: CommandHost): boolean {
    const data = session.data;

    if (!data || data.activeTab !== 'general' || data.discardConfirm || data.systemPrompt) {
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

    const rows = getFullscreenGeneralRowIds(general);
    const groups = getFullscreenGeneralGroups(general);
    const selectedIndex = Math.min(Math.max(0, general.selectedIndex), Math.max(0, rows.length - 1));
    const selectedRow = rows[selectedIndex];
    const currentGroup = groups.find((group) => group.rowIds.includes(selectedRow)) ?? groups[0];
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

      // 「保存」组只有一行动作、没有可浏览的详情：列表上 Enter 直接落盘，焦点留在列表。
      if (selectedRow === 'save') {
        if (event.type === INPUT_EVENTS.SUBMIT) {
          this.save(data, general, host);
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
      const index = rowIds.indexOf(selectedRow);
      const next = Math.min(Math.max(0, index + (event.type === INPUT_EVENTS.MOVE_UP ? -1 : 1)), Math.max(0, rowIds.length - 1));
      const rowId = rowIds[next];

      if (rowId !== undefined && rowId !== selectedRow) {
        this.updateGeneral(data, {...cloneGeneral(general), error: undefined, feedback: undefined, selectedIndex: rows.indexOf(rowId)}, host);
      }
      return true;
    }

    if (event.type === INPUT_EVENTS.MOVE_LEFT) {
      host.view.focusPane('list');
      host.ui.render();
      return true;
    }

    // 字段区右方向键不承担“调值”；数值调整统一走 Enter 内联编辑。
    if (event.type === INPUT_EVENTS.MOVE_RIGHT) {
      return true;
    }

    if (event.type === INPUT_EVENTS.SUBMIT) {
      this.activateRow(data, general, selectedRow, host);
      return true;
    }

    // 常规页的行集合与 inline 不同，未被显式消费的按键也必须在这里截断，
    // 否则会落到共享 handler 的 inline 行表上，把 selectedIndex 截到别的行。
    return true;
  }

  /** 字段区 Enter：内联编辑、导航动作与开关切换都从这一处分派。 */
  private activateRow(data: ConfigCommandData, general: GeneralConfigState, rowId: FullscreenGeneralRowId, host: CommandHost): void {
    if (INLINE_NUMERIC_ROWS.has(rowId)) {
      const next = cloneGeneral(general);
      next.error = undefined;
      next.feedback = undefined;
      next.inlineEdit = {replace: true, rowId, text: inlineEditText(general, rowId)};
      this.updateGeneral(data, next, host);
      return;
    }

    if (rowId === 'sandbox:addPath') {
      if (!general.sandbox) {
        return;
      }

      const next = cloneGeneral(general);
      next.error = undefined;
      next.feedback = undefined;
      next.inlineEdit = {replace: true, rowId, text: ''};
      this.updateGeneral(data, next, host);
      return;
    }

    if (rowId.startsWith('sandbox:path:')) {
      this.removeSandboxPath(data, general, Number(rowId.slice('sandbox:path:'.length)), host);
      return;
    }

    if (rowId === 'systemPrompt') {
      const read = host.config.readSystemPrompt({includeDynamicSections: true});
      const next = cloneGeneral(general);
      next.error = undefined;
      next.feedback = undefined;

      if (!read.ok) {
        next.error = read.error;
        this.updateGeneral(data, next, host);
        return;
      }

      this.updateGeneral(data, next, host, createInitialSystemPromptConfigState(read.snapshot, read.dynamicSections ?? []));
      return;
    }

    if (rowId === 'save') {
      this.save(data, general, host);
      return;
    }

    if (rowId.startsWith('statusline:')) {
      const segment = rowId.slice('statusline:'.length) as StatusLineSegment;
      const next = cloneGeneral(general);
      next.draft.statusLineSegments[segment] = !next.draft.statusLineSegments[segment];
      next.error = undefined;
      next.feedback = undefined;
      this.updateGeneral(data, next, host);
      return;
    }

    if (rowId === 'sandbox:mode' || rowId === 'sandbox:network') {
      const next = adjustSandboxRow(general, rowId);
      next.error = undefined;
      next.feedback = undefined;
      this.updateGeneral(data, next, host);
      return;
    }

    // 其余可调整行复用共享的开关与循环语义。
    const next = adjustGeneralValue(cloneGeneral(general), rowId, 1);
    next.error = undefined;
    next.feedback = undefined;
    this.updateGeneral(data, next, host);
  }

  /** 沙箱目录删除：焦点落到相邻行，避免跳到添加行之外。 */
  private removeSandboxPath(data: ConfigCommandData, general: GeneralConfigState, index: number, host: CommandHost): void {
    const next = cloneGeneral(general);

    if (!next.sandbox || index < 0 || index >= next.sandbox.extraWritablePaths.length) {
      return;
    }

    next.sandbox.extraWritablePaths.splice(index, 1);
    next.error = undefined;
    next.feedback = undefined;
    const remaining = next.sandbox.extraWritablePaths.length;
    const target = remaining > 0 ? `sandbox:path:${Math.min(index, remaining - 1)}` : 'sandbox:addPath';
    next.selectedIndex = Math.max(0, getFullscreenGeneralRowIds(next).indexOf(target as FullscreenGeneralRowId));
    this.updateGeneral(data, next, host);
  }

  /** 常规页保存：沙箱与常规设置一次提交；失败只在状态行呈现原因，草稿原样保留。 */
  private save(data: ConfigCommandData, general: GeneralConfigState, host: CommandHost): void {
    const outcome = saveGeneralConfigDraft(general, host.config.saveConfigDomains);
    this.updateGeneral(data, outcome.ok
      ? outcome.state
      : {...cloneGeneral(general), error: outcome.error, feedback: undefined}, host);
  }

  /** 行内编辑只消费文本、退格、提交与取消；其余按键忽略，避免误触页面导航。 */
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
      const result = edit.rowId === 'sandbox:addPath' ? commitSandboxPath(general) : commitInlineNumeric(general);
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
      const merged = (edit.replace ? '' : edit.text) + event.value;
      next.error = undefined;

      if (edit.rowId === 'sandbox:addPath' && Array.from(merged).length > SANDBOX_PATH_INPUT_MAX) {
        // 超过上限时保留原缓冲并明确报错，绝不静默丢弃已输入字符。
        next.error = `路径太长：最多 ${SANDBOX_PATH_INPUT_MAX} 个字符`;
      } else {
        next.inlineEdit = {replace: false, rowId: edit.rowId, text: merged};
      }

      this.updateGeneral(data, next, host);
    }
  }

  private moveGroup(groups: FullscreenGeneralGroup[], current: FullscreenGeneralGroup | undefined, direction: number): FullscreenGeneralGroup {
    const index = Math.max(0, groups.findIndex((group) => group.id === current?.id));
    return groups[Math.min(Math.max(0, index + direction), Math.max(0, groups.length - 1))];
  }

  private updateGeneral(data: ConfigCommandData, general: GeneralConfigState, host: CommandHost, systemPrompt?: ConfigCommandData['systemPrompt']): void {
    const next = {...data, general: {state: general}, ...(systemPrompt ? {systemPrompt} : {})};
    host.session.update({data: next, surface: createConfigSurface(next)});
  }

  /** 沙箱草稿只在 fullscreen 读取并挂到常规页；失败时保持其余设置可用。 */
  private withSandboxDraft(data: ConfigCommandData): ConfigCommandData {
    const general = data.general?.state;
    const draft = data.sandbox?.state?.draft; // 共享 handler 启动时已读取，避免重复读盘。

    if (!general || general.sandbox || !draft) {
      return data;
    }

    return {...data, general: {state: attachSandboxDraft(general, draft)}};
  }

  /** 初始选中第一个分组的第一行，让分组列表与字段区从同一位置开始。 */
  private withInitialGroupRow(data: ConfigCommandData): ConfigCommandData {
    const general = data.general?.state;

    if (!general) {
      return data;
    }

    const rows = getFullscreenGeneralRowIds(general);
    const first = getFullscreenGeneralGroups(general)[0]?.rowIds[0];

    if (!first) {
      return data;
    }

    return {...data, general: {state: {...general, selectedIndex: Math.max(0, rows.indexOf(first))}}};
  }
}
