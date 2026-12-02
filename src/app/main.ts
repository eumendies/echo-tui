// TUI 进程入口：组合根只负责创建进程级依赖并启动共享 app 装配。
import {createAgentLoopRuntime} from '../agent/loop-runtime/agent-loop-runtime';
import {McpManager} from '../mcp/manager';
import {UserConfigContext} from '../config/user-config-context';
import {createDebugContext} from '../debug/debug-context';
import {createLifecycleHookDispatcher} from '../hooks/dispatcher';
import {createObservation} from '../observation/observation-projector';
import {createUsageStore} from '../persistence/usage-store';
import {createApp} from './create-app';

/**
 * 启动 TUI：创建用户配置、MCP、观测与 usage 等进程级依赖，再交给共享 app 装配启动。
 *
 * 模式（inline / fullscreen）不在这里判断：`createApp` 在初始化终端前读一次配置交给模式装配，
 * 因此 entry 只表达"启动什么"，不表达"怎么画"。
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
    // 与 create-app 的 AppContext 保持同一注入形态：传 getter，让 `/cd` 后的新 run 读到当前目录。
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
