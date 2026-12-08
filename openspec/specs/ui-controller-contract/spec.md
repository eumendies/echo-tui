# ui-controller-contract Specification

## Purpose
定义跨渲染模式的 UI 控制器共同契约，明确控制器视图、键盘与指针能力的职责边界；统一两种模式的输入仲裁，并保持应用级与会话级控制器各自的生命周期。
## Requirements
### Requirement: UI 控制器直接遵循共同契约
TUI SHALL 定义模式无关的 `UiController` 契约，由控制器本身提供稳定身份与当前视图快照，并按实际能力提供键盘、语义点击与滚轮处理。工具审批、用户问题、文件选择、自动更新、子 Agent 会话窗口、fullscreen 模型/effort 菜单、context 用量卡、会话选择器、瞬时通知以及标签栏浮层控制器 SHALL 直接满足该共同契约。既有标签栏工厂 MAY 返回直接满足契约的对象，SHALL NOT 为形式统一而强制改造为 class。控制器 SHALL 保持其自身业务状态为唯一来源；系统 SHALL NOT 用独立登记对象复制或转发每个控制器的身份、快照与能力，也 SHALL NOT 引入第二套通用 UI 管理器或浮层栈。

#### Scenario: 两种模式共享提示控制器
- **WHEN** inline 或 fullscreen 装配工具审批、用户问题、文件选择和自动更新
- **THEN** 四类控制器 SHALL 直接遵循共同 UI 控制器契约
- **THEN** 它们的视图与交互 SHALL 使用同一份控制器状态，而不是为不同后端复制业务状态或实现

#### Scenario: 子 Agent 窗口直接满足共同契约
- **WHEN** inline 或 fullscreen 会话装配子 Agent 窗口控制器
- **THEN** 控制器 SHALL 直接提供稳定身份、活跃判定、按键处理和真实的结构化窗口视图
- **THEN** 窗口打开时 `getView()` SHALL 描述当前选中 run 及窗口数据，SHALL NOT 为满足类型而始终返回空值
- **THEN** 窗口控制器 SHALL NOT 仅因接收键盘而伪造 modal、点击或滚轮能力

#### Scenario: fullscreen 专属控制器使用同一契约
- **WHEN** fullscreen 装配状态栏菜单、context 用量卡、会话选择器、通知或标签浮层
- **THEN** 这些控制器 SHALL 直接提供共同契约的身份与视图快照
- **THEN** 装配 SHALL 直接使用控制器及其真实能力，SHALL NOT 先创建平行登记对象再转换为输入消费者

#### Scenario: 无键盘能力的通知
- **WHEN** fullscreen 装配瞬时通知控制器
- **THEN** 该控制器 SHALL 能提供通知视图和受配置门控的点击关闭能力
- **THEN** 系统 SHALL NOT 要求它伪造键盘 handler 或令其成为输入消费者

#### Scenario: 不支持的能力缺省
- **WHEN** 只读卡片或提示面板不支持滚轮、点击或键盘中的某项能力
- **THEN** 对应能力 SHALL 以不存在表达
- **THEN** 系统 SHALL NOT 要求空 handler 或因其它能力存在而推断出该能力

#### Scenario: 阻塞式提示分类独立于键盘能力
- **WHEN** 审批、用户问题、文件选择或自动更新活跃，或 fullscreen 会话浮层接管键盘
- **THEN** 共享阻塞式提示 SHALL 直接声明原有 modal 分类，fullscreen 会话浮层 SHALL NOT 仅因接管键盘被归类为该 modal
- **THEN** 现有 modal 重绘门控和状态栏操作规则 SHALL 继续使用该独立分类

### Requirement: 视图、输入和指针语义分别表达
共同契约 SHALL 通过统一视图入口暴露纯数据快照，区分已有 `CommandSurface`、子 Agent 会话窗口、fullscreen 会话浮层和标签浮层数据，SHALL NOT 把它们转换成同一种业务 surface。控制器 MAY 处理公共语义目标，SHALL NOT 导入具体 renderer、处理屏幕坐标、持有指针路由或输出 ANSI。渲染层 SHALL 只消费快照和几何，SHALL NOT 持有控制器或业务回调。同一帧的浮层内容与命中区域 SHALL 从同一份候选快照产生。视图候选存在、接管键盘、实际绘制和发布指针区域 SHALL 分别判断，SHALL NOT 互相推断。

#### Scenario: 同一提示在两种模式呈现
- **WHEN** 相同的工具审批状态分别在 inline 与 fullscreen 中展示
- **THEN** 两者 SHALL 读取同一控制器契约产生的审批 surface 数据
- **THEN** 两种 renderer SHALL 按各自原有的 footer 或 fullscreen 呈现规则绘制，SHALL NOT 复制审批业务状态

#### Scenario: 子 Agent 窗口提供语义快照而非预渲染文本
- **WHEN** 子 Agent 窗口为任一后端提供当前视图
- **THEN** 快照 SHALL 包含选中 run、运行列表、活动或终态事实及当前 run 的记录；存在 draft 时 SHALL 提供该 draft 数据
- **THEN** 控制器 SHALL NOT 根据终端宽度或主题生成带样式的索引行，窗口布局、文本格式与颜色 SHALL 由渲染侧处理
- **THEN** 窗口视图 SHALL NOT 被转换成 `CommandSurface` 或 fullscreen popover；原始外部文本 SHALL 保持既有渲染边界的安全净化

#### Scenario: 命中目标交给当前控制器
- **WHEN** 鼠标命中当前已绘制区域并通过身份及输入优先级校验
- **THEN** 现有指针路由 SHALL 把结构化语义目标交给相应控制器
- **THEN** 控制器 SHALL NOT 接收原始屏幕坐标或直接执行终端绘制

#### Scenario: 快照不是实际显示证明
- **WHEN** 控制器有视图候选但该候选被更高优先级浮层遮住或没有可用空间
- **THEN** 系统 SHALL NOT 仅凭存在快照认定该视图已绘制或可以处理旧帧动作
- **THEN** 输入接管与通知计时 SHALL 分别遵守自身的有效性规则

#### Scenario: 标签条带保持现有投影
- **WHEN** 标签栏控制器通过共同协议提供标签浮层快照
- **THEN** 应用外壳 SHALL 仍通过现有标签帧路径生成标签条带与亮带投影
- **THEN** 共同协议 SHALL NOT 要求复制标签条带状态或把标签条带变为会话级浮层

### Requirement: 控制器直接接入既有路由并保持优先级
两种模式 SHALL 复用现有输入解析、`ActiveInputResolver`、指针注册和当前帧命中；共享提示、子 Agent 窗口与 fullscreen 会话键盘浮层 SHALL 直接作为消费者接入既有顺序，通知 SHALL NOT 接入键盘仲裁。系统 SHALL NOT 以 `withModal`、fullscreen 登记项或逐控制器转发对象重复映射共同协议；已有指针路由、winner 校验和需要的语义目标分发 SHALL 继续承担有效性边界。应用级标签输入边界 SHALL 在会话输入链之前处理 `Esc` 与标签快捷键，未消费的键 SHALL 进入当前会话。

#### Scenario: 子 Agent 窗口直接接入输入链
- **WHEN** 会话运行时构建输入仲裁链
- **THEN** 子 Agent 窗口控制器 SHALL 本身作为消费者接入既有优先级位置，SHALL NOT 另建身份、活跃判定和按键处理的转发对象
- **THEN** resolver SHALL 区分会话窗口快照、面板与浮层，而不将窗口快照当成获胜消费者的 footer surface

#### Scenario: 窗口正文与输入赢家独立
- **WHEN** 子 Agent 窗口活跃期间工具审批或用户问题获得输入优先级
- **THEN** 窗口 SHALL 保持正文 owner，高优先级面板 SHALL 显示并消费输入
- **THEN** 面板关闭后窗口 SHALL 继续可见并恢复既有输入语义，SHALL NOT 重新创建或重新打开窗口

#### Scenario: 高优先级提示接管已打开菜单
- **WHEN** fullscreen 会话菜单打开后工具审批或用户问题接管输入
- **THEN** 键盘和面板 SHALL 交给共享 resolver 的高优先级控制器
- **THEN** 下一帧 SHALL 省略该菜单，旧菜单区域 SHALL NOT 执行其动作或穿透底层

#### Scenario: 输入消费者明确放行
- **WHEN** 当前唯一有效的会话消费者处理一个按键并返回 `false`
- **THEN** 系统 SHALL 按既有规则交给 composer fallback
- **THEN** 系统 SHALL NOT 继续遍历并调用下一个较低优先级消费者

#### Scenario: 标签快捷键由外壳消费
- **WHEN** fullscreen 中应用级标签输入边界收到标签快捷键
- **THEN** 该按键 SHALL 由应用外壳消费，SHALL NOT 进入 `ActiveInputResolver` 选出的会话消费者
- **THEN** 应用外壳 SHALL 复用既有标签动作，SHALL NOT 为该快捷键引入第二套标签状态或独立控制器身份

#### Scenario: 标签浮层遮住会话菜单
- **WHEN** 标签浮层遮住一个仍打开的会话菜单
- **THEN** 标签浮层 SHALL 按原有规则优先显示并消费自己的 Esc
- **THEN** 其它按键 SHALL 继续进入当前会话输入链，即使菜单被视觉遮住

### Requirement: 应用级和会话级控制器生命周期分离
自动更新与标签栏浮层 SHALL 属于应用外壳；工具审批、用户问题、文件选择、子 Agent 窗口、fullscreen 会话浮层与通知 SHALL 属于各自会话。fullscreen 的所有标签 SHALL 共享应用级更新控制器，但 SHALL 各自持有会话级控制器。切换活动标签 SHALL 摘挂对应的会话指针处理并保留各标签自身状态；关闭标签 SHALL 按既有流程停止该会话交互并结算请求，SHALL NOT 让旧回调或命中操作其它标签。

#### Scenario: 更新控制器跨标签共享
- **WHEN** fullscreen 创建多个标签且更新提示等待空闲条件
- **THEN** 所有标签 SHALL 使用应用外壳持有的同一个更新控制器
- **THEN** 任一标签忙碌时 SHALL 按既有门控延后提示，标签切换 SHALL NOT 复制或丢失待处理更新

#### Scenario: 切换标签保留各自状态
- **WHEN** 标签 A 存在打开的会话浮层或等待中的提示，用户切换到标签 B
- **THEN** 标签 A 的会话指针处理 SHALL 不再处理标签 B 的命中，标签 B 的处理 SHALL 接入
- **THEN** 标签 A 的会话状态 SHALL 保留，应用级标签栏处理 SHALL 继续可用

#### Scenario: 关闭标签结束等待请求
- **WHEN** 关闭含待决审批或用户问题的标签
- **THEN** 该标签的活跃及排队请求 SHALL 按各控制器既有取消语义结算
- **THEN** 旧请求和迟到回调 SHALL NOT 在其它标签重现或重绘已关闭的会话

#### Scenario: 后台标签反馈仍投递到活动标签
- **WHEN** 非活动标签产生按既有通知投递规则需要跨标签提示的瞬时反馈
- **THEN** 系统 SHALL 在活动标签的通知位呈现带来源标签标题的反馈
- **THEN** 系统 SHALL NOT 因此切换标签或将该瞬时反馈写入 transcript

### Requirement: 保持非 fullscreen 和命令边界
inline SHALL 使用共享控制器与自身 surface renderer，SHALL NOT 实例化 fullscreen 专属控制器或为其提供空实现；缺少通知浮层出口时 SHALL 保留瞬时通知到 transcript 的既有回退。`--once` SHALL NOT 创建 TUI 控制器、renderer、终端 raw mode 或 transcript session，并 SHALL 保留 headless 审批和用户问题策略。`CommandRuntime` 与 command handlers SHALL 保持原有协议与业务职责，SHALL NOT 因共同 UI 控制器协议被强制迁移成浮层控制器。

#### Scenario: inline 无通知浮层
- **WHEN** inline 收到瞬时通知
- **THEN** 系统 SHALL 按原有通知投递规则回退为可追溯记录
- **THEN** 系统 SHALL NOT 为统一控制器契约而创建 fullscreen 通知或标签控制器

#### Scenario: headless 请求用户问题
- **WHEN** `--once` 模式执行 `ask_user_questions`
- **THEN** 系统 SHALL 按现有 headless 策略返回取消结果，SHALL NOT 等待 TUI 输入
- **THEN** 系统 SHALL NOT 创建 UI 控制器或终端渲染器

#### Scenario: command surface 原样处理
- **WHEN** 用户启动一个有交互 surface 的 slash command
- **THEN** 系统 SHALL 继续由 `CommandRuntime` 与对应 handler 处理其原有状态和交互
- **THEN** 系统 SHALL NOT 为共同 UI 控制器协议把该 surface 改成 fullscreen popover

