## MODIFIED Requirements

### Requirement: App 内部文件按少量职责子目录归类
系统 SHALL 将 `src/app/` 内部模块按少量自然职责子目录组织，而不是继续平铺所有 app 运行文件。目录划分 MUST 表达真实职责边界，并保持文件数量克制。

#### Scenario: state contexts 归类
- **WHEN** 开发者查找 AppContext、ComposerContext、TranscriptContext、TurnContext、RenderContext、ModelContext、slash suggestion 这类渲染快照或跨 context 事务实现
- **THEN** 这些 app 状态模块 SHALL 位于 app 内部 state 子目录中
- **THEN** state 子目录 SHALL NOT 存放独占键盘、投影 surface 或持有挂起请求的交互控制器

#### Scenario: command runtime 归类
- **WHEN** 开发者查找 app 内部 command host 或 command runtime
- **THEN** 这些模块 SHALL 位于 app 内部 command 子目录或等价粗粒度命令运行目录中
- **THEN** 它们 SHALL 与仓库顶层 `src/commands/` 的具体 slash command handlers 保持职责区分

#### Scenario: 阻塞式提示面板归类
- **WHEN** 开发者查找工具审批、用户问题、文件选择、启动更新或 status line 浮层这类独占键盘的交互实现
- **THEN** 这些模块 SHALL 位于 app 内部 modal 子目录中
- **THEN** 它们 SHALL 以提示面板或控制器的命名表达"有挂起请求、独占输入"的身份，SHALL NOT 继续使用状态 context 命名
- **THEN** 系统 SHALL NOT 为每个面板单独创建子目录

### Requirement: 重组不改变交互行为
系统 SHALL 在拆分 `main.ts`、迁移 app 文件路径和统一输入端口后保持现有 TUI 行为不变。重组 SHALL 是结构性重构，不得改变 transcript record 追加顺序、response lock、surface 优先级、shell 命令记录、MCP diagnostic 展示或响应中断语义。

#### Scenario: surface 优先级保持
- **WHEN** user question、tool approval、MCP diagnostic 或 command runtime surface 同时可能影响 footer
- **THEN** 渲染选择 SHALL 保持既有优先级：user question 优先于 tool approval，tool approval 优先于 MCP diagnostic，MCP diagnostic 优先于 command runtime

#### Scenario: 响应生命周期保持
- **WHEN** agent 产生 thinking、streaming token、reasoning summary、assistant segment、tool call、tool result、complete、abort 或 error
- **THEN** app SHALL 维持既有 pending preview、spinner、transcript append、partial commit 和 response lock 释放语义

#### Scenario: shell mode 保持
- **WHEN** app 处于 shell interaction mode 且用户提交非 slash command 文本
- **THEN** app SHALL 继续将文本作为本地 bash 命令执行并记录 shell transcript
- **THEN** Esc 中断 shell 进程的行为 SHALL 保持不变
