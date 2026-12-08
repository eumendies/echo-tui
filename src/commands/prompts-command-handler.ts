import {INPUT_EVENTS} from '../input/event-types';
import * as composer from '../input/composer';
import {sanitizeTerminalText} from '../terminal/control-chars';
import {normalizePromptName, validatePromptDraft} from '../persistence/prompt-store';

import type {ComposerState} from '../types/composer';
import type {
  CommandHandler,
  CommandHost,
  CommandPromptEntry,
  CommandSession,
  PromptsCommandDraft,
  PromptsCommandMode,
  PromptsCommandSurface
} from '../types/command';
import type {InputEvent} from '../types/input';
import type {UserPrompt, UserPromptField} from '../types/prompt';

/** 表单可聚焦行：三个字段加保存，编辑既有条目时再追加删除。 */
const DRAFT_FIELDS: readonly UserPromptField[] = ['name', 'description', 'body'];
const SAVE_FOCUS = DRAFT_FIELDS.length;
const DELETE_FOCUS = SAVE_FOCUS + 1;

type PromptDraftState = {
  body: string; // 已应用的正文。
  description: string; // 已应用的描述。
  editor?: {field: UserPromptField; input: ComposerState}; // 行内编辑中的字段与其 composer。
  focusIndex: number; // 当前可聚焦行。
  name: string; // 已应用的调用命令名。
};

type PromptsCommandData = {
  confirmIndex: number; // 删除确认焦点：0 取消、1 确认删除。
  draft?: PromptDraftState; // 表单草稿；只在 edit 层存在。
  editingName?: string; // 正在编辑的既有预设名；缺省表示新建。
  error?: string; // 最近一次校验或写盘失败的中文说明。
  errorField?: UserPromptField; // 错误所属字段。
  mode: PromptsCommandMode; // 当前层级。
  notice?: string; // 保存/删除成功提示，只在列表层显示。
  prompts: CommandPromptEntry[]; // 最近一次读取或写入后的列表快照。
  selectedIndex: number; // 列表层焦点下标。
};

function createTitle(data: PromptsCommandData): string {
  if (data.mode === 'list') {
    return '预设提示词';
  }

  if (data.mode === 'deleteConfirm') {
    return '删除预设';
  }

  return data.editingName ? '编辑预设' : '新增预设';
}

function projectPrompt(prompt: UserPrompt): CommandPromptEntry {
  return {
    name: prompt.name,
    ...(prompt.description ? {description: prompt.description} : {}),
    body: prompt.body
  };
}

function projectDraft(draft: PromptDraftState): PromptsCommandDraft {
  const editor = draft.editor;

  return {
    name: draft.name,
    description: draft.description,
    body: draft.body,
    focusIndex: draft.focusIndex,
    cursor: editor ? editor.input.cursor : 0,
    ...(editor ? {editField: editor.field, editText: composer.getText(editor.input)} : {})
  };
}

function createPromptsSurface(data: PromptsCommandData): PromptsCommandSurface {
  return {
    kind: 'prompts',
    title: createTitle(data),
    mode: data.mode,
    prompts: data.prompts.map((prompt) => ({...prompt})),
    selectedIndex: data.selectedIndex,
    confirmIndex: data.confirmIndex,
    ...(data.draft ? {draft: projectDraft(data.draft)} : {}),
    ...(data.editingName ? {editingName: data.editingName} : {}),
    ...(data.error ? {error: data.error} : {}),
    ...(data.errorField ? {errorField: data.errorField} : {}),
    ...(data.notice ? {notice: data.notice} : {})
  };
}

/** 把已应用的文本写回草稿的对应字段；计算属性展开会丢掉字段类型，因此显式分派。 */
function applyDraftField(draft: PromptDraftState, field: UserPromptField, text: string): PromptDraftState {
  if (field === 'name') {
    return {...draft, name: text};
  }

  if (field === 'description') {
    return {...draft, description: text};
  }

  return {...draft, body: text};
}

/** 字段名到表单行下标；未知字段回落到名称行，保证焦点始终落在合法位置。 */
function focusIndexOfField(field: UserPromptField | undefined): number {
  const index = field ? DRAFT_FIELDS.indexOf(field) : -1;
  return index >= 0 ? index : 0;
}

/**
 * 归一化进入编辑器的初始文本。
 *
 * 手工编辑进 `prompts.json` 的 ESC/OSC 既不该进终端，也不该参与光标索引；制表符统一
 * 展开成空格，单行字段再把换行压掉。规则与输入事件里的清洗保持一致。
 */
function sanitizeEditableText(field: UserPromptField, value: string): string {
  const clean = sanitizeTerminalText(value).replace(/\t/gu, '    ');
  return field === 'body' ? clean : clean.replace(/\n/gu, ' ');
}

/**
 * `/prompts` 管理命令。
 *
 * 三层结构共享一份 surface：列表（含末尾新增入口）、表单（字段行内编辑 + 保存/删除）、
 * 删除确认。handler 只维护层级、焦点与草稿；列宽、窗口与光标位置都由渲染层投影。
 *
 * 内置命令名由构造参数延迟提供：清单要在全部 handler 装配完成后才能确定，
 * 而 handler 只在保存时读取它，因此这里保留一个 getter 而不是快照。
 */
export class PromptsCommandHandler implements CommandHandler<PromptsCommandData> {
  name = 'prompts';
  description = '查看和管理预设提示词';

  constructor(private readonly listCommandNames: () => readonly string[] = () => []) {}

  match(text: string): boolean {
    return text.trimEnd() === '/prompts';
  }

  start(_text: string, host: CommandHost): void {
    const result = host.prompts.list();
    const data: PromptsCommandData = {
      confirmIndex: 0,
      mode: 'list',
      prompts: result.ok ? result.prompts.map(projectPrompt) : [],
      selectedIndex: 0,
      ...(result.ok ? {} : {error: result.error})
    };

    host.session.open({
      commandName: 'prompts',
      handler: this,
      surface: createPromptsSurface(data),
      data
    });
  }

  handleEvent(session: CommandSession<PromptsCommandData>, event: InputEvent, host: CommandHost): void {
    const data = session.data;

    if (!data) {
      return;
    }

    if (data.mode === 'edit') {
      this.handleEditEvent(data, event, host);
      return;
    }

    if (data.mode === 'deleteConfirm') {
      this.handleDeleteEvent(data, event, host);
      return;
    }

    this.handleListEvent(data, event, host);
  }

  /** 列表层：上下移动（末尾多一个新增入口）、Enter 打开、Esc 关闭面板。 */
  private handleListEvent(data: PromptsCommandData, event: InputEvent, host: CommandHost): void {
    if (event.type === INPUT_EVENTS.ESCAPE) {
      host.session.close();
      return;
    }

    if (event.type === INPUT_EVENTS.MOVE_UP || event.type === INPUT_EVENTS.MOVE_DOWN) {
      const delta = event.type === INPUT_EVENTS.MOVE_UP ? -1 : 1;
      // 新增入口占一个下标，因此上界是列表长度本身。
      const next = Math.min(Math.max(0, data.selectedIndex + delta), data.prompts.length);
      this.update(host, {...data, selectedIndex: next});
      return;
    }

    if (event.type === INPUT_EVENTS.SUBMIT) {
      this.beginForm(data, host);
    }
  }

  private beginForm(data: PromptsCommandData, host: CommandHost): void {
    const prompt = data.selectedIndex < data.prompts.length ? data.prompts[data.selectedIndex] : undefined;

    this.update(host, {
      ...data,
      mode: 'edit',
      notice: undefined,
      error: undefined,
      errorField: undefined,
      confirmIndex: 0,
      ...(prompt ? {editingName: prompt.name} : {editingName: undefined}),
      draft: {
        name: prompt?.name ?? '',
        description: prompt?.description ?? '',
        body: prompt?.body ?? '',
        focusIndex: 0
      }
    });
  }

  /** 表单层：编辑中交给字段编辑器；否则上下移动焦点、Enter 激活、Esc 返回列表。 */
  private handleEditEvent(data: PromptsCommandData, event: InputEvent, host: CommandHost): void {
    const draft = data.draft;

    if (!draft) {
      return;
    }

    if (draft.editor) {
      this.handleFieldEditor(data, draft, draft.editor, event, host);
      return;
    }

    if (event.type === INPUT_EVENTS.ESCAPE) {
      this.backToList(data, host);
      return;
    }

    if (event.type === INPUT_EVENTS.MOVE_UP || event.type === INPUT_EVENTS.MOVE_DOWN) {
      const delta = event.type === INPUT_EVENTS.MOVE_UP ? -1 : 1;
      const max = data.editingName ? DELETE_FOCUS : SAVE_FOCUS;
      const focusIndex = Math.min(Math.max(0, draft.focusIndex + delta), max);
      this.update(host, {...data, draft: {...draft, focusIndex}, error: undefined, errorField: undefined});
      return;
    }

    if (event.type !== INPUT_EVENTS.SUBMIT) {
      return;
    }

    if (draft.focusIndex < DRAFT_FIELDS.length) {
      const field = DRAFT_FIELDS[draft.focusIndex];
      this.update(host, {
        ...data,
        // 编辑器只接受可见字符：手工编辑进文件的控制序列在进入编辑时被清除，
        // 光标索引因此与清洗后的渲染文本一致。
        draft: {...draft, editor: {field, input: composer.createComposer(sanitizeEditableText(field, draft[field]))}},
        error: undefined,
        errorField: undefined
      });
      return;
    }

    if (draft.focusIndex === SAVE_FOCUS) {
      this.save(data, host);
      return;
    }

    // 删除只在编辑既有条目时可达，且必须先进入确认层。
    this.update(host, {...data, mode: 'deleteConfirm', confirmIndex: 0, error: undefined, errorField: undefined});
  }

  /**
   * 字段编辑器：Enter 应用、Esc 丢弃本次编辑，正文支持换行与上下移动。
   * 单行字段的换行按键被忽略，避免把多行内容写进名称或描述。
   */
  private handleFieldEditor(
    data: PromptsCommandData,
    draft: PromptDraftState,
    editor: {field: UserPromptField; input: ComposerState},
    event: InputEvent,
    host: CommandHost
  ): void {
    const {field, input} = editor;

    if (event.type === INPUT_EVENTS.SUBMIT) {
      this.update(host, {
        ...data,
        draft: {...applyDraftField(draft, field, composer.getText(input)), editor: undefined},
        error: undefined,
        errorField: undefined
      });
      return;
    }

    if (event.type === INPUT_EVENTS.ESCAPE) {
      this.update(host, {...data, draft: {...draft, editor: undefined}, error: undefined, errorField: undefined});
      return;
    }

    const multiline = field === 'body';

    if (event.type === INPUT_EVENTS.INSERT_NEWLINE && multiline) {
      composer.insertNewline(input);
    } else if (event.type === INPUT_EVENTS.MOVE_UP && multiline) {
      composer.moveUp(input);
    } else if (event.type === INPUT_EVENTS.MOVE_DOWN && multiline) {
      composer.moveDown(input);
    } else if (event.type === INPUT_EVENTS.TEXT) {
      // 粘贴进来的外部文本可能带控制字符与换行：正文保留换行，其余字段压成单行。
      const clean = sanitizeTerminalText(event.value).replace(/\t/gu, '    ');
      composer.insertText(input, multiline ? clean : clean.replace(/\n/gu, ' '));
    } else if (!composer.applyComposerEditEvent(input, event)) {
      return;
    }

    this.update(host, {...data, draft: {...draft, editor: {field, input}}});
  }

  /**
   * 保存草稿：先按字段顺序校验格式，再检查保留名冲突，最后交给端口落盘。
   *
   * 任何失败都保留用户已填写的内容，只把焦点落到出错字段。
   */
  private save(data: PromptsCommandData, host: CommandHost): void {
    const draft = data.draft;

    if (!draft) {
      return;
    }

    const issue = validatePromptDraft({name: draft.name, description: draft.description, body: draft.body});

    // 名称字段自身的错误先报；名称合法时先查保留名，再落到描述与正文。
    if (issue?.field === 'name') {
      this.reportError(data, issue.field, issue.message, host);
      return;
    }

    const name = normalizePromptName(draft.name);
    if (this.listCommandNames().includes(name)) {
      this.reportError(data, 'name', `/${name} 已被内置命令占用`, host);
      return;
    }

    if (host.skills.listSkills().some((skill) => skill.name === name)) {
      this.reportError(data, 'name', `/${name} 已被 skill 占用`, host);
      return;
    }

    if (issue) {
      this.reportError(data, issue.field, issue.message, host);
      return;
    }

    const previousName = data.editingName;
    const result = host.prompts.save({
      name,
      description: draft.description,
      body: draft.body,
      ...(previousName === undefined ? {} : {previousName})
    });

    if (!result.ok) {
      this.reportError(data, result.field, result.error, host);
      return;
    }

    const prompts = result.prompts.map(projectPrompt);
    // 保存后聚焦到该条目本身；改名时按新名字定位，而不是沿用旧下标。
    const selectedIndex = Math.max(0, prompts.findIndex((prompt) => prompt.name === name));
    const renamed = previousName !== undefined && previousName !== name;

    this.update(host, {
      confirmIndex: 0,
      mode: 'list',
      prompts,
      selectedIndex,
      error: undefined,
      errorField: undefined,
      editingName: undefined,
      draft: undefined,
      notice: renamed
        ? `已保存 /${name} · /${previousName} 不再可用`
        : `已保存 · 输入 /${name} 调用`
    });
  }

  /**
   * 删除确认层：方向键在取消与确认之间移动，Enter 激活当前选项，Esc 退回表单并保留草稿。
   *
   * 默认焦点在「取消」，因此 Enter 的默认语义就是放弃删除——与 Esc 等价。
   */
  private handleDeleteEvent(data: PromptsCommandData, event: InputEvent, host: CommandHost): void {
    if (event.type === INPUT_EVENTS.ESCAPE) {
      this.update(host, {...data, mode: 'edit', confirmIndex: 0});
      return;
    }

    if (event.type === INPUT_EVENTS.MOVE_UP || event.type === INPUT_EVENTS.MOVE_DOWN) {
      const delta = event.type === INPUT_EVENTS.MOVE_UP ? -1 : 1;
      this.update(host, {...data, confirmIndex: Math.min(Math.max(0, data.confirmIndex + delta), 1)});
      return;
    }

    if (event.type !== INPUT_EVENTS.SUBMIT) {
      return;
    }

    if (data.confirmIndex === 0) {
      this.update(host, {...data, mode: 'edit', confirmIndex: 0});
      return;
    }

    const name = data.editingName;

    if (name === undefined) {
      this.backToList(data, host);
      return;
    }

    const index = data.prompts.findIndex((prompt) => prompt.name === name);
    const result = host.prompts.remove(name);

    if (!result.ok) {
      this.update(host, {...data, mode: 'edit', error: result.error, errorField: undefined});
      return;
    }

    const prompts = result.prompts.map(projectPrompt);
    // 删除后落到邻居条目；删掉末条时落到新增入口（下标等于新长度）。
    const selectedIndex = Math.min(Math.max(0, index), prompts.length);

    this.update(host, {
      confirmIndex: 0,
      mode: 'list',
      prompts,
      selectedIndex,
      error: undefined,
      errorField: undefined,
      editingName: undefined,
      draft: undefined,
      notice: `已删除 /${name}`
    });
  }

  /** 返回列表并丢弃草稿；未保存的字段改动不会留下。 */
  private backToList(data: PromptsCommandData, host: CommandHost): void {
    this.update(host, {
      ...data,
      mode: 'list',
      confirmIndex: 0,
      draft: undefined,
      editingName: undefined,
      error: undefined,
      errorField: undefined
    });
  }

  /** 失败反馈只改焦点与错误行，不动其它字段，用户不必重填。 */
  private reportError(data: PromptsCommandData, field: UserPromptField | undefined, message: string, host: CommandHost): void {
    const draft = data.draft;

    this.update(host, {
      ...data,
      ...(draft ? {draft: {...draft, focusIndex: focusIndexOfField(field)}} : {}),
      error: message,
      ...(field ? {errorField: field} : {})
    });
  }

  private update(host: CommandHost, data: PromptsCommandData): void {
    host.session.update({surface: createPromptsSurface(data), data});
  }
}

export {
  createPromptsSurface
};

export type {
  PromptsCommandData
};
