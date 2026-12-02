## Context

`cwd` 在当前实现里有两个来源，只有一个能跟随运行期变化：

- `create-app.ts` 把 `process.cwd` 的函数引用注入 `AppContext`，`getCurrentCwd()` 每次重新读取。所有经它派生的消费者（tool result 分区、file picker、shell 执行、`/skills`、`/memory`、`/agents`、`/status`、`/diff`、hooks 端口与 banner 目录段）都已经是动态的。
- `main.ts` 把 `cwd` 作为固定字符串传给 `createAgentLoopRuntime` 与 `createLifecycleHookDispatcher`。前者的 `cwd` 在闭包里被 6 处使用：`prepareAgent` 的本地工具根与 bash 工作目录、`resolveProviderPromptMaterials` 的 AGENTS.md 指令链与 system prompt、`createSkillManager` 的项目 skill 目录、`createSubagentToolPort` 与 `createSubagentLoopRuntime` 的子 Agent 执行目录，以及 `createUsageCwdHash` 的 usage 账本分区。

持久化侧的约束更硬：journal 落在 `~/.echo/echo_tui/projects/<sha1(cwd)>/sessions/<sessionId>.jsonl`，首行 `session_start` 带 `cwd`，且 `loadSession`、`loadSessionPreview`、`deleteSession` 都会校验 `session.cwd === cwd`。同一目录还并列两个按 session 路径派生的 sidecar：`<sessionId>.model-settings.json` 与 `<sessionId>.approvals.json`；`index.json` 缓存也在项目分区内。

因此"原目录不可 resume、只能在新目录 resume"无法靠读取时放宽校验达成 —— 一旦放宽，同一会话会在两个目录同时可用，违反目标本身。唯一可行路径是物理搬迁并改写首行身份。

## Goals / Non-Goals

**Goals:**

- `/cd <path>` 把当前会话整体迁移到目标目录，迁移后 sessionId 不变、原目录分区不再列出该会话、目标目录可正常 `/resume`。
- 迁移后所有按 cwd 派生的运行环境（工具根、bash 工作目录、AGENTS.md 指令链、项目 skill、子 Agent 执行目录、usage 账本、shell mode、file picker、banner、`/diff`）都指向新目录。
- 迁移失败时 cwd、会话内容与后续写入能力全部保持原样。
- 迁移动作在 transcript 留下可追溯记录。
- 删除迁移期间的临时双写状态：不存在"会话在两个分区都可用"的中间态。

**Non-Goals:**

- 不做文件系统迁移。目标目录的源码、Git 状态、`.git` 归属完全不动，`/cd` 只改会话归属与工作目录。
- 不支持在 active assistant turn 期间执行 `/cd`。
- 不提供 shell 风格的 `/cd` 无参数回 home 或 `/cd -` 回上一目录。
- 不迁移 usage 账本历史事件。旧事件按旧 `cwdHash` 留存，新事件写入新分区。
- 不为 `/cd` 增加路径 Tab 补全。
- 不改 headless `--once` 路径。

## Decisions

### 决策 1：用 `process.chdir` 切换工作目录，而不是把 cwd 提升为 AppContext 实例字段

`AppContext` 已经通过函数引用延迟读取 `process.cwd`，所以 `process.chdir` 后全部现有消费者自动跟随，无需逐个穿线。若改成显式 `currentCwd` 字段，需要确认每个下游都没有回退到 `process.cwd()`（已确认 `tool-handler-utils`、`tool-registry`、`skill-registry`、`system-prompt` 都支持显式 cwd，但需要长期维持这一约束），改动面明显更大，且会与 `create-app.ts` 现有的注入风格冲突。

代价是进程级副作用。缓解措施：`/cd` 只在空闲态执行；所有持久化路径本来都由显式 cwd 字符串拼装，不依赖进程 cwd；`createDebugContext` 保持启动期快照，诊断归属不跟随。

替代方案（未采用）：AppContext 持有可变 `currentCwd` + 逐层注入 getter。优点是零进程副作用、易测试；缺点是要改造 agent runtime、hooks、usage、memory、skills 全部调用点，并在未来每个新调用点维持"不要用 process.cwd()"的隐性约定。

### 决策 2：journal 迁移是唯一提交点，两个 sidecar 尽力跟随

journal 是权威事实，index 是可重建缓存，sidecar 是可选加速。`relocateSession` 成功（源文件已消失、目标分区已可加载）即迁移完成；sidecar 搬迁失败只把结果降级成"新目录下需重新审批 / 模型回默认"，不撤销 journal 迁移。sidecar 的写入顺序固定为「先写目标、成功后才删源」：反过来会在目标写入失败时让授权两边一起消失。

反向顺序（先搬 sidecar 再搬 journal）不采用：sidecar 是副本语义，先搬会在失败路径留下"授权在目标目录、会话在源目录"的孤儿。

### 决策 3：只改写 journal 首行的 `cwd`，其余字节原样搬迁

首行是唯一的身份字段。subagent 记录里的 `owner.projectCwd`、`execCwd`、`baseCommit` 描述的是历史事实（那次子运行在哪个目录执行），改写会让历史失真且破坏受管 worktree 的归属判定。

实现上是逐字节拼接而非重新序列化整个 journal：既避免对任意大小的历史做一次全量 JSON 往返，也保证未改动的行在搬迁后逐字节一致。

搬迁本身分两步：先在原路径原子改写首行，再用一次 `rename` 把文件搬到目标分区。所有项目分区共用一个根目录，同一文件系统内的 `rename` 是原子的，因此「源消失 + 目标出现」不可分割，不存在两个分区同时可见该 journal 的窗口。

替代方案（未采用）：先写目标副本、再删除源文件。这条路径在删除源失败、且回滚删除目标也失败时会留下两份 journal，直接违反"同一会话不能同时在两个分区可用"的不变量；`rename` 把存在性迁移压成一步，失败点从三个降到两个。

替代方案（未采用）：重放后在新分区重建为自包含快照（类似 `/fork`）。缺点是会改写全部行的字节形态、放大写入量，且会把 `truncate_records` 之类的历史操作折叠掉，与"迁移"语义不符。

### 决策 4：迁移后复用 `loadTranscriptSession` 完成状态重建

`AppContext.loadTranscriptSession` 已经串好 `modelContext.restoreSession`、`toolApprovalLifecycle.restoreForSession`、`clearContextUsage` 与整屏重建，且这些调用内部都通过 `getCurrentCwd()` 读 sidecar 位置 —— 只要 `process.chdir` 已经生效，它们会自动指向新分区。

替代方案（未采用）：手动改 `TranscriptContext.currentSession.cwd` 并保持内存 records 不动。省一次重放，但需要新增"重绑"路径并保证 compaction、changeHistory、todoState 在两边一致；重放的根本目的就是消除这类分叉风险，而 `/cd` 是低频操作。

### 决策 5：agent runtime 的 cwd 参数化，但在每次 run 开头取一次快照

`createAgentLoopRuntime` 的 cwd 参数类型放宽为 `string | (() => string)`，在 `runAgentLoop` 内部取一次 `runCwd` 后向下传字符串。

刻意不透传函数给 `prepareAgent`（它支持 `() => string`）：同一次 run 里 system prompt 的 runtime environment、AGENTS.md 指令链、skill 目录与工具根必须来自同一份事实，否则长 run 中途变更会让"模型看到的目录"和"工具实际落盘目录"分裂。`/cd` 本身又被响应期门控挡住，两者效果等价但快照语义更明确。

`cwdHash` 从模块顶部常量改为 run 内 `createUsageCwdHash(runCwd)`，多一次 SHA-1，可忽略。

### 决策 6：迁移成功追加一条 `local_notice`

按用户要求，迁移要可追溯。notice 记录来源目录与目标目录，使该会话在新目录 `/resume` 后仍能看到迁移事实。`local_notice` 已被全部 provider 转换器过滤，不进入 provider 请求，也不影响压缩与 tool 配对。

notice 与迁移在同一个 journal 写入路径上提交，因此"会话内容里缺少这条 notice"本身就说明迁移没走完。

空会话（尚无 journal）不落 notice：没有可追溯的历史载体，落 notice 反而会凭空创建一个 journal。

### 决策 7：`/cd` 不声明响应期可用

不设置 `allowDuringAssistantTurn`，由 `command-runtime` 的既有门控挡住。这与 `/clear`、`/resume`、`/fork` 一致，也避免在工具执行中途改变其根目录与沙箱边界。

## Risks / Trade-offs

- **进程级 chdir 影响并发异步路径** → 所有持久化与工具路径都由显式 cwd 字符串拼装，不依赖进程 cwd；`/cd` 在空闲态执行；`createDebugContext` 固定启动期 cwd。验收时额外检查 shell mode、file picker 与 `/diff` 的相对路径解析。
- **journal 与 sidecar 搬迁之间的部分失败** → journal 是提交点，sidecar 失败按"新目录无 sidecar"降级，等价于用户从未在该目录批准过工具或选过模型；安全方向可接受。
- **大 journal 搬迁的同步 I/O 阻塞** → 迁移是一次性显式操作，且与启动期重放同量级；不引入流式搬迁，保持实现简单。若后续出现超大历史导致可感知卡顿，再改成流式复制 + 尾部改写。
- **迁移后旧 usage 事件仍归旧 cwdHash** → `/usage` 的项目视图在新目录看不到旧账本。这是既有分区模型的直接后果，不在本次范围内修改；需要跨目录视图时应作为独立变更处理。
- **`/undo`、`/diff` 的历史 checkpoint 保存绝对路径** → 跨目录后 `displayPathFor` 会显示 `../x` 形式的相对路径。功能正确，仅展示瑕疵；不为此改写历史记录。
- **后台任务文件仍留在源分区** → 迁移时停止任务，历史引用靠绝对路径仍可读；任务不会"跟着会话走"。

## Migration Plan

无需数据迁移：既有 journal、sidecar 与 index 全部就地可用。

上线只新增 `/cd` 命令与 store 的 `relocateSession` 方法，不改变任何既有读取路径与校验规则。回滚只需从默认 handler 列表中移除 `/cd` 注册；已经迁移过的会话仍可在新目录正常 `/resume`，不存在需要回写的状态。

## Open Questions

- 路径 Tab 补全是否值得单独做一个变更（复用 file picker 的目录枚举），本次不做。
- 是否需要"迁移历史记录"，让目标目录能看到该会话曾迁移过哪些目录。当前只保留最近一次迁移的 notice。
