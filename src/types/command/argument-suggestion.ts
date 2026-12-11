import type {CommandHostApp} from './host';

/**
 * 命令参数候选协议。
 *
 * 候选由命令自己声明，判定、补全与渲染都不认识任何具体命令：
 * 新增一个支持参数建议的命令只需要在 handler 上实现一个函数。
 */

/** 一个参数候选项。 */
export type CommandArgumentSuggestion = {
  label: string; // 候选显示文本；目录候选以 `/` 结尾，便于补全后继续输入。
  description?: string; // 候选说明；省略时该行只显示 label。
  completion: string; // 选中后写回 composer 的完整命令文本，包含命令名前缀。
};

/**
 * 参数候选可用的工作目录能力；与 `CommandHost.workspace` 同源，只取建议需要的方法。
 *
 * 不暴露 `getCurrent`：候选要的是"把用户写法解析成绝对路径"，拿到 cwd 自己拼会让
 * `~` 的语义又分裂出第二份实现。
 */
export type CommandArgumentSuggestionWorkspace = Pick<
  CommandHostApp['workspace'],
  'resolvePath' | 'listDirectories' | 'isDirectory'
>;

/** 一次参数候选求值的输入。 */
export type CommandArgumentSuggestionInput = {
  argumentText: string; // 命令名之后的原始输入，保留 `~` 与相对路径写法，可以包含空白。
  workspace: CommandArgumentSuggestionWorkspace; // 命令已有的工作目录能力，含当前目录与目录枚举。
};

/** 一次参数候选求值的结果。 */
export type CommandArgumentSuggestionResult = {
  options: CommandArgumentSuggestion[]; // 候选列表；空数组表示不显示建议。
  argumentComplete: boolean; // 当前参数是否已是可提交的完整值，决定 Enter 是否改写输入。
};

export type CommandArgumentSuggester = (input: CommandArgumentSuggestionInput) => CommandArgumentSuggestionResult;
