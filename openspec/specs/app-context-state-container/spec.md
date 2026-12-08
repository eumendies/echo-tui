# app-context-state-container Specification

## Purpose
定义 `AppContext` 作为单个 `createApp()` 实例组合根的状态边界，包括语义子 context 组合、派生上下文、基础状态操作和测试可观测性约束。
## Requirements
### Requirement: 实例级 AppContext 状态容器
系统 SHALL 为每个标签提供一个独立的 `AppContext`，用于组合该标签的语义子 context、上下文派生和基础状态操作。`AppContext` SHALL NOT 作为跨标签共享的模块级单例；每个 `createApp()` 调用 SHALL 至少创建一个标签，因此至少创建一个 `AppContext` 实例。终端、stdin/stdout、配置与监听、主题、MCP、hooks、usage、observation、transcript 文件存储与后台任务管理器 SHALL 由进程级外壳持有，SHALL NOT 因为标签数量增加而复制成多份会话状态。

#### Scenario: 每个标签拥有独立 AppContext
- **WHEN** 同一进程存在两个标签
- **THEN** 每个标签 SHALL 拥有独立的 `AppContext` 实例
- **THEN** 一个标签的 composer、transcript、session、pending、spinner 和输入历史状态 SHALL NOT 污染另一个标签

#### Scenario: 单标签 createApp 保持既有语义
- **WHEN** 测试或 CLI 通过 `createApp(runAgent, ...)` 创建一个尚未新建标签的 app
- **THEN** 该 app SHALL 恰好拥有一个标签与一个 `AppContext`
- **THEN** 既有单会话行为 SHALL 保持不变

#### Scenario: AppContext 组合语义子 context
- **WHEN** 一个标签进入交互流程
- **THEN** 该标签的 `AppContext` SHALL 组合与 composer、transcript/session、model 信息、assistant turn/pending 和 render/banner 相关的语义子 context 或等价职责边界
- **THEN** composer、transcript records、session 指针、response lock、pending preview、spinner 状态、输入历史和 render columns 等长期状态 SHALL 由该标签对应的语义子 context 持有，而不是由外壳或 `AppContext` 重复保存
- **THEN** 外壳 SHALL 只面对标签注册表和每个标签运行时的稳定入口，SHALL NOT 长期持有一个标签的子 context 局部变量并跨标签复用

#### Scenario: AppContext 模块路径
- **WHEN** `AppContext` 与相关 app 模块参与运行源码构建
- **THEN** `AppContext`、`ComposerContext`、`ModelContext`、`RenderContext`、`TranscriptContext`、`TurnContext`、slash suggestion context 等渲染快照实现的源码路径 SHALL 位于 `src/app/state/`
- **THEN** 共享的工具审批、用户问题、文件选择、启动更新及子 Agent 会话窗口控制器 SHALL 位于 `src/app/ui-controller/`；仅 fullscreen 使用的 status line 浮层 SHALL 位于 `src/app/fullscreen/ui-controller/`
- **THEN** `AppContext` SHALL NOT 导入具体提示面板类；其对审批状态的需求 SHALL 以结构化窄端口表达
- **THEN** 这些模块 SHALL 通过仓库级 TypeScript 编译管线输出 CommonJS JavaScript 到 `dist/`

### Requirement: ModelContext 缓存模型展示状态
系统 SHALL 由实例级 `ModelContext` 维护当前 session model profile id、可选 reasoning effort override、模型目录摘要和当前展示状态的内存缓存。该缓存 SHALL 支持普通 status line 派生当前 session 生效的 model label 与 reasoning effort，并 SHALL 保持在单个 `createApp()` 实例内隔离。普通 footer/status line render state 派生 SHALL 从该缓存读取，不得在每次 redraw 中同步读取用户级 LLM 配置或 session settings sidecar。

#### Scenario: 高频 footer redraw 不读取持久化配置
- **WHEN** spinner tick 或 streaming token render timer 触发普通 footer redraw
- **THEN** AppContext/RenderContext SHALL 从 `ModelContext` 的内存缓存派生 status line 模型状态
- **THEN** 本次 redraw SHALL NOT 因生成 model label 或 reasoning effort而读取或解析 `~/.echo/config.json` 或 session settings sidecar

#### Scenario: ModelContext 缓存保持实例隔离
- **WHEN** 测试或 CLI 创建多个 `createApp()` 实例
- **THEN** 每个实例 SHALL 拥有独立的 `ModelContext` session 模型状态缓存
- **THEN** 一个实例中通过 `/model`、`/effort` 或 composer tuning 更新的缓存 SHALL NOT 污染另一个实例

#### Scenario: 配置读取失败时 footer 保持稳定
- **WHEN** `ModelContext` 刷新模型目录或恢复 session settings 时无法读取或解析所需配置
- **THEN** `ModelContext` SHALL 保存可供 UI 使用的安全错误状态、回退状态或 unavailable 状态
- **THEN** 后续普通 footer redraw SHALL 使用该状态渲染稳定占位，而不是在 render path 抛出配置读取异常

### Requirement: 应用内模型配置写入刷新 ModelContext 缓存
系统 SHALL 在 `/model`、`/effort` 或 composer tuning 确认有效选择后立即刷新 `ModelContext` 的 session 选择缓存，并 SHALL 在 `/config` 成功写入用户级 LLM 配置后刷新模型目录和当前 profile 展示信息。Session settings sidecar 写入是尽力同步，失败 SHALL NOT 阻止缓存更新；全局配置刷新 SHALL NOT 在当前 session profile 仍有效时用新的 `llm.selectedModel` 替换它。

#### Scenario: /model 更新 session 后刷新缓存
- **WHEN** 用户通过 `/model` 成功保存当前 session 的新 model profile id
- **THEN** `ModelContext` SHALL 刷新当前 session 模型状态缓存并清除旧 effort override
- **THEN** 后续普通 render state SHALL 能从缓存读取新 model label 和其 profile 默认 effort
- **THEN** 用户级 `llm.selectedModel` SHALL 保持不变

#### Scenario: /effort 更新 session 后刷新缓存
- **WHEN** 用户通过 `/effort` 成功保存当前 session 的 reasoning effort override
- **THEN** `ModelContext` SHALL 刷新当前 session 模型状态缓存
- **THEN** 后续普通 render state SHALL 能从缓存读取新的有效 reasoning effort
- **THEN** model profile 的默认 `reasoning.effort` SHALL 保持不变

#### Scenario: /config 保存成功后保留有效 session 选择
- **WHEN** 用户通过 `/config` 成功保存 provider/model 配置草稿
- **AND** 当前 session model profile 在新配置中仍然有效
- **THEN** `ModelContext` SHALL 刷新 model catalog 和当前 profile 展示信息
- **THEN** 当前 session modelProfileId 和 reasoningEffortOverride SHALL 保持不变
- **THEN** 新的全局 `llm.selectedModel` SHALL 只作为后续新 session 的默认值

#### Scenario: /config 删除当前 session profile
- **WHEN** `/config` 保存后当前 session model profile 不再存在
- **THEN** `ModelContext` SHALL 回退新的有效全局默认 profile并清除旧 effort override
- **THEN** 系统 SHALL 清空旧 context usage，并在后续同步机会尽力更新 session settings

#### Scenario: 写入失败仍更新缓存
- **WHEN** `/model`、`/effort` 或 composer tuning 尝试保存当前 session settings但写入失败
- **THEN** `ModelContext` SHALL 用用户确认的选择或 effort 更新缓存
- **THEN** UI SHALL 展示新的有效模型状态，后续当前进程内请求 SHALL 使用它

### Requirement: AppContext 提供派生上下文与基础状态操作
`AppContext` SHALL 统一提供 app 内部复用的派生上下文、语义子 context 和基础状态操作，例如 cwd/banner/render state 生成、`/model` 信息读取与脱敏、session 持久化/恢复和 transcript 清空。command runtime SHALL 通过 handler 的具体依赖获取业务数据，而不是通过单一聚合 command context 获取所有 handler 可能需要的数据。

#### Scenario: AppContext 为 handler 注册提供最小语义依赖
- **WHEN** app 装配默认 slash command handlers
- **THEN** 装配逻辑 SHALL 从 `AppContext` 取得具体 handler 需要的子 context 或读取能力
- **THEN** handler SHALL 只接收自身实际需要的子 context 或纯配置，而不是完整 `AppContext` 或统一的大 command context

#### Scenario: AppContext 不生成 slash 大上下文
- **WHEN** command runtime 启动 slash handler 或向活跃 command session 分发事件
- **THEN** command runtime SHALL NOT 要求 `AppContext` 生成包含所有命令业务字段的统一 slash 可读上下文
- **THEN** `modelCommandInfo`、可恢复 session metadata 等命令专用读取数据 SHALL 由对应 handler 通过构造期注入的子 context 获取

#### Scenario: AppContext 处理 session 持久化和恢复的基础操作
- **WHEN** app 需要保存当前 transcript session、加载既有 session 或清空当前 transcript
- **THEN** 相关基础状态操作 SHALL 由 `AppContext` 或其 transcript/session 子 context 提供统一入口
- **THEN** 行为 SHALL 与 transcript persistence 契约一致

#### Scenario: createApp 不提供测试专用状态快照接口
- **WHEN** 测试验证 app 状态行为
- **THEN** `createApp()` SHALL NOT 暴露仅供测试使用的全量运行时状态快照接口
- **THEN** 状态相关验证 SHALL 通过公开行为观测点或 `AppContext` 单元测试完成

#### Scenario: AppContext 门面语义稳定
- **WHEN** `AppContext` 与五个语义子 context 管理 app 状态
- **THEN** cwd / nodeVersion 读取、banner context 生成、render state 生成、input history 浏览、transcript 追加与恢复、pending 状态切换和 assistant turn 完成/失败处理 SHALL 保持稳定
- **THEN** 类型约束 SHALL NOT 新增全局状态、重复状态副本或改变门面方法的公开 contract

### Requirement: AppContext 持有 transient context usage
AppContext SHALL 持有最近一次真实 provider context usage 作为当前进程内 transient state。该状态 SHALL 参与 render state 派生，但 SHALL NOT 写入 transcript、persisted session、input history 或用户配置。

#### Scenario: 设置 context usage
- **WHEN** app 层收到 agent callback 上报的真实 context usage
- **THEN** AppContext SHALL 保存 used tokens、context window 和 usage source
- **THEN** 后续 render state SHALL 能把该 usage 传递给 status line

#### Scenario: context usage 不持久化
- **WHEN** transcript records 被保存到 session
- **THEN** context usage SHALL NOT 被写入 transcript record
- **THEN** context usage SHALL NOT 被写入 persisted session 的 compaction metadata 或其他字段

#### Scenario: 模型切换清空旧 usage
- **WHEN** 用户通过 `/model` 成功切换当前模型 profile
- **THEN** AppContext SHALL 清空已有 context usage
- **THEN** status line SHALL 在下一次真实 provider usage 到达前不显示旧模型的 context usage

#### Scenario: 清空 transcript 清空 usage
- **WHEN** 用户通过 `/clear` 清空当前 transcript
- **THEN** AppContext SHALL 清空已有 context usage

#### Scenario: 恢复 session 清空 usage
- **WHEN** 用户通过 `/resume` 恢复历史 transcript session
- **THEN** AppContext SHALL 清空已有 context usage
- **THEN** 恢复后的 status line SHALL NOT 显示恢复前进程内的旧 usage

#### Scenario: 新 turn 之前保留最近真实 usage
- **WHEN** 用户开始新的普通 assistant turn
- **AND** 新 provider usage 尚未返回
- **THEN** AppContext MAY 保留并显示上一轮最近一次真实 usage
- **THEN** 一旦新 provider usage 返回，AppContext SHALL 更新为新的 usage

### Requirement: 运行期可切换的会话工作目录
每个标签的 `AppContext` SHALL 对外提供该标签工作目录的切换事务，使会话工作目录在 `createApp` 之后仍可变更。切换事务 SHALL 只作用于当前标签：解析并校验目标目录、迁移该标签当前会话的持久化状态、切换该标签的工作目录、按新目录重建该标签的会话关联状态与界面。事务在迁移提交点之前失败时 SHALL NOT 让该标签的工作目录切换生效。切换 SHALL NOT 改变其他标签的工作目录、会话、运行中请求或后台任务；系统 SHALL NOT 通过进程级 `process.chdir` 表达标签工作目录。`AppContext` 及其派生的 cwd 消费者 SHALL 在切换后读取到新目录；启动期创建且语义上属于进程的诊断上下文（例如调试日志归属）与更新流程 MAY 保持启动目录不变。

#### Scenario: 切换后派生状态跟随
- **GIVEN** 一个标签的 `AppContext` 已执行一次成功的工作目录切换
- **WHEN** 该标签任意按 cwd 派生的消费者下一次读取工作目录
- **THEN** 该消费者 SHALL 得到新目录
- **THEN** 该标签依赖切换前目录的会话关联状态 SHALL 已按新目录重建

#### Scenario: 其他标签不受影响
- **WHEN** 标签 A 成功切换工作目录
- **THEN** 标签 B 的工作目录、会话指针、运行中请求与后台任务 SHALL 保持不变
- **THEN** 标签 B 的 `AppContext` SHALL 继续返回原工作目录

#### Scenario: 迁移失败不切换目录
- **WHEN** 切换事务在持久化迁移阶段失败
- **THEN** 该标签 `AppContext` 报告的当前工作目录 SHALL 保持切换前的值
- **THEN** 该标签的当前会话与其持久化状态 SHALL 保持可继续使用
- **THEN** 其他标签 SHALL 不受影响

#### Scenario: 切换后清理瞬时上下文状态
- **WHEN** 切换事务成功
- **THEN** 该标签依赖旧目录的 transient provider context usage SHALL 被清空
- **THEN** 在完成新目录下的真实 provider request 前，该标签的状态行与 `/context` SHALL NOT 展示旧目录的 usage

### Requirement: 切换事务可复用会话恢复路径
工作目录切换事务 SHALL 在切换目录后复用既有的会话恢复路径重建 transcript、change history、model/effort 与工具授权，而不是另建一条只更新指针的快捷路径。恢复路径 SHALL 在切换后的目录中解析 sidecar 位置。

#### Scenario: 切换后模型与授权从新目录恢复
- **GIVEN** 会话的 model/effort 与工具授权 sidecar 已随会话迁移到目标目录
- **WHEN** 切换事务完成
- **THEN** 当前 model/effort SHALL 来自目标目录中的 settings sidecar
- **THEN** 会话级工具授权 SHALL 来自目标目录中的 approvals sidecar

#### Scenario: 切换后整屏重建
- **WHEN** 切换事务成功
- **THEN** 系统 SHALL 执行一次整屏重建，使 banner 目录段与 transcript 按新目录呈现

