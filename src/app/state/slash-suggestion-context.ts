import * as composerOps from '../../input/composer';
import {INPUT_EVENTS} from '../../input/event-types';
import {moveWrappedIndex} from '../utils';

import type {ComposerState} from '../../types/composer';
import type {CommandArgumentSuggestion, CommandArgumentSuggestionWorkspace, CommandSurfaceOption, SlashCommandDescriptor} from '../../types/command';
import type {InputEvent} from '../../types/input';
import type {SlashSuggestionState} from '../../types/render';

/** 建议宿主：只暴露补全写回需要的三个能力，不依赖完整 AppContext。 */
type SlashSuggestionComposer = {
  composer: ComposerState; // 读取当前编辑内容。
  setText(text: string): void; // 写回补全结果。
  leaveHistoryBrowsing(): void; // 补全视为主动编辑，退出历史浏览。
};

type SlashSuggestionOptions = {
  hasActiveCommandSession: () => boolean; // 活跃命令会话接管输入时不显示建议。
  isAssistantTurnActive: () => boolean; // 响应期只保留显式允许的命令。
  workspace?: CommandArgumentSuggestionWorkspace; // 参数候选使用的工作目录能力，与命令执行时同源；省略时退化成没有候选。
};

type SlashCommandDescriptorProvider = () => SlashCommandDescriptor[];

/** 一次建议求值的完整结果；命令名阶段与参数阶段共用同一形状，阶段差异收敛在 signature 里。 */
type SuggestionMatch = {
  signature: string; // 阶段签名；变化时把选中项复位到首项。
  options: CommandArgumentSuggestion[]; // 候选；命令名阶段由 descriptor 转出。
  argumentComplete: boolean; // 仅参数阶段有意义；命令名阶段恒为 false。
};

/**
 * 未注入能力时的缺省值：没有目录，参数建议会安静地退化成「没有候选」。
 *
 * 只有命令清单还没装配好的引导期会用到它，那时没有任何命令声明参数候选，
 * 参数阶段本就不可达；真正的工作目录能力由 `configureSlashSuggestions` 注入。
 */
const EMPTY_ARGUMENT_WORKSPACE: CommandArgumentSuggestionWorkspace = {
  resolvePath: () => ({ok: false, error: '没有可用的工作目录'}),
  listDirectories: () => [],
  isDirectory: () => false
};

/**
 * 管理 composer 编辑态的 slash 建议选择，不启动真实 command session。
 *
 * 建议分两段：首个空白之前是命令名阶段，按静态 descriptor 前缀匹配；
 * 之后是参数阶段，交给该命令自己声明的候选函数。两个阶段共用同一份选中项、
 * 渲染状态与导航语义，只有补全规则不同。
 */
class SlashSuggestionContext {
  private readonly composer: SlashSuggestionComposer;
  private readonly getCommands: SlashCommandDescriptorProvider;
  private readonly options: SlashSuggestionOptions;
  private readonly workspace: CommandArgumentSuggestionWorkspace;
  private selectedIndex = 0;
  private signature: string | null = null;

  constructor(
    composer: SlashSuggestionComposer,
    commands: SlashCommandDescriptor[] | SlashCommandDescriptorProvider,
    options: SlashSuggestionOptions
  ) {
    this.composer = composer;
    this.getCommands = Array.isArray(commands) ? () => commands : commands;
    this.options = options;
    this.workspace = options.workspace || EMPTY_ARGUMENT_WORKSPACE;
  }

  /** 返回当前 composer 文本对应的可渲染建议状态；无候选时返回 null。 */
  getState(): SlashSuggestionState | null {
    const match = this.resolveMatch(composerOps.getText(this.composer.composer));

    if (!match) {
      this.resetSelection();
      return null;
    }

    this.syncSignature(match);
    this.selectedIndex = Math.min(Math.max(0, this.selectedIndex), match.options.length - 1);

    return {
      options: match.options.map(toSurfaceOption),
      selectedIndex: this.selectedIndex
    };
  }

  /** 判断当前 composer 文本是否有可见建议。 */
  isVisible(): boolean {
    return this.resolveMatch(composerOps.getText(this.composer.composer)) !== null;
  }

  /**
   * 处理建议期的键盘语义；返回事件是否已被消费。
   *
   * Tab 永远消费并补全；Enter 只可能改写输入，始终交回提交流程。
   */
  handleEvent(event: InputEvent): boolean {
    const match = this.resolveMatch(composerOps.getText(this.composer.composer));

    if (!match) {
      return false;
    }

    this.syncSignature(match);

    if (event.type === INPUT_EVENTS.MOVE_UP || event.type === INPUT_EVENTS.MOVE_DOWN) {
      this.selectedIndex = moveWrappedIndex(
        this.selectedIndex,
        event.type === INPUT_EVENTS.MOVE_UP ? -1 : 1,
        match.options.length
      );
      return true;
    }

    if (event.type === INPUT_EVENTS.TAB) {
      this.applyCompletion(match, true);
      return true;
    }

    // Enter 只改写输入、不消费事件：命令名阶段先补全；参数阶段只在参数尚未完整时补全，
    // 否则会把已经敲完的目录替换成它的子目录。返回 false 让提交继续走完。
    if (event.type === INPUT_EVENTS.SUBMIT) {
      if (isCommandSignature(match.signature) || !match.argumentComplete) {
        this.applyCompletion(match, false);
      }
      return false;
    }

    return false;
  }

  /** 处理建议的鼠标命中；hover 只移动选中项，点击等价于补全。 */
  handlePointer(index: number, activate: boolean): boolean {
    const match = this.resolveMatch(composerOps.getText(this.composer.composer));

    if (!match) {
      return false;
    }

    this.syncSignature(match);

    const nextIndex = Math.min(Math.max(0, index), match.options.length - 1);
    const focusChanged = nextIndex !== this.selectedIndex;
    this.selectedIndex = nextIndex;

    if (!activate) {
      return focusChanged;
    }

    this.applyCompletion(match, true);
    return true;
  }

  /** 重置当前选中项与阶段签名。 */
  resetSelection(): void {
    this.selectedIndex = 0;
    this.signature = null;
  }

  /**
   * 写回选中候选。
   *
   * 命令名阶段补全到 `/命令名`，`appendSpace` 决定是否追加分隔空格；
   * 参数阶段的候选自带完整命令文本，`appendSpace` 不生效。
   */
  private applyCompletion(match: SuggestionMatch, appendSpace: boolean): void {
    const option = match.options[Math.min(Math.max(0, this.selectedIndex), match.options.length - 1)];

    if (!option) {
      return;
    }

    const completed = isCommandSignature(match.signature) && appendSpace
      ? `${option.completion} `
      : option.completion;

    if (composerOps.getText(this.composer.composer) === completed) {
      return;
    }

    this.composer.leaveHistoryBrowsing();
    this.composer.setText(completed);
    this.resetSelection();
  }

  private resolveMatch(text: string): SuggestionMatch | null {
    // 多行草稿不是命令输入；保持「有换行就不提示」的既有行为。
    if (this.options.hasActiveCommandSession() || !text.startsWith('/') || text.includes('\n')) {
      return null;
    }

    const separatorIndex = text.search(/\s/u);

    return separatorIndex < 0
      ? this.resolveCommandMatch(text)
      : this.resolveArgumentMatch(text, separatorIndex);
  }

  /**
   * 同步阶段签名：换了命令或从命令名切到参数时，旧下标不再指向同一类候选，必须复位。
   * 渲染、键盘与鼠标三个入口都要走这里，否则事件与下一帧之间会出现下标错位。
   */
  private syncSignature(match: SuggestionMatch): void {
    if (match.signature === this.signature) {
      return;
    }

    this.signature = match.signature;
    this.selectedIndex = 0;
  }

  private resolveCommandMatch(text: string): SuggestionMatch | null {
    const prefix = text.slice(1);
    const assistantTurnActive = this.options.isAssistantTurnActive();
    const commands = this.getCommands()
      .filter((command) => !assistantTurnActive || command.allowDuringAssistantTurn === true)
      .filter((command) => command.name.startsWith(prefix))
      .sort((left, right) => Number(right.name === prefix) - Number(left.name === prefix));

    if (commands.length === 0) {
      return null;
    }

    return {
      signature: `command:${prefix}`,
      argumentComplete: false,
      options: commands.map((command) => ({
        label: `/${command.name}`,
        description: command.description,
        completion: `/${command.name}`
      }))
    };
  }

  /**
   * 参数阶段：参数文本取首个空白之后的完整剩余输入，允许内含空白。
   * 命令未声明候选能力时不显示建议，与引入参数阶段之前的行为一致。
   */
  private resolveArgumentMatch(text: string, separatorIndex: number): SuggestionMatch | null {
    const name = text.slice(1, separatorIndex);
    const command = this.getCommands().find((candidate) => candidate.name === name);
    const suggester = command?.suggestArguments;

    if (!command || !suggester) {
      return null;
    }

    if (this.options.isAssistantTurnActive() && command.allowDuringAssistantTurn !== true) {
      return null;
    }

    const result = suggester({
      argumentText: text.slice(separatorIndex + 1),
      workspace: this.workspace
    });

    if (result.options.length === 0) {
      return null;
    }

    return {
      signature: `argument:${name}`,
      argumentComplete: result.argumentComplete,
      options: result.options
    };
  }
}

/** 命令名阶段的签名前缀；补全写回与提交分叉都按它判断阶段。 */
function isCommandSignature(signature: string): boolean {
  return signature.startsWith('command:');
}

function toSurfaceOption(suggestion: CommandArgumentSuggestion): CommandSurfaceOption {
  return suggestion.description === undefined
    ? {label: suggestion.label}
    : {label: suggestion.label, description: suggestion.description};
}

export {
  SlashSuggestionContext
};

export type {
  SlashCommandDescriptorProvider,
  SlashSuggestionComposer,
  SlashSuggestionOptions
};
