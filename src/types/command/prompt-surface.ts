import type {UserPromptField} from '../prompt';

/** `/prompts` 的三层界面；每次切换层级都会重建整个 surface。 */
export type PromptsCommandMode = 'list' | 'edit' | 'deleteConfirm';

/** 列表与预览使用的条目投影：只带渲染需要的事实，不带时间戳与文件来源。 */
export type CommandPromptEntry = {
  body: string; // 完整正文；列表只显示首行摘要，右栏与表单显示全文。
  description?: string; // 选填说明；缺省时列表行只有命令名。
  name: string; // 调用命令名，不含 `/`。
};

/**
 * 表单草稿的渲染快照。
 *
 * `editField` / `editText` / `cursor` 只在行内编辑期间存在：渲染层据此把该字段切成
 * 真实光标的编辑器，其余字段仍显示已应用的文本。
 */
export type PromptsCommandDraft = {
  body: string; // 已应用的正文。
  cursor: number; // 编辑中字段的 grapheme 光标；没有编辑时为 0。
  description: string; // 已应用的描述；未填写时为空串。
  editField?: UserPromptField; // 正在行内编辑的字段；缺省表示只在选择焦点。
  editText?: string; // 编辑中字段的完整文本。
  focusIndex: number; // 可聚焦行下标：0 名称、1 描述、2 正文、3 保存、4 删除。
  name: string; // 已应用的调用命令名。
};

export type PromptsCommandSurface = {
  kind: 'prompts'; // footer 独立 surface 分派标识。
  title: string; // 当前层级标题。
  mode: PromptsCommandMode; // 列表、表单或删除确认。
  prompts: CommandPromptEntry[]; // 列表数据；空数组表示还没有任何预设。
  selectedIndex: number; // 列表层选中下标；等于 prompts.length 表示末尾的新增入口。
  confirmIndex: number; // 删除确认层焦点：0 取消、1 确认删除；其它层级恒为 0。
  draft?: PromptsCommandDraft; // 表单草稿；只在 edit 层存在。
  editingName?: string; // 正在编辑的既有预设名；缺省表示新建，同时作为删除目标。
  error?: string; // 最近一次校验或写盘失败的中文说明。
  errorField?: UserPromptField; // 错误所属字段；用于把焦点落在该行。
  notice?: string; // 保存或删除成功后的提示，只在列表层显示。
};
