## MODIFIED Requirements

### Requirement: 实例级 AppContext 状态容器
系统 SHALL 提供一个实例级 `AppContext` 组合根，用于组合单个 `createApp()` 实例的语义子 context、上下文派生和基础状态操作。该组合根 SHALL 为每次 `createApp()` 调用单独创建，而不是作为模块级全局单例复用。

#### Scenario: 每个 createApp 调用创建独立 AppContext 实例
- **WHEN** 测试或 CLI 分别通过 `createApp(runAgent, ...)` 或 CLI 入口创建多个 app 实例
- **THEN** 每个 app SHALL 拥有独立的 `AppContext` 实例
- **THEN** 一个实例中的 composer、transcript、session、pending、spinner 和输入历史状态 SHALL NOT 污染另一个实例

#### Scenario: AppContext 组合语义子 context
- **WHEN** app 进入交互流程
- **THEN** `AppContext` SHALL 组合与 composer、transcript/session、model 信息、assistant turn/pending 和 render/banner 相关的语义子 context 或等价职责边界
- **THEN** composer、transcript records、session 指针、response lock、pending preview、spinner 状态、输入历史和 render columns 等长期状态 SHALL 由对应语义子 context 持有，而不是由 `AppContext` 重复保存
- **THEN** `main.ts` SHALL 只面对单个 `AppContext` 组合根，不应拆箱并长期持有各个子 context 局部变量

#### Scenario: AppContext 模块路径
- **WHEN** `AppContext` 与相关 app 模块参与运行源码构建
- **THEN** `AppContext`、`ComposerContext`、`ModelContext`、`RenderContext`、`TranscriptContext`、`TurnContext`、slash suggestion context 等渲染快照实现的源码路径 SHALL 位于 `src/app/state/`
- **THEN** 工具审批、用户问题、文件选择、启动更新与 status line 浮层这类独占键盘的提示面板 SHALL 位于 `src/app/modal/`
- **THEN** `AppContext` SHALL NOT 导入具体提示面板类；其对审批状态的需求 SHALL 以结构化窄端口表达
- **THEN** 这些模块 SHALL 通过仓库级 TypeScript 编译管线输出 CommonJS JavaScript 到 `dist/`
