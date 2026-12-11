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
- **THEN** 共享的工具审批、用户问题、文件选择、启动更新及子 Agent 会话窗口控制器 SHALL 位于 `src/app/ui-controller/`；仅 fullscreen 使用的 status line 浮层 SHALL 位于 `src/app/fullscreen/ui-controller/`
- **THEN** `AppContext` SHALL NOT 导入具体提示面板类；其对审批状态的需求 SHALL 以结构化窄端口表达
- **THEN** 这些模块 SHALL 通过仓库级 TypeScript 编译管线输出 CommonJS JavaScript 到 `dist/`
