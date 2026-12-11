## Context

`/btw` 的 side run 今天带着 `toolPolicy: 'readonly'` 启动。readonly 分类器对 `run_bash_command` 只有两条路径：命中生效的 `read-only` 沙箱则任意放行，否则退回 `isPlanReadonlyBashCommand` 的严格白名单。BTW 从不声明运行级沙箱收紧，因此实际跑起来的永远是白名单那一支——除非用户恰好把全局 `tools.sandbox.mode` 配成 `read-only`。

这套机制的其余部分已经齐备：

- `resolveEffectiveSandbox` 统一收敛 `off` 与 headless `full-access` 豁免、把 `read-only` 档归一化为禁网，并负责 provider 可用性探测。
- `resolveRunSandboxFacts` 用一次 provider 探测同时给出基线注记、覆盖注记与只读生效判定；`agent-loop-runtime` 在 run 启动时消费这一次解析，派生 `readonlyBashSandboxed`，并把同一份结果用于沙箱注记与 registry 的执行包装。
- `/review` 已经用 `sandboxModeOverride: 'read-only'` 走到这条路径上，行为经过验证。

排查缓存问题时发现第二个既有偏差：`subagentPort` 只在 `conversationKind === 'primary'` 时创建，BTW 的 registry 因此没有 `run_subagent`。仓库测试直接断言 `btw.toolSchemaHash !== primary.toolSchemaHash`，而 `btw-side-conversation` 的 spec 却要求"BTW 与主会话使用相同的 tool definitions 和 prompt cache key"。由于两家 provider 的前缀缓存顺序都是 `tools → system → messages`，这处差异让 BTW 的缓存命中率恒为零。

现有 spec 的另外两处约束决定了本次变更的形状：

- `bash-sandbox` 中有一条 `plan 自动收紧不作用于 readonly 运行` 的场景，固化了"在 plan 模式打开 BTW 时不继承任何收紧"的旧决策。本次是有意反转：BTW 不依赖 interaction mode 派生，而是自己显式声明。
- `bash-sandbox` 的"沙箱状态可观测与模型提示"只规定了说明进入 transient 系统上下文，没有区分"配置档位"与"运行级收紧"两种事实。

## Goals / Non-Goals

**Goals:**

- BTW 的 bash 在沙箱可用时由内核边界兜底，不再受文本白名单误伤。
- 收紧结果与 `/review`、plan 派生共用同一 resolver 与同一执行包装，不引入第二条判定链路。
- 让 BTW 与主会话的 `tools + system prompt` 前导逐字相同，使 prompt cache 前缀第一次真正可复用。
- 让 system prompt 不随运行级收紧漂移，plan 与 normal 切换也不打断同一次 run 的前缀缓存。

**Non-Goals:**

- 不新增配置项，不提供"BTW 使用白名单"的开关。
- 不修复白名单本身的误伤（`isPlanReadonlyBashCommand` 保持不变，仍是降级路径）。
- 不给 BTW 真正的委派能力；只对齐 schema，调用继续 fail-closed。
- **不新增任何 UI 展示**：不改 BTW footer、状态栏 detail、transcript 记录，也不新增 `/config` 动态段。沙箱边界只通过 provider 上下文表达。
- 不改动 `/status` 的沙箱展示逻辑，不重构 `createStatusSandboxState`。
- 不把沙箱扩展到用户 shell 模式、hooks、MCP server 或内置 Node 工具。
- 不为 BTW 增加审批入口；沙箱生效时依然不产生 `approval_required`。

## Decisions

### 决策 1：用运行级 `sandboxModeOverride: 'read-only'`，不新增机制

BTW 的每次 side run 在 session input 上显式声明该字段。备选方案与取舍：

- **放宽白名单**（把 `npm`、`node`、`tsc` 加进 allowlist）：仍是启发式集合，误伤会以新形态继续出现，且每次误伤都要求改判定逻辑。否决。
- **新增 `tools.sandbox.btw` 配置**：与 `sandboxModeOverride` 语义重复，且用户已确认硬编码。否决。
- **在分类器里给 `conversationKind === 'btw'` 开特例**：会把运行边界判断散进分类器，破坏"分类器不读配置、边界由 runtime 解析"的既有分层。否决。

### 决策 2：收紧在每次 side run 上声明，而不是打开 BTW 时冻结

`agentOptions` 在 `open()` 时冻结，但沙箱收紧属于运行边界，必须和 `/review`、plan 派生落在同一位置——run 的 session input。相应地要把 `sandboxModeOverride` 加进 `BtwConversationState['agentOptions']` 的 `Omit` 列表，明确 BTW 不从父级继承收紧。

### 决策 3：沙箱不可用时回退白名单，不拒绝、不强制

三种降级来源：`tools.sandbox.mode: 'off'`、平台没有 provider、provider 探测失败。

- **拒绝全部 bash**：在 Windows、容器、未安装 bubblewrap 的环境里会让 BTW 比今天更不可用。否决。
- **无视 `off` 强制开沙箱**：违背用户的显式配置，并与 `bash-sandbox` 中"显式 off 不被收紧启用"的要求冲突。否决。
- **回退白名单**：行为与今天一致，风险不增加。采纳。

### 决策 4：沙箱说明拆成"基线 + 覆盖"两层

沙箱注记在 system prompt 里原本按**生效档位**渲染。一旦 BTW 声明收紧，BTW 的说明就会与主会话不同，前导缓存再次分叉。解决方案是让前导只承载稳定事实：

- **基线**：`resolveRunSandboxFacts` 里不带 `modeOverride` 的那次解析。只反映用户配置档位与 headless `full-access` 豁免。进 system prompt。
- **覆盖**：带 `modeOverride` 的解析结果。**仅当它与基线不同时**存在。进 runtime context suffix，措辞明确说明"前导描述的是配置默认值，不是本次运行"。

这个拆法的收益：

- 主会话 normal 的请求结构与改动前逐字一致（suffix 不出现）。
- plan 与 normal 切换、主会话与 BTW 往返都不再改变前导 token 前缀。
- 模型仍然在 system prompt 里看到一条基线，不需要完全依赖请求末尾。

备选方案：

- **system prompt 完全不写沙箱说明**：同样能保住缓存，但对主会话 normal 也改变了请求结构，且模型少了一条靠前的信息。否决。
- **保留按生效档位渲染**：BTW 的 system prompt 必然与主会话不同，缓存目标落空。否决。

### 决策 5：BTW 用 schema-only 委派端口对齐 tools，保持 fail-closed

`createSubagentSchemaPort` 与 `createSubagentToolPort` 共用同一 `loadSubagentCatalog` 口径，`listDefinitions()` 返回同一份 descriptors，因此 `run_subagent` 的 schema 与主会话逐字相同。BTW 用它注入端口即可补齐 tools 差异。

同时必须把 `readonlySubagentNames` 的派生限制在 `conversationKind === 'primary'`。否则 schema port 会让 `explorer` 进入只读名称集合，`classifyReadonlyToolCall` 会对 `run_subagent(explorer)` 返回 safe，然后落到 schema port 的 `run` 上返回"执行不可用"——模型会看到一条执行期失败，而不是策略拒绝。限制派生条件后，BTW 的委派调用一律在准入阶段被拒绝，不会启动任何子运行。

备选方案：

- **给 BTW 真正的委派端口**：能力扩张，与"临时追问会话"的定位不符。否决。
- **保持 tools 差异，只放宽 spec**：等于承认"BTW 永远不复用主会话缓存"，与既有要求冲突且没有技术必要性。否决。

BTW 的 boundary 文本需要补一句"不要委派子 Agent"：模型看到 schema 才会考虑调用，提前劝阻比事后拒绝便宜。

### 决策 6：不新增 UI 展示

沙箱边界不进入 BTW footer、状态栏 detail 或 transcript 记录，也不新增 `/config` 动态段。理由是本次变更的验收目标是 provider 前导对齐与执行边界，不是可观测性；任何 UI 改动都会扩大范围并引入新的渲染约束。

代价是沙箱不可用时 BTW 仍会静默回退白名单，与今天的可观测性相同。若后续需要，应作为独立变更设计。

## Risks / Trade-offs

**模型可能尝试调用 `run_subagent`** → BTW 的 schema 里有了这个工具，但调用必然被拒。缓解：boundary 文本明确禁止委派；准入阶段拒绝不产生子运行，代价只是一轮 tool result。

**模型从"被策略拒绝"变为"看到内核失败"** → 白名单外命令现在会真正执行，写操作以 `Operation not permitted` 结束，联网命令以连接失败结束。缓解：覆盖说明明确写出"工作区只读、仅临时目录可写、网络禁用"。

**覆盖说明的覆盖语义依赖模型理解** → system prompt 说"配置默认可写"，suffix 说"本次只读"，需要模型正确地把后者当作覆盖。缓解：suffix 文案显式声明"前导描述的是配置默认值，不是本次运行"；suffix 位于请求末尾，是模型最后看到的内容。

**降级路径的可观测性没有改善** → 用户配了 `off` 或沙箱探测失败时，BTW 仍是白名单，且没有任何提示。这是刻意保留的范围限制（见决策 6），不是遗漏。

**每条 bash 的探测开销** → registry 的 `sandbox` 是 getter，每次执行都重新解析 provider 实例并做一次 `sandbox-exec` / bubblewrap 试运行。这是既有行为，本次不新增；但 BTW 的 bash 会从"多数命令被拒、不 spawn 沙箱"变成"每条命令都探测一次"。砍掉这一项需要把 provider 实例提升到 run 级，属于独立优化，不在本次范围。

**只读档恒禁网** → 用户即使配置 `network: true`，BTW 里也无法联网。这不是本次引入的规则，但 BTW 的可执行命令范围扩大后更容易撞上。缓解：覆盖说明明确写出禁网。

**白名单仍然是降级路径的唯一防线** → 沙箱不可用时，BTW 的边界质量与今天完全相同。这是刻意保留的保守选择，不是遗漏。
