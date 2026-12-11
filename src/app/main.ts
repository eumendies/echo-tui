// TUI 进程入口：组合根创建进程级依赖，按有效渲染模式分派到对应 app 外壳。
import {createAgentLoopRuntime} from '../agent/loop-runtime/agent-loop-runtime';
import {McpManager} from '../mcp/manager';
import {UserConfigContext} from '../config/user-config-context';
import {createDebugContext} from '../debug/debug-context';
import {createLifecycleHookDispatcher} from '../hooks/dispatcher';
import {createObservation} from '../observation/observation-projector';
import {createUsageStore} from '../persistence/usage-store';
import {createFullscreenApp} from './fullscreen/app';
import {createInlineApp} from './inline/app';

import type {RenderMode} from '../config/app-settings-config';
import type {RunAgent} from '../types/agent';
import type {AppController, UpdateAppDependencies} from '../types/app';
import type {LifecycleHookDispatcher} from '../types/hooks';
import type {Observation} from '../observation/observation';
import type {UsageStore} from '../types/usage';

/**
 * 选择本次进程的有效模式。
 *
 * fullscreen 需要完整的交互式终端：stdin 或 stdout 任一不是 TTY 都退回 inline，
 * 避免把光标控制序列写进管道，或在没有输入通道时占用 alternate screen。
 * 判定在这里而不是更深处，是因为它同时决定终端是否进入 alternate screen。
 */
function selectUiMode(renderMode: RenderMode, input: {isTTY?: boolean}, output: {isTTY?: boolean}): 'inline' | 'fullscreen' {
  return renderMode === 'fullscreen' && Boolean(input.isTTY && output.isTTY) ? 'fullscreen' : 'inline';
}

/**
 * 按有效渲染模式分派到对应的 app 外壳。
 *
 * 模式判定必须早于终端初始化：它决定终端是否进入 alternate screen，也决定装配哪一套
 * renderer、输入控制器与专属交互。分派之后两条路径互不引用，改一侧不需要看另一侧。
 */
function createApp(runAgent: RunAgent, mcpManager: McpManager, hooks: LifecycleHookDispatcher, observation: Observation, usageStore: UsageStore, userConfigContext: UserConfigContext, updateDependencies: UpdateAppDependencies = {}): AppController {
  const mode = selectUiMode(
    userConfigContext.capture().getAppSettings().renderMode,
    process.stdin,
    process.stdout
  );

  return mode === 'fullscreen'
    ? createFullscreenApp(runAgent, mcpManager, hooks, observation, usageStore, userConfigContext, updateDependencies)
    : createInlineApp(runAgent, mcpManager, hooks, observation, usageStore, userConfigContext, updateDependencies);
}

/**
 * 启动 TUI：创建用户配置、MCP、观测与 usage 等进程级依赖，再交给模式分派启动。
 *
 * entry 只表达"启动什么"，"怎么画"由 `createApp` 的一次模式判定决定。
 */
function run(): void {
  // TUI 组合根只创建一个用户配置来源，并把同一实例注入所有消费者。
  const userConfigContext = new UserConfigContext();
  const mcpManager = new McpManager({loadConfig: () => userConfigContext.capture().getMcpConfig()});
  // 诊断日志归属启动目录：它是进程排障事实，不跟随 `/cd` 改变。
  const debug = createDebugContext({cwd: process.cwd()});
  const usageStore = createUsageStore();
  // hooks 与 agent runtime 都按当前工作目录取值：`/cd` 后新目录必须对后续 run 与 hook 生效。
  const hooks = createLifecycleHookDispatcher({
    config: userConfigContext.capture().getLifecycleHookConfig(),
    cwd: () => process.cwd()
  });
  // 诊断首行写到 stderr：fullscreen 模式下 stdout 属于 alternate screen 帧，不能被旁路文本污染。
  const observation = createObservation(debug, hooks, process.stderr);

  createApp(
    // 与 AppContext 保持同一注入形态：传 getter，让 `/cd` 后的新 run 读到当前目录。
    createAgentLoopRuntime(() => process.cwd(), userConfigContext, mcpManager, observation, usageStore),
    mcpManager,
    hooks,
    observation,
    usageStore,
    userConfigContext
  ).start();
}

export {
  createApp,
  run
};
