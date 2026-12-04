## MODIFIED Requirements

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
- **THEN** 工具审批、用户问题、文件选择、启动更新与 status line 浮层这类独占键盘的提示面板 SHALL 位于 `src/app/modal/`
- **THEN** `AppContext` SHALL NOT 导入具体提示面板类；其对审批状态的需求 SHALL 以结构化窄端口表达
- **THEN** 这些模块 SHALL 通过仓库级 TypeScript 编译管线输出 CommonJS JavaScript 到 `dist/`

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
