## MODIFIED Requirements

### Requirement: App 内部文件按少量职责子目录归类
系统 SHALL 将 `src/app/` 内部模块按少量自然职责子目录组织，目录划分 SHALL 表达真实职责和消费范围，并保持文件数量克制。两种 TUI 模式共享的 UI 控制器与共同协议 SHALL 位于 `src/app/ui-controller/`；仅 fullscreen 使用的会话浮层与通知控制器 SHALL 位于 `src/app/fullscreen/ui-controller/`；标签栏与标签浮层控制器 SHALL 继续位于 `src/app/fullscreen/tabs/`。目录归属 SHALL NOT 取决于控制器是否接管键盘，模式专属实现 SHALL NOT 迁入共享目录或要求其它模式补空实现。

#### Scenario: state contexts 归类
- **WHEN** 开发者查找 AppContext、ComposerContext、TranscriptContext、TurnContext、RenderContext、ModelContext 或 slash suggestion 等 app 状态模块
- **THEN** 这些模块 SHALL 位于 app 内部 state 子目录
- **THEN** state 子目录 SHALL NOT 存放独占键盘、投影视图或持有挂起请求的 UI 控制器

#### Scenario: command runtime 归类
- **WHEN** 开发者查找 app 内部 command host 或 command runtime
- **THEN** 这些模块 SHALL 位于 app 内部 command 子目录或等价的粗粒度命令运行目录
- **THEN** 它们 SHALL 与 `src/commands/` 的具体 slash command handlers 以及 UI 控制器保持职责区分

#### Scenario: 共享 UI 控制器归类
- **WHEN** 开发者查找共同 UI 控制器契约、工具审批、用户问题、文件选择、启动更新或子 Agent 会话窗口
- **THEN** 契约 SHALL 位于 `src/app/ui-controller/ui-controller.ts`，这些共享控制器 SHALL 位于 `src/app/ui-controller/`
- **THEN** 系统 SHALL NOT 为每个共享控制器单独创建子目录

#### Scenario: 子 Agent 窗口按共同控制器归类
- **WHEN** 开发者查找两种模式共享的子 Agent 窗口控制器
- **THEN** 该控制器 SHALL 位于 `src/app/ui-controller/subagent-view-controller.ts` 并直接满足共同 UI 控制器契约
- **THEN** 两种模式 SHALL 复用同一控制器实现，SHALL NOT 复制其窗口状态或记录缓存

#### Scenario: fullscreen UI 控制器归类
- **WHEN** 开发者查找 fullscreen 状态栏菜单、context 用量卡、会话选择器或瞬时通知
- **THEN** 这些控制器 SHALL 位于 `src/app/fullscreen/ui-controller/`，并 SHALL 直接遵循共享 UI 控制器契约
- **THEN** 通知 SHALL NOT 因不接管键盘而被排除到 fullscreen 目录根部
- **THEN** inline SHALL NOT 被要求装配这些 fullscreen 专属控制器

#### Scenario: 标签栏控制器保持领域归属
- **WHEN** 开发者查找负责标签条带、标签列表和关闭确认的控制器
- **THEN** 该控制器 SHALL 留在 `src/app/fullscreen/tabs/` 并直接满足共同 UI 控制器契约
- **THEN** 标签条带与标签浮层 SHALL 保持共享的应用级 owner 和处理器

#### Scenario: 项目约定随重组更新
- **WHEN** UI 控制器目录及契约迁移完成
- **THEN** `AGENTS.md` 与架构文档 SHALL 描述新的共享、fullscreen 和标签目录边界
- **THEN** 系统 SHALL NOT 再把 `app/modal/`、`fullscreen/modal/` 或 fullscreen 根目录中的通知控制器作为当前归属约定

### Requirement: App 主流程保持粗粒度清晰

系统 SHALL 将 `src/app/main.ts` 保持为进程入口：它 SHALL 只做一次有效渲染模式判定并据此分派到对应的 app 外壳，SHALL NOT 再自行装配终端、renderer、AppContext、命令运行时或任何模式专属交互。生产装配 SHALL 由两个粗粒度外壳承担：inline 外壳负责单标签就地追加，fullscreen 外壳负责多标签整帧绘制。系统 MUST NOT 为了降低行数而把 render 协调、surface 状态、shell execution、MCP/config lifecycle 或退出清理拆成大量细碎文件。

#### Scenario: main 只做模式分派

- **WHEN** 开发者阅读 `src/app/main.ts`
- **THEN** 文件 SHALL 展示生效渲染模式的判定与其到两个外壳之一的分派
- **THEN** 文件 SHALL NOT 包含 terminal 初始化、renderer 构造、AppContext 构造或模式专属控制器装配
- **THEN** 分派 SHALL 发生在终端初始化之前，使每个外壳都能按自己的模式初始化终端

#### Scenario: 外壳承担生产装配与跨流程生命周期

- **WHEN** 有效模式为 `inline` 或 `fullscreen`
- **THEN** 对应外壳 SHALL 展示 terminal、renderer、AppContext、command runtime、MCP manager、agent runtime 与该模式专属交互的生产装配关系
- **THEN** 外壳 SHALL 保留 render/append、MCP bootstrap、config watcher、shell execution、assistant interruption、resize、start 与退出清理
- **THEN** 两个外壳各自的装配 SHALL 收敛在该模式目录下的同一个 `app.ts` 内，SHALL NOT 为单个流程再拆出新的目录层级
- **THEN** 允许按渲染模式建立目录（`src/app/inline/`、`src/app/fullscreen/`），但该目录 SHALL 只收纳仅被这一个模式引用的模块；两种模式共用的模块 SHALL 位于 `src/app/` 根或模式无关的职责子目录，SHALL NOT 放入模式专属目录

#### Scenario: assistant turn 生命周期独立

- **WHEN** 普通用户消息需要驱动一次 agent 响应
- **THEN** assistant turn 的 `runAgent` callback 翻译、streaming pending、tool call/result、complete、abort/error 收尾 SHALL 位于独立的粗粒度 `assistant-turn-runner.ts` 模块
- **THEN** 该模块 SHALL 作为 app 模块保留在 `src/app/` 根下，不为单个文件单独创建 lifecycle 目录
- **THEN** composer submission controller SHALL 只准备最终 assistant submission，并通过外壳装配的真实运行边界调用该 runner

#### Scenario: composer 提交状态机独立

- **WHEN** 用户提交 live composer 或系统自动处理 pending message
- **THEN** composer 消费、输入历史、pending enqueue/claim/dispatch、command/skill/shell/file mention/reference 路由 SHALL 由一个粗粒度 submission controller 协调
- **THEN** 任意外壳 SHALL NOT 重复实现同一套提交状态机
