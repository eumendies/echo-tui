import {createLinuxBubblewrapSandboxProvider} from './linux-bubblewrap';
import {createMacosSeatbeltSandboxProvider} from './macos-seatbelt';

import type {AgentExecutionMode, SandboxToolConfig} from '../types/agent';
import type {LinuxBubblewrapProviderOptions} from './linux-bubblewrap';
import type {MacosSeatbeltProviderOptions} from './macos-seatbelt';
import type {EffectiveSandbox, SandboxMode, SandboxModeOverride, SandboxProvider, SandboxRuntimeContext} from './types';

// 两个平台 provider 可注入依赖的并集;公共字段签名一致,按平台各自取用不冲突。
type SandboxProviderOptions = MacosSeatbeltProviderOptions & LinuxBubblewrapProviderOptions;

type SandboxResolutionOptions = {
  platform?: NodeJS.Platform; // 运行平台;缺省取当前进程平台,测试可注入。
  providerOptions?: SandboxProviderOptions; // 透传给平台 provider 的可注入依赖。
  modeOverride?: SandboxModeOverride; // 运行级沙箱收紧;仅配置非 off 时把生效档位收紧为 read-only。
};

type RunSandboxFacts = {
  note?: string; // 基线注记:只描述配置档位与执行模式豁免,进入 system prompt。
  overrideNote?: string; // 运行级收紧后的真实边界;仅在与基线不同时存在,进入 runtime context suffix。
  readonlyEffective: boolean; // 生效档位是否为可用的 read-only:只读运行的 bash 由此交内核边界。
};

/**
 * 按平台解析沙箱 provider;macOS 返回 Seatbelt 实现,Linux 返回 bubblewrap 实现,其他平台返回 null 表示不支持。
 */
function resolveSandboxProvider(platform: NodeJS.Platform = process.platform, options: SandboxProviderOptions = {}): SandboxProvider | null {
  if (platform === 'darwin') {
    return createMacosSeatbeltSandboxProvider(options);
  }

  if (platform === 'linux') {
    return createLinuxBubblewrapSandboxProvider(options);
  }

  return null;
}

function isHeadlessFullAccess(executionMode?: AgentExecutionMode): boolean {
  return executionMode?.kind === 'headless' && executionMode.approvalPolicy === 'full-access';
}

/**
 * 用已解析的 provider 组装生效沙箱;档位归一化只在这里发生,read-only 档恒为禁网。
 * 拆分出来是为了让基线档位与收紧档位共用同一次 provider 探测结果。
 */
function buildEffectiveSandbox(config: SandboxToolConfig, mode: SandboxMode, provider: SandboxProvider | null): EffectiveSandbox {
  const normalizedMode: 'read-only' | 'workspace-write' = mode === 'read-only' ? 'read-only' : 'workspace-write';

  return {
    policy: {
      mode: normalizedMode,
      network: normalizedMode === 'read-only' ? false : config.network,
      extraWritablePaths: [...config.extraWritablePaths]
    },
    provider,
    available: provider !== null && provider.isAvailable()
  };
}

/**
 * 解析归一化后的生效沙箱状态;off 与 headless full-access 豁免在此统一收敛为 null,
 * read-only 禁网归一化也只在这里发生,供执行链路、transient 注记与 /status 共用。
 * 平台不支持时仍返回对象(provider 为 null),让展示层能区分降级原因而不是丢失策略。
 * 运行级 modeOverride 仅对已启用沙箱生效:配置 off 时保持显式关闭,其余档位统一收紧为 read-only。
 */
function resolveEffectiveSandbox(config: SandboxToolConfig, executionMode?: AgentExecutionMode, options: SandboxResolutionOptions = {}): EffectiveSandbox | null {
  if (config.mode === 'off' || isHeadlessFullAccess(executionMode)) {
    return null;
  }

  const provider = resolveSandboxProvider(options.platform ?? process.platform, options.providerOptions);

  return buildEffectiveSandbox(config, options.modeOverride ?? config.mode, provider);
}

/**
 * 执行链路使用的沙箱运行上下文;平台不支持时返回 null,provider 存在但不可用时仍返回,
 * 由 wrapCommand 在执行期自行降级为无沙箱。
 */
function resolveBashSandboxContext(config: SandboxToolConfig, executionMode?: AgentExecutionMode, options: SandboxResolutionOptions = {}): SandboxRuntimeContext | null {
  const effective = resolveEffectiveSandbox(config, executionMode, options);
  return effective?.provider ? {policy: effective.policy, provider: effective.provider} : null;
}

/** 把生效沙箱翻译成 agent 可见的边界文案;provider 不可用或档位关闭时返回 null。 */
function formatSandboxNote(effective: EffectiveSandbox | null): string | null {
  if (!effective?.available) {
    return null;
  }

  if (effective.policy.mode === 'read-only') {
    return 'filesystem writes are limited to temp directories, the workspace is read-only, and network access is denied';
  }

  // note 只描述真实存在的边界;没有配置项时不保留类别措辞,避免给出模型无法核对的空描述。
  const extraPaths = effective.policy.extraWritablePaths;
  const extraPhrase = extraPaths.length > 0
    ? `, and the configured extra writable paths: ${extraPaths.join(', ')}`
    : '';

  return `filesystem writes are limited to the workspace, temp directories${extraPhrase}; network access is ${effective.policy.network ? 'allowed' : 'denied'}`;
}

/**
 * 生成沙箱边界说明;沙箱未实际生效时返回 null,避免向模型描述不存在的限制导致命令失败被误判。
 */
function createSandboxRuntimeNote(config: SandboxToolConfig, executionMode?: AgentExecutionMode, options: SandboxResolutionOptions = {}): string | null {
  return formatSandboxNote(resolveEffectiveSandbox(config, executionMode, options));
}

/**
 * 一次解析同时给出运行所需的三个沙箱事实:基线注记、覆盖注记与只读生效判定。
 *
 * provider 探测是同步 spawnSync,而结果只缓存在 provider 实例内;分别调用
 * `createSandboxRuntimeNote` 与只读判定会让同一次 run 初始化重复探测多次。
 * 这里只创建一次 provider,让三个阶段共用同一份探测结果。
 */
function resolveRunSandboxFacts(config: SandboxToolConfig, executionMode?: AgentExecutionMode, options: SandboxResolutionOptions = {}): RunSandboxFacts {
  if (config.mode === 'off' || isHeadlessFullAccess(executionMode)) {
    // 显式关闭与 headless full-access 是硬豁免:收紧不会重新打开沙箱,也不产生任何注记。
    return {readonlyEffective: false};
  }

  const provider = resolveSandboxProvider(options.platform ?? process.platform, options.providerOptions);
  const base = buildEffectiveSandbox(config, config.mode, provider);
  const effective = options.modeOverride ? buildEffectiveSandbox(config, options.modeOverride, provider) : base;
  const note = formatSandboxNote(base);
  const tightenedNote = formatSandboxNote(effective);

  return {
    ...(note ? {note} : {}),
    // 两个注记都为 null 时档位仍可能不同,所以比较必须落在渲染结果上而不是档位字段。
    ...(tightenedNote && tightenedNote !== note ? {overrideNote: tightenedNote} : {}),
    readonlyEffective: effective.available && effective.policy.mode === 'read-only'
  };
}

export {
  createSandboxRuntimeNote,
  resolveBashSandboxContext,
  resolveEffectiveSandbox,
  resolveRunSandboxFacts,
  resolveSandboxProvider
};

export type {
  RunSandboxFacts,
  SandboxProviderOptions,
  SandboxResolutionOptions
};
