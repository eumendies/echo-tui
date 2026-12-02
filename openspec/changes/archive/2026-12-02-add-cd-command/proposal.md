## Why

当前 cwd 是进程启动参数：`AppContext` 通过注入的 `process.cwd` 读取它，而 transcript journal 按 `sha1(cwd)` 分区存放在 `~/.echo/echo_tui/projects/<key>/sessions/`，journal 首行 `session_start` 的 `cwd` 还参与恢复时的身份校验。因此用户在一个目录里开了会话、随后意识到应该换到另一个目录继续工作时，只有两条路：留在原目录继续（工具、AGENTS.md 指令链和项目 skill 都以旧目录为根），或者在新目录重开会话（丢掉整个上下文）。

手工搬迁也无法达成目标：journal 首行的 `cwd` 会让新分区拒绝加载该 session，两个 sidecar（`<sessionId>.model-settings.json`、`<sessionId>.approvals.json`）与 index 缓存都绑定在源分区，usage 账本与后台任务目录同样按 cwd 哈希分区。缺任何一步都会得到"会话在两边都半可用"的状态。

## What Changes

- 新增 `/cd <path>` 本地 slash command：解析 `~` 与相对路径，校验目标是已存在的目录，然后把当前会话整体迁移到目标目录并切换工作目录。
- `TranscriptStore` 新增 `relocateSession(fromCwd, toCwd, sessionId)`：只改写 journal 首行的 `cwd`，其余行按原字节搬迁，原子落位后移除源 journal，并把 index 摘要从源分区迁到目标分区。
- `AppContext` 新增 `switchCwd(toCwd)` 事务：journal 迁移是唯一提交点；两个 sidecar 尽力跟随；随后 `process.chdir`，复用既有 `loadTranscriptSession` 恢复路径完成模型设置、工具授权、context usage 与整屏重建。
- `createAgentLoopRuntime` 的 cwd 参数从固定字符串改为 `string | (() => string)`，在每次 run 开头取一次快照，使工具相对路径、bash 工作目录、AGENTS.md 指令链、项目 skill 目录、子 Agent 执行目录与 usage 账本分区都跟随当前会话目录。
- 迁移成功后停止离开会话的后台 bash 任务（复用 `session_cleanup` 原因），并在 transcript 追加一条 `local_notice` 记录迁移来源与目标。
- `/cd` 不声明响应期可用，因此在 active assistant turn 期间不会被启动，与 `/clear`、`/resume`、`/fork` 一致。
- 空会话（尚无 journal）只切换目录，不创建 journal、不写 notice。

## Capabilities

### New Capabilities

- `cd-command`: `/cd` 命令的路径解析、目录校验、会话迁移事务、迁移后运行环境语义、notice 记录、空会话与失败保持行为。

### Modified Capabilities

- `transcript-journal-persistence`: session journal 支持在同一 store 内跨 cwd 项目分区迁移，明确首行 `cwd` 改写、原子落位、源分区清除与 index 迁移的一致性边界。
- `app-context-state-container`: 会话工作目录从启动期固定值升级为可在运行期切换的实例状态，并明确切换事务的提交点与重绘边界。
- `background-bash-tasks`: cwd 迁移作为会话离开事件之一，要求停止离开会话的受管任务。

## Impact

新增：

- `src/commands/cd-command-handler.ts`
- `src/app/command/workspace-command-port.ts`
- `test/commands/cd-command-handler.test.js`

修改：

- `src/types/transcript.ts`（`TranscriptSessionRelocateResult`、store 端口方法）
- `src/persistence/transcript-store.ts`（`relocateSession`）
- `src/types/command/host.ts`、`src/app/command/command-host.ts`（`workspace` 端口）
- `src/app/state/app-context.ts`（`switchCwd` 事务、`SessionApprovalsLifecycle` 迁移动作）
- `src/app/create-app.ts`（lifecycle 的 sidecar 迁移实现、`process.cwd` 显式延迟读取）
- `src/app/main.ts`（agent runtime 与 hooks dispatcher 传 cwd 函数）
- `src/agent/loop-runtime/agent-loop-runtime.ts`（cwd 参数化、`cwdHash` 惰性计算）
- `src/commands/resolve-slash-command.ts`（注册 `/cd`）
- `docs/tui-architecture.md`、`docs/configuration.md`
- `test/persistence/transcript-store.test.js`、`test/app/app-context.test.js`

不修改：headless `--once` 路径、change checkpoint 的绝对路径语义、`/undo` 与 `/diff` 的历史记录格式、MCP 与 skill 的配置读取口径。
