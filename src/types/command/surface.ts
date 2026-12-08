import type {DiffFile, DiffSourceInfo} from '../diff';
import type {AgentsCommandSurface} from './agents-surface';
import type {ConfigCommandSurface} from './config-surface';
import type {HooksCommandSurface, MemoryCommandSurface, TasksCommandSurface} from './management-surface';
import type {McpCommandSurface} from './mcp-surface';
import type {PromptsCommandSurface} from './prompt-surface';
import type {SkillsCommandSurface} from './model-skills-surface';
import type {ContextUsageCommandSurface, StatusCommandSurface, UsageCommandSurface} from './status-surface';
import type {EffortCommandSurface} from './effort-surface';

import type {SurfaceEntityId} from './selection';

import type {CommandArgumentSuggester} from './argument-suggestion';

export type CommandSurfaceOption = {
  label: string;
  description?: string;
  inlineInput?: {
    placeholder: string;
    displayPlaceholder?: string; // 全宽面板使用的展示占位文案；缺省回退 placeholder，inline card 不读取。
    text: string;
    cursor: number;
  };
};

export type ChoiceCommandSurfaceOption = CommandSurfaceOption & {
  checked?: boolean;
  selected?: boolean;
};

export type ChoiceCommandSurfaceTab = {
  label: string;
  status?: 'complete' | 'missing' | 'ready' | 'blocked';
};

export type SlashCommandDescriptor = {
  name: string;
  description: string;
  allowDuringAssistantTurn?: boolean; // 指示 active assistant turn 期间是否允许展示并立即启动该命令。
  suggestArguments?: CommandArgumentSuggester; // 该命令的参数候选来源；省略时参数阶段不显示建议。
};

/** 信息面板接受的退出键位；键位文案由 render 层按该语义生成。 */
export type InfoDismissal =
  | 'esc' // 仅 Esc 关闭已完成的只读面板。
  | 'enter-or-esc' // Enter 与 Esc 都是确认退出的合法键。
  | 'cancel' // Esc 表示取消尚未完成的后台动作，而不是关闭面板。
  | 'pending'; // 后台动作进行中且不可取消，界面暂不接受退出键。

export type InfoCommandSurface = {
  kind: 'info';
  title: string;
  lines: string[];
  dismissal?: InfoDismissal; // 退出键位语义；缺省按仅 Esc 关闭处理。
};

export type SelectCommandSurface = {
  kind: 'select';
  title: string;
  options: CommandSurfaceOption[];
  selectedIndex: number;
};

export type ResumeCommandSurfaceSession = {
  id: SurfaceEntityId; // 领域标识（会话 id）；刷新或删除后仍指向同一会话。
  label: string;
  group: string; // 会话所属的可读分组标签（今天 / 昨天 / 更早），由 command 层按更新时间计算。
};

export type ResumeCommandSurfacePreviewRecord = {
  role: string;
  text: string;
  createdAt?: string;
};

export type ResumeCommandSurface = {
  kind: 'resume';
  action: ResumeBrowserAction; // Enter 的业务语义：恢复会话或引用对话；决定操作提示文案。
  title: string; // 面板顶部标题。
  sessions: ResumeCommandSurfaceSession[]; // 完整候选列表，可见窗口由渲染层投影。
  selectedId: SurfaceEntityId; // 选中会话的领域标识；集合刷新后不复用位置。
  previewStatus: 'loading' | 'ready' | 'error'; // 当前右栏预览的异步生命周期状态。
  previewRecords: ResumeCommandSurfacePreviewRecord[]; // ready 状态下按渲染行折行显示的预览记录。
  previewError?: string; // 预览读取失败时展示的稳定错误文案。
  notice?: string; // 当前浏览器状态的临时中文说明，例如当前会话删除保护提示。
  selectedMeta?: string; // 当前选中项的次要信息（更新时间与消息数），展示在右栏标题；左栏让位给会话标题。
  emptyPreviewHint: string; // 预览无记录时的占位文案。
};

/** 双栏会话浏览器的业务语义；复用同一 kind 的 /resume 与 /reference 据此区分确认动作。 */
export type ResumeBrowserAction = 'restore' | 'reference';

export type ScaleCommandSurface = {
  kind: 'scale';
  title: string;
  leftLabel: string;
  rightLabel: string;
  options: CommandSurfaceOption[];
  selectedIndex: number;
};

/** 通用选择卡片的交互形态；键位提示与之一一对应。 */
export type ChoiceSurfaceKeymap =
  | 'confirm' // 方向键移动加 Enter 确认的通用确认卡片。
  | 'questions' // 多题问卷：左右切题、Space 多选、焦点进入 Other 时左右键改为移光标。
  | 'submit' // 问卷提交页：左右切题、Enter 提交。
  | 'prompt-input' // 单行行内输入：Enter 确认、Backspace 删除。
  | 'snooze'; // 更新提示：Esc 语义为稍后提醒而非取消。

export type ChoiceCommandSurface = {
  kind: 'choice';
  title: string;
  source?: string; // 标题右侧的来源标签（审批的子 Agent 名）；由调用方显式提供，渲染层不解析标题字符串。
  variant?: 'question-surface' | 'permission-surface'; // fullscreen 用户问题／工具审批专用全宽底部 surface；省略时使用默认 choice card。
  message?: string;
  messageTitle?: string;
  messageStyle?: 'text' | 'code';
  messageMeta?: string; // 正文分区右上角的次要信息（审批展示工作目录）；只有存在正文时渲染。
  messageSyntax?: 'shell'; // 正文按 shell 命令排版：首行 `$ `，续行悬挂缩进；省略时按普通文本折行。
  messageExpanded?: boolean; // 只读全文阅读模式：以阅读页/阅读卡片展示完整正文；滚动偏移不进入 surface。
  optionsTitle: string;
  options: ChoiceCommandSurfaceOption[];
  focusedIndex: number;
  selectionMode?: 'single' | 'multiple';
  tabs?: ChoiceCommandSurfaceTab[];
  activeTabIndex?: number;
  keymap?: ChoiceSurfaceKeymap; // 该卡片接受的交互形态；缺省为通用确认。
  validationMessage?: string; // 当前答案未通过校验的原因；存在时并入底部提示行。
};

export type ConfirmCommandSurface = {
  kind: 'confirm';
  title: string;
  bodyLines: string[];
  confirmLabel: string;
  cancelLabel: string;
};

export type CopyableMessageRole = 'user' | 'assistant';

export type CopyableMessageRecord = {
  createdAt?: string;
  id: string;
  role: CopyableMessageRole;
  text: string;
};

export type CopySurfaceMessage = CopyableMessageRecord & {
  selected: boolean;
};

export type CopyCommandSurface = {
  kind: 'copy';
  messages: CopySurfaceMessage[];
  notice?: string;
  selectedIds: string[];
  selectedId: SurfaceEntityId; // 光标所在消息的领域标识；多选状态另见 selectedIds。
  title: string;
};

export type FilePickerSurfaceEntry = {
  kind: 'directory' | 'text' | 'pdf' | 'image' | 'unsupported';
  name: string;
  path: string;
  selectable: boolean;
  selected: boolean;
};

export type FilePickerCommandSurface = {
  kind: 'file_picker';
  currentDir: string;
  entries: FilePickerSurfaceEntry[];
  notice?: string;
  previewLines: string[];
  previewMode?: 'code' | 'text';
  query: string;
  selectedId: SurfaceEntityId; // 光标所在条目的绝对路径；过滤后不复用位置。
  selectedPaths: string[];
  title: string;
};

export type DiffCommandSurface = {
  files: DiffFile[];
  kind: 'diff';
  notices?: string[];
  selectedId: SurfaceEntityId; // 光标所在文件的 path；重新读取 diff 后不复用位置。
  source: DiffSourceInfo;
  title: string;
};

export type BtwCommandSurface = {
  kind: 'btw'; // 标识 command session 当前拥有 BTW 全视图输入。
  title: string; // BTW command runtime 的可读标题，仅用于兜底 surface。
};

/** footer 可渲染的全部 command surface；新增命令只需追加一个成员。 */
export type CommandSurface = InfoCommandSurface | SelectCommandSurface | ResumeCommandSurface | SkillsCommandSurface | McpCommandSurface | MemoryCommandSurface | HooksCommandSurface | AgentsCommandSurface | TasksCommandSurface | PromptsCommandSurface | ScaleCommandSurface | EffortCommandSurface | ChoiceCommandSurface | ConfirmCommandSurface | ConfigCommandSurface | ContextUsageCommandSurface | UsageCommandSurface | StatusCommandSurface | CopyCommandSurface | FilePickerCommandSurface | DiffCommandSurface | BtwCommandSurface;
