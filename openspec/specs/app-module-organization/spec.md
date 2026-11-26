# app-module-organization Specification

## Purpose
定义 `src/app/` 的粗粒度目录组织和 `main.ts` 拆分边界，确保 app 主流程更清晰，同时避免过度拆分和行为变化。
## Requirements
### Requirement: App 主流程保持粗粒度清晰
系统 SHALL 将 `src/app/main.ts` 保持为 app 的生产装配与主流程入口，并通过独立的粗粒度 assistant turn runner、composer submission controller 和 input event controller 降低其复杂度。系统 MUST NOT 为了降低行数而把 render 协调、surface 状态、shell execution、MCP/config lifecycle 或退出清理拆成大量细碎文件。

#### Scenario: main 保留生产装配与跨流程生命周期
- **WHEN** 开发者阅读 `src/app/main.ts`
- **THEN** 文件 SHALL 继续展示 terminal、renderer、AppContext、command runtime、tool/user state context、MCP manager、agent runtime 和两个 controller 的生产装配关系
- **THEN** 文件 SHALL 保留 render/append、MCP bootstrap、config watcher、shell execution、assistant interruption、resize、start 和退出清理

#### Scenario: assistant turn 生命周期独立
- **WHEN** 普通用户消息需要驱动一次 agent 响应
- **THEN** assistant turn 的 `runAgent` callback 翻译、streaming pending、tool call/result、complete、abort/error 收尾 SHALL 位于独立的粗粒度 `assistant-turn-runner.ts` 模块
- **THEN** 该模块 SHALL 作为 `main.ts` 的同级 app 模块保留在 `src/app/` 根下，不为单个文件单独创建 lifecycle 目录
- **THEN** composer submission controller SHALL 只准备最终 assistant submission，并通过 main 装配的真实运行边界调用该 runner

#### Scenario: composer 提交状态机独立
- **WHEN** 用户提交 live composer 或系统自动处理 pending message
- **THEN** composer 消费、输入历史、pending enqueue/claim/dispatch、command/skill/shell/file mention/reference 路由 SHALL 由一个粗粒度 submission controller 协调
- **THEN** `main.ts` SHALL NOT 重复实现同一套提交状态机

### Requirement: 输入事件优先级独立
系统 SHALL 将 stdin chunk 的 key parser 状态、终端协议事件消费、active input consumer 优先级、composer 编辑、快捷键和 Esc/Submit/Exit 路由保留在一个粗粒度 input event controller 协调边界内。controller SHALL 通过共享 `ActiveInputResolver` 获取当前有效消费者；该 resolver 的有序注册表 SHALL 成为输入优先级与高优先级 footer surface 选择的唯一事实来源。`main.ts` SHALL 只注册 controller 的稳定输入入口并从该共享解析边界取得 footer surface 投影，SHALL NOT 重复维护具体 modal 的优先级分支。

#### Scenario: 输入与渲染使用同一优先级来源
- **WHEN** user question、tool approval、file picker 或 auto update 中有一个或多个处于活跃状态
- **THEN** input event controller SHALL 使用 resolver 返回的最高优先级消费者处理输入
- **THEN** `main.ts` SHALL 从同一 resolver 结果选择对应的高优先级 footer surface
- **THEN** 系统 SHALL NOT 在两处分别枚举这些具体 modal 的顺序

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

### Requirement: 两个 controller 保持现有交互语义
系统 SHALL 将 submission 和 input event 逻辑提取为结构性重构，不得改变 transcript record 顺序、response lock、pending message、file mention、conversation reference、command、shell、surface 优先级、按键解析或 interruption 语义。

#### Scenario: pending submission 行为保持
- **WHEN** active assistant turn 期间排队的消息在 turn 完成、失败或中断后自动处理
- **THEN** submission controller SHALL 保持现有单槽、一次 claim、输入历史只记录一次和后来 composer 草稿隔离语义
- **THEN** queued file mention 和 slash command SHALL 继续复用普通提交路由

#### Scenario: 输入 surface 优先级保持
- **WHEN** user question、tool approval、file picker、command session、reference preparation 或本地 info surface 处于活跃状态
- **THEN** input event controller SHALL 按重构前的既有顺序让高优先级状态消费事件
- **THEN** 低优先级 composer、Esc interruption 或 Submit 路由 SHALL NOT 提前消费该事件

#### Scenario: Esc 顺序保持
- **WHEN** 普通输入层收到 Esc
- **THEN** 系统 SHALL 继续按 pending message、conversation reference、active shell command、active assistant turn 的顺序尝试处理
- **THEN** 每个成功处理者 SHALL 阻止后续低优先级动作执行

