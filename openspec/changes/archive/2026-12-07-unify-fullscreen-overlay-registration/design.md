## Context

引入共同协议之前，共享的工具审批、用户提问、文件选择与启动更新通过 `ModalPromptPort` 和 `withModal` 接入共享输入链；fullscreen 的模型/effort、context、会话选择器以及通知和标签浮层又走独立的登记或装配路径。各控制器原本已有状态与业务行为，但它们没有直接遵循共同的 UI 控制器契约。`renderFrameOverlay` 已统一 fullscreen 的浮层帧合成，因此只把现有接线再包装为登记项并未统一控制器。

此前在工作区实现的第一版 fullscreen 登记方案已被共同控制器协议替代；共享提示、fullscreen 浮层和通知改进已有实现与自动化验证。追加子 Agent 会话窗口范围时，它仍由输入适配对象转发，且控制器直接调用索引 renderer、按宽度和主题生成文本并改写通用渲染状态。此前的验证不代表追加范围已经完成。

## Goals / Non-Goals

**Goals:**

- 让两种模式共享的提示与子 Agent 窗口控制器，以及 fullscreen 的会话浮层、通知和标签浮层控制器，直接遵循同一 UI 控制器协议。
- 让控制器直接接入现有输入仲裁、指针与绘制投影，不为每个控制器创建第二个登记项或逐层转发对象。
- 保留应用级、会话级和各标签生命周期，保持键盘优先级、指针语义、surface 与 overlay 的不同投影路径。
- 保留通知点击、实际可见时间、会话归属隔离、inline 回退及 headless 语义。
- 将子 Agent 窗口的状态、语义视图、会话投影与实际渲染分开，保留正文 owner 与输入赢家独立、历史缓存、既有交互和两种后端的呈现。

**Non-Goals:**

- 不引入全局 UI 管理器、动态插件注册中心、浮层栈、第二套输入解析或鼠标路由。
- 不把 command handlers、command session 或其它未列入范围的输入消费者迁入共同控制器协议；不把审批、提问或文件选择转换成 fullscreen popover。
- 不强制所有控制器使用共同的请求/取消结果、键盘 handler、指针能力、定时器或虚假的 `open`/`close` 生命周期。
- 不改变默认鼠标配置、通知单槽与等级时长、配置/会话持久化格式，也不为 inline 或 `--once` 创建 fullscreen 控制器占位实例。

## Decisions

### 1. 控制器本身实现共同契约

在 `src/app/ui-controller/ui-controller.ts` 定义模式无关的结构化 `UiController` 协议：控制器直接提供稳定身份和当前视图快照；键盘接管、按键、语义点击与滚轮等按能力单独描述。共享审批、提问、文件选择、自动更新、子 Agent 会话窗口，fullscreen 三类会话菜单、瞬时通知和标签栏控制器均直接满足该协议；标签栏现有工厂返回的对象可直接满足协议，不强制将工厂改为 class。

共同协议采用与 `CommandHandler` 相同的类型契约思路，不为了形式统一添加不复用行为的抽象基类。键盘消费者额外提供真实的活跃判定与按键处理；通知不提供键盘能力。四个共享阻塞式提示直接声明既有 `isModal`（或等价的阻塞式 surface 分类）语义；fullscreen 会话浮层及通知不因可接收键盘或具有视图而获得该标记。resolver 继续使用这一独立分类决定静态 modal 重绘门控与状态栏操作等既有行为。控制器的视图候选存在、键盘接管、modal 分类、实际已绘制和可点击是独立事实，不能由同一个布尔值推断。请求队列、开关、选项、焦点、通知实例和剩余时长仍只由所属控制器保存。

视图通过统一入口暴露为纯数据，区分既有 `CommandSurface`、子 Agent 会话窗口快照、fullscreen 会话浮层快照和标签浮层快照；各自的内容类型与渲染语义保持独立。标签栏控制器的共同视图入口专指标签浮层；标签条带快照仍由外壳按现有 `TabFrame` 路径组装，可按需读取控制器的亮带状态以及标签、hover 事实，不产生第二份标签状态。相同一帧的布局和命中区域使用同一份选中快照；渲染层不持有 controller 或回调。可用泛型或判别联合表达不同快照，但不能让 inline renderer 依赖 fullscreen 几何、字段或具体实现。新增 fullscreen 控制器不应要求 inline 补字段或空实现。

旧 `ModalPromptPort` 的 UI 接入职责由共同契约及其键盘能力取代；领域调用方仍可使用真实所需的窄类型。移除逐控制器 `withModal` 包装和 fullscreen `overlay-registration.ts`、列表/信息卡登记与转换，不以同功能的新登记对象取代它们。控制器直接实现语义点击与滚轮入口时，可以依赖 `src/types` 下的纯语义目标协议，但不能依赖具体 renderer、指针路由、终端坐标或 ANSI；目标命中、winner 与旧帧有效性仍由既有路由边界校验。

### 2. 目录与所有权

```text
src/app/ui-controller/
  ui-controller.ts                      # 共用协议，不保存状态
  auto-update-controller.ts             # 应用级、两种模式共享
  file-picker-controller.ts             # 会话级、两种模式共享
  subagent-view-controller.ts            # 会话级、两种模式共享的只读窗口
  tool-approval-prompt.ts               # 会话级、两种模式共享
  user-question-prompt.ts               # 会话级、两种模式共享
src/app/fullscreen/ui-controller/
  status-line-popover-controller.ts     # fullscreen 会话级
  context-popover-controller.ts         # fullscreen 会话级
  session-picker-controller.ts          # fullscreen 会话级
  notice-popover-controller.ts          # fullscreen 会话级，不接管键盘
src/app/fullscreen/tabs/
  tab-bar-controller.ts                 # 应用级，兼管条带和标签浮层
```

共享代码不导入任一模式的装配或具体控制器；只有 fullscreen 消费的实现仍留在 fullscreen 下。目录按职责和消费范围归类，不以是否进入键盘仲裁排除通知。同步更新 `AGENTS.md`、导入、测试和架构文档中旧的 `modal/`、通知根目录与 `ModalPromptPort` 约定。

inline/fullscreen 各自创建一个应用级自动更新控制器，并注入共享会话运行时；fullscreen 所有标签共享同一实例。每个会话运行时创建自己的审批、提问、文件选择和子 Agent 窗口控制器；fullscreen 每标签额外创建自己的菜单和通知控制器。标签栏及其浮层是应用级，继续与标签条带共用一个常驻的 `tab-bar` 指针 owner。两种模式使用同一会话运行时与共享控制器实现，后端只装配自己的 renderer、surface 策略及模式专属能力。

### 3. 复用现有输入、指针与呈现链

输入仍由 `InputEventController` 先消费终端协议事件，再由 fullscreen 外壳的标签浮层优先处理 Esc；标签浮层未消费的按键继续进入当前活动会话。`ActiveInputResolver` 仍是会话输入优先级的唯一来源：用户问题 → 工具审批 → 文件选择 → 自动更新 → fullscreen 键盘浮层 → subagent view → command session → 其余既有消费者与 composer fallback。resolver 选择第一个活跃消费者；它返回 `false` 时交给既有 composer fallback，不能继续遍历下一个消费者。应用级标签浮层即使遮住会话菜单，也只消费自己的 Esc。

四个共享提示、子 Agent 窗口及三个 fullscreen 会话输入浮层以各自控制器直接作为输入消费者，不以平行登记清单再生成消费者；删除子 Agent 窗口现有的 `id` / `isActive` / `handleEvent` 转发对象。`InputConsumer` 在既有面板和 `popover` 分支之外增加会话窗口视图分类（`viewKind: 'session-view'`），窗口控制器直接提供该分类与真实的 `getView()`；resolver 的 `getSurface()` 只读取面板分支、`getActivePopover()` 只读取 `popover` 分支，二者均不得将窗口快照作为自己的结果。纯键盘消费者仍可没有视图。可见 footer surface 与键盘焦点继续从同一 winner 派生；命令 surface 在 main/BTW/subagent owner 下的既有可见性保持不变。fullscreen 会话浮层只投影当前 winner 的浮层快照；有非浮层 winner 时不转而显示通知，没有输入消费者时才考虑通知。标签浮层在帧内仍优先于会话浮层；整屏命令页不叠加会话浮层，但仍允许标签浮层。

帧提供已有语义目标及 owner，`PointerRouter` 按当前帧命中，既有输入仲裁/指针分发在执行前验证 owner 和当前 winner。保留这些承担真实有效性校验的路由入口，不把它们误删为登记包装；旧区域可以拦截但不能执行失效动作或穿透。`ui.mouseInteractionEnabled` 关闭时，不影响 fullscreen 标签交互、窗口滚轮和拖选等基础能力。

### 4. 保留各控制器的业务生命周期

工具审批可以同步返回会话缓存决议，也可以排队等待人工结果；用户问题返回工具结果并维护 FIFO 请求和草稿。当前请求的 Esc 分别执行原有拒绝或取消语义并继续队列；父 turn 中断、标签关闭或应用关闭时按既有路径结算活跃及排队请求，不能留下未决 Promise 或复活旧 surface。审批 sidecar 恢复、fork 继承及会话隔离保持原样。

文件选择器继续编辑 composer 和文件预览，不伪造 Promise 请求；自动更新继续由应用级活动 tick、全部标签的空闲门控和现有终端 cleanup 驱动，不在每个标签复制更新实例。切换标签时只摘挂该标签会话的指针处理，保留其控制器状态；关闭标签后停止所属交互并隔离迟到回调。标签栏的应用级 owner 不随会话摘挂。

### 5. 通知点击和实际呈现计时

配置 `ui.mouseInteractionEnabled` 开启且通知实际绘制时，通知卡片本体发布左键按下关闭区域，区域高于会话选区；设置关闭时不发布该区域。通知不发布遮罩、滚轮或 hover 业务区域，不接管焦点、不压暗 transcript、不隐藏光标；从卡片外开始的拖选仍可穿过卡片，视口滚轮照常可用。指针处理继续校验配置、活动标签、输入优先级、当前通知实例及有效帧。

沿用 renderer/帧布局的成功绘制反馈、共享 painter 帧版本、终端尺寸和活动标签校验，只有当前通知实例确实出现在活动标签的有效帧时才由既有 100ms activity tick 推进驻留计时。标签浮层、输入消费者或整屏 command/page 遮挡、后台标签、无可用空间、resize 后的旧帧或尚未绘制的新通知均暂停；恢复后继续剩余时长。正常输出路径完成但 diff 无字节的帧仍算已呈现，不要求终端提供显示确认。普通 composer 打字本身不等于输入消费者接管，也不与自动更新的 1 秒空闲门控混为一谈。

真实切换、清空或 fork 逻辑会话后，旧会话通知和迟到的剪贴板反馈不能进入新会话；切换标签保留各标签自己的状态，失败或被其他标签 claim 的加载不误清，空会话首次落盘也不算切换。各标签各有通知控制器，不改变跨标签反馈的既有投递：非活动标签的瞬时反馈按原规则标记来源并投影到活动标签通知位，不写入 transcript 或切换标签。inline 没有通知浮层出口时继续回退为可追溯记录；headless `--once` 不创建 TUI 控制器、终端或 transcript session，工具审批与提问保持原有 headless 策略。

### 6. 子 Agent 窗口的状态、视图和渲染分离

`SubagentViewController` 迁入共享 `ui-controller/`，直接实现 `UiInputController<SubagentViewSnapshot>`：稳定身份、窗口活跃判定、按键处理与有内容的 `getView()` 均由同一控制器提供。快照以模式无关的纯数据描述选中 run、各 run 的任务与活动/终态事实、当前运行阶段和 draft，以及当前 run 的稳定记录；不携带按终端宽高、主题生成的索引行、ANSI、几何或 renderer 回调。原始 transcript 与外部文本仍按既有规则在渲染边界净化，不以快照协议改写历史内容。

控制器继续负责打开/关闭、run 选择、只读输入、记录缓存、活动状态读取与请求重绘；请求重绘仍可经注入的窄回调，不要求控制器知道具体后端。移除控制器对 `src/render/layout`、`src/render/subagent-renderer` 等具体渲染实现的依赖和内部格式化索引行；索引开窗、文案、单行折叠、宽度截断、颜色和状态栏呈现由渲染侧处理。共享 `render-projection` 将基础会话状态、当前窗口语义快照和 resolver 给出的 footer surface 组合为后端输入；窗口的结构化数据可进入共享渲染协议，但不将 fullscreen 专属字段引入 inline，也不让 renderer 持有控制器。两种后端保持原有高度预算、模型/effort 回退、只读光标、主题样式和待决 draft 表现。

一次窗口状态投影及其正文恢复共用一次 `getView()` 结果：索引和状态栏取同一快照，正文恢复继续沿现有 renderer 的 `records` 输入传入快照中当前 run 的稳定记录，draft 从该快照映射为现有 `pending` 路径。renderer 不另从控制器重新读取正文或 draft，也不同时用另一条路径重复显示同一 draft。可读取缓存的只读引用，不以逐帧复制全量记录达成一致性。

正文 owner 的选择独立于键盘 winner：窗口活跃时继续投影其正文；如果审批或用户问题接管输入，仍由该赢家提供高优先级面板，窗口正文保留，窗口索引和状态栏按原规则让位。面板关闭后无需重新打开窗口。窗口与 `/btw` 的既有互斥、`Ctrl+O`/Esc/↑↓/退出语义，以及打开、关闭和切换 run 的重绘时机均保持不变。

打开时仍只读取一次完整主历史，打开期间只从主 transcript 追加批次增量维护所有 run 的缓存，当前 run 内容变化时按既有路径重建正文，BTW 批次不得进入缓存；关闭时释放缓存。footer、activity tick、resize 与视图快照读取不得重复加载完整历史；记录可通过只读引用复用已有缓存，不能为了快照在每帧复制整份历史或另存第二份可变业务状态。同一帧的选中 run、索引与正文应来自一致的窗口状态。

## Risks / Trade-offs

- **[协议整齐但只是换名包装]**：控制器直接实现共同协议；移除旧 `withModal` 和 fullscreen 登记/转换，保留必要的当前 winner 和帧有效性校验，不新造等价包装或管理器。
- **[控制器耦合渲染实现]**：控制器只接收纯语义目标，不读取坐标、终端或具体 renderer；不同 surface/overlay 数据保持自己的投影形态。
- **[错误统一输入与生命周期]**：以可选能力表达差异，应用级与会话级分别装配；不把通知加入输入链，也不要求所有控制器有相同 Promise 或取消语义。
- **[丢失已实现的通知与标签语义]**：保留现有测试，补直接控制器接线和跨模式回归；通知旧帧、鼠标门控、选区、标签 Esc 与共享 painter 切换均需复验。
- **[共享输入改动波及 inline/headless]**：按相同对象复用共享会话控制器，不向 inline renderer 注入 fullscreen 专属字段；`--once` 保持现有独立运行边界。
- **[窗口视图误入面板仲裁]**：会话窗口作为独立视图类型直接接收输入，但正文 owner 由共享投影选择；高优先级 surface 不能关闭窗口或将其快照误当成面板。
- **[热路径重复读取或复制历史]**：保留打开一次、增量摄取、关闭释放的缓存边界；以跨两种后端的计时、resize 与记录追加测试验证。

## Migration Plan

以当前未提交工作为起点，保留已完成的共同协议、输入/指针接线和通知正确性逻辑。追加子 Agent 窗口的共享目录与结构化快照，调整输入消费者分类和会话投影，把文本与布局移到渲染侧并删除输入转发；随后更新导入、目录规范、文档和自动化测试，按仓库要求重新完整验证两种模式与 headless，并在真实终端完成交互检查。无配置或持久化迁移。

## Open Questions

本轮已明确共同接口、两级 `ui-controller/` 目录、子 Agent 窗口归入共享目录及输入链的会话窗口视图分类、fullscreen 通知归入专属目录、标签控制器保留在 `tabs/`，以及命令 handler 不纳入；窗口快照的具体字段以真实数据和不引入多余包装为准。
