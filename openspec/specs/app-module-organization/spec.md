# app-module-organization Specification

## Purpose
定义 `src/app/` 的粗粒度目录组织和 `main.ts` 拆分边界，确保 app 主流程更清晰，同时避免过度拆分和行为变化。
## Requirements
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

### Requirement: 输入事件优先级独立
系统 SHALL 将 stdin chunk 的 key parser 状态、终端协议事件消费、active input consumer 优先级、composer 编辑、快捷键和 Esc/Submit/Exit 路由保留在一个粗粒度 input event controller 协调边界内。controller SHALL 通过共享 `ActiveInputResolver` 获取当前有效消费者；该 resolver 的有序注册表 SHALL 成为输入优先级与高优先级 footer surface 选择的唯一事实来源。`main.ts` SHALL 只注册 controller 的稳定输入入口并从该共享解析边界取得 footer surface 投影，SHALL NOT 重复维护具体 modal 的优先级分支。

#### Scenario: 输入与渲染使用同一优先级来源
- **WHEN** user question、tool approval、file picker 或 auto update 中有一个或多个处于活跃状态
- **THEN** input event controller SHALL 使用 resolver 返回的最高优先级消费者处理输入
- **THEN** `main.ts` SHALL 从同一 resolver 结果选择对应的高优先级 footer surface
- **THEN** 系统 SHALL NOT 在两处分别枚举这些具体 modal 的顺序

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

### Requirement: 两种渲染模式各自拥有独立装配外壳

TUI SHALL 在启动时按有效渲染模式选择唯一一个 app 外壳。两个外壳 SHALL 各自装配终端初始化、renderer、渲染协调器、输入控制器与退出收尾，SHALL NOT 通过一个共享的模式能力接口互相约束。任意外壳新增或修改自身能力时，SHALL NOT 要求另一个外壳同步改动类型、补齐字段或提供空实现。装配层允许出现重复代码，但重复 SHALL 限于装配顺序与进程级广播，SHALL NOT 扩展到会话领域逻辑。

#### Scenario: fullscreen 扩展不波及 inline

- **WHEN** 开发者给 fullscreen 外壳增加一个新的模式专属能力（例如新的浮层消费者或新的指针 owner）
- **THEN** 该改动 SHALL 只落在 fullscreen 外壳及其专属模块
- **THEN** inline 外壳 SHALL NOT 需要新增类型成员、可选字段或占位实现
- **THEN** `npm run typecheck` SHALL 在未修改 inline 的情况下通过

#### Scenario: inline 扩展不波及 fullscreen

- **WHEN** 开发者调整 inline 的 footer 预算或收尾换行策略
- **THEN** 该改动 SHALL 只落在 inline 外壳及其专属模块
- **THEN** fullscreen 的绘制预算、命令表与退出行为 SHALL 保持不变

#### Scenario: 非交互式终端仍然分派到 inline

- **WHEN** `ui.renderMode` 为 `fullscreen` 但 stdin 或 stdout 任一不是 TTY
- **THEN** 有效渲染模式 SHALL 判定为 `inline`，并分派到 inline 外壳
- **THEN** 系统 SHALL NOT 进入 alternate screen，也 SHALL NOT 装配 fullscreen 专属交互

#### Scenario: 启动后不重建外壳

- **WHEN** 用户在运行中把 `ui.renderMode` 改为另一个值并保存
- **THEN** 当前进程 SHALL 继续使用启动时选定的外壳
- **THEN** 系统 SHALL NOT 在进程内构造第二个外壳或迁移现有会话状态

### Requirement: 会话运行时保持唯一且模式中立

系统 SHALL 只保留一份会话运行时装配，供两个外壳共同使用。会话运行时 SHALL NOT 接收渲染模式标识，SHALL NOT 自行创建任一模式专属的 UI 装配，也 SHALL NOT 按渲染模式分支。外壳 SHALL 通过一个 UI 装配端口（`ui: (ports: UiPorts) => UiComponents`）向会话运行时交出绘制入口、呈现与命令能力、瞬时通知与输入指针扩展；装配结果 SHALL 在装配期一次性交出，SHALL NOT 被当作运行时的一层；这些能力 SHALL 按用途分组（绘制入口 / 呈现与命令 / 通知 / 交互），SHALL NOT 合并成一个什么都装的会话视图端口，也 SHALL NOT 让 render 层的模块名或类型名承载「会话」这一 app 层概念。该后端没有的能力（浮层通知出口、会话选区、专属指针处理、通知计时、持续动作）SHALL 以「端口不存在」表达，会话运行时不调用它，SHALL NOT 要求任一后端提供空实现；运行时也 SHALL NOT 判定模式后降级。

两个外壳 SHALL NOT 各自复制会话运行时，包括但不限于 agent turn 生命周期、工具审批、用户提问、文件选择、shell 执行、通知队列与后台任务收尾。

#### Scenario: 会话运行时无模式参数

- **WHEN** 开发者查看会话运行时的装配签名
- **THEN** 该签名 SHALL NOT 包含渲染模式标识或任何等价的后端判别参数
- **THEN** 该模块 SHALL NOT 导入任一模式的 UI 装配入口

#### Scenario: 注入按用途分组

- **WHEN** 开发者查看会话运行时的注入签名
- **THEN** 绘制入口 SHALL 是一个只含绘制推进方法的协调器契约，由两种模式的协调器共同实现
- **THEN** 呈现与命令、瞬时通知、输入与指针扩展 SHALL 各自成组，SHALL NOT 与绘制入口混进同一个类型
- **THEN** 该后端没有的能力 SHALL 以「该组或该成员不存在」表达

#### Scenario: render 层不承载 app 层概念

- **WHEN** 开发者阅读 `src/render/` 或 `src/render-fullscreen/` 的模块名与类型名
- **THEN** 它们 SHALL 以「帧」为结构单位（布局、差分、屏幕、绘制器）
- **THEN** 它们 SHALL NOT 把「会话」作为自己的结构单位；会话身份只作为数据字段出现在渲染内容里
- **THEN** 「一个会话对应一个渲染器」「哪个标签处于活动状态」SHALL 只由 app 层表达
- **THEN** 帧内容状态 SHALL 是该后端渲染器的私有字段；只有当一段算法能脱离协作对象单独验证时，才允许它为它单独立文件

#### Scenario: 外壳注入替代内部判定

- **WHEN** 会话运行时需要绘制一帧、推导 surface 可用高度或决定退出时的收尾显示
- **THEN** 这些行为 SHALL 来自外壳注入的端口
- **THEN** 同一个会话运行时 SHALL 能由意图不同的注入方驱动，而不修改自身代码

#### Scenario: 缺失能力以端口不存在表达

- **WHEN** 某个后端没有会话选区、浮层通知出口或专属指针处理
- **THEN** 对应端口 SHALL 为 `undefined`，会话运行时 SHALL NOT 调用它
- **THEN** 会话运行时 SHALL NOT 要求该后端提供 `() => false` / `() => {}` 之类的占位实现
- **THEN** 「退出后不再写终端」这类判定 SHALL 留在外壳自己的绘制实现里，运行时 SHALL NOT 叠加第二层守卫

#### Scenario: 禁止复制会话领域逻辑

- **WHEN** 两个外壳同时存在
- **THEN** 会话领域的实现 SHALL 只有一份
- **THEN** 修复会话领域缺陷 SHALL 只需要修改一个位置

### Requirement: 后端专属契约互不共享

两种渲染模式 SHALL 各自拥有自己的 renderer 契约、渲染协调器输入与渲染状态类型。fullscreen 专属的渲染状态字段（标签栏、标签浮层、hover 身份、鼠标交互开关）SHALL NOT 出现在 inline 的渲染状态类型上，SHALL 由 fullscreen 渲染状态类型单独表达。共享部分 SHALL 限于真正与后端无关的投影：composer、pending、主题、宽度与行数、命令 surface 投影与会话记录。inline 的绘制入口 SHALL 只描述 footer 自身的命中区域，SHALL NOT 出现屏幕绝对坐标、整帧几何或「本帧不可见」的空帧语义。

#### Scenario: fullscreen 新增渲染字段不污染 inline

- **WHEN** fullscreen 渲染状态新增一个只对该后端有意义的字段
- **THEN** 该字段 SHALL 只出现在 fullscreen 的渲染状态类型上
- **THEN** inline 的渲染状态类型与 inline 渲染路径 SHALL 保持不变

#### Scenario: 两种后端的绘制契约互不引用

- **WHEN** 开发者修改 fullscreen 的绘制入口签名或返回值语义
- **THEN** 该改动 SHALL 只落在 fullscreen 的 contract 与实现上
- **THEN** inline 的绘制契约 SHALL 保持不变，且 SHALL NOT 允许「本帧不可见」的 null
- **THEN** 两者共用的部分 SHALL 只限于会话投影每帧都要做的驻留边界同步

#### Scenario: inline 只发布 footer 自身的命中区域

- **WHEN** inline 外壳完成一次绘制
- **THEN** 其绘制入口 SHALL 每次调用都写出内容并返回一个 footer 帧，SHALL NOT 返回空帧
- **THEN** 该帧的区域 SHALL 只覆盖 footer 内的 command/composer 候选，坐标空间为 footer 相对
- **THEN** inline 路径 SHALL NOT 出现整帧几何、标签栏区域、会话视口区域或 hover 身份
- **THEN** 关闭 `ui.mouseInteractionEnabled` 时 inline 的 footer 命中区域照常消失，鼠标语义 SHALL 与拆分前一致

#### Scenario: 共享投影仍来自同一来源

- **WHEN** 两种模式投影同一个会话的同一条记录
- **THEN** 会话记录、composer 与 pending 的投影 SHALL 仍来自同一份共享实现
- **THEN** 差异 SHALL 只出现在各自的后端外壳与专属渲染层

