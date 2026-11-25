## MODIFIED Requirements

### Requirement: 鼠标能力按交互列表生命周期启停
系统 SHALL 仅在 `ui.mouseInteractionEnabled` 为 `true`、stdin 与 stdout 均为 TTY 时启用终端鼠标报告，并由当前帧区域推导报告模式：存在可执行点击区域（slash suggestion、用户问题 choice、工具审批 choice、file picker、handler 显式声明 pointer 能力的 `select`、`/resume`、`/copy`、`/diff` command session surface，或 fullscreen 的会话窗口控件）时启用含移动追踪的模式；仅存在滚轮区域时启用不含移动追踪的基础模式。系统 SHALL 使用支持移动、按下、释放和垂直滚轮报告的 SGR 扩展格式。在设置关闭、可点击区域消失、owner 切换、应用退出、信号清理或终端初始化失败时 SHALL 相应降级或禁用鼠标模式。系统 SHALL NOT 在 headless `--once`、非 TTY 路径或用户关闭 UI 鼠标交互时启用该模式。

#### Scenario: 开启 UI 鼠标交互后打开支持的交互列表
- **WHEN** `ui.mouseInteractionEnabled` 为 true
- **AND** slash suggestion、用户问题 choice、工具审批 choice、file picker，或已声明 pointer 能力的 select、resume、copy、diff command session surface 成为当前可见且接收输入的 surface
- **AND** stdin 与 stdout 均为 TTY
- **THEN** 系统 SHALL 启用 SGR 鼠标报告以接收移动、左键按下、左键释放和垂直滚轮坐标
- **THEN** 系统 SHALL 保持既有 raw mode 与 bracketed paste 行为

#### Scenario: 仅有预览滚轮区域的 surface 保持 tracking
- **WHEN** 当前帧没有可执行点击区域但仍有可见滚轮区域
- **THEN** 系统 SHALL 保持基础鼠标报告并按当前 frame 的定位处理滚轮
- **THEN** 系统 SHALL NOT 因滚轮区域而生成可点击数据项

#### Scenario: fullscreen 模式无列表时保留滚轮能力
- **WHEN** fullscreen 模式、`ui.mouseInteractionEnabled` 为 true 且当前帧没有任何可执行点击区域
- **THEN** 系统 SHALL 保持基础鼠标报告能力以接收垂直滚轮
- **THEN** 系统 SHALL NOT 启用移动追踪，也 SHALL NOT 因缺少可点击区域而请求 CPR

#### Scenario: 关闭 UI 鼠标交互时保持终端原生滚动路径
- **WHEN** `ui.mouseInteractionEnabled` 为 false
- **AND** 当前 footer 是支持鼠标的交互列表
- **THEN** 系统 SHALL NOT 输出鼠标模式 ANSI 序列或请求用于鼠标命中的 CPR
- **THEN** 系统 SHALL 保持键盘交互，并将终端原生鼠标与 scrollback 行为留给宿主终端

#### Scenario: 关闭或替换列表时恢复鼠标模式
- **WHEN** 已启用鼠标的当前支持列表关闭、被更高优先级 surface 替换或应用退出
- **THEN** 系统 SHALL 禁用其先前启用的鼠标报告；fullscreen 模式 SHALL 降级为基础滚轮报告能力而非完全关闭
- **THEN** 后续普通 composer 输入 SHALL NOT 因该列表残留终端鼠标模式而接收鼠标报告

#### Scenario: 非交互终端保持既有行为
- **WHEN** stdin 或 stdout 不是 TTY，或运行 headless `--once`
- **THEN** 系统 SHALL NOT 输出鼠标模式 ANSI 序列
- **THEN** 系统 SHALL 保持既有非交互输入、输出和退出语义

### Requirement: 当前 footer 布局提供版本化鼠标命中区域
系统 SHALL 仅在 `ui.mouseInteractionEnabled` 为 true 时产出可执行鼠标区域。每个区域 SHALL 绑定当前 render version、归属处理器身份、该处理器内的稳定元素身份、可见范围与结构化语义目标，并 MAY 声明 hover 语义。footer 内元素 SHALL 使用 footer 相对行坐标，fullscreen 会话窗口内控件 SHALL 使用屏幕绝对坐标。高度裁剪、窗口化、`more` 提示、不可选行、用户关闭 UI 鼠标交互或被替换的 footer SHALL NOT 暴露可执行区域。区域、hover 状态与定位信息 SHALL NOT 写入 transcript、会话持久化或 provider request。

#### Scenario: 仅可见 option 可命中
- **WHEN** 已开启 UI 鼠标交互的支持鼠标列表因 footer 高度预算而窗口化
- **THEN** 区域集合 SHALL 只包含当前实际渲染的可选项
- **THEN** 被裁剪的 option 与 `more` 提示行 SHALL NOT 可通过鼠标直接选择或确认

#### Scenario: 关闭设置不生成可执行区域
- **WHEN** `ui.mouseInteractionEnabled` 为 false
- **AND** 当前 footer 的布局 surface 本身提供候选区域
- **THEN** 最终 footer layout SHALL 不包含可执行区域
- **THEN** 系统 SHALL NOT 因该 layout 启用鼠标报告或执行 hover、点击动作

#### Scenario: 新 render 使旧区域失效
- **WHEN** footer 因输入、UI 鼠标交互设置变化、surface owner 切换、resize recovery 或清理而完成新 render
- **THEN** 系统 SHALL 使上一 render version 的区域集合失效
- **THEN** 迟到的鼠标事件 SHALL NOT 作用于旧 layout 的目标

#### Scenario: 通用 choice 布局保留消费者身份
- **WHEN** 已开启 UI 鼠标交互且不同业务消费者使用同一个 choice footer 布局
- **THEN** renderer SHALL 为当前可见 option 生成带当前消费者身份的 region
- **THEN** 系统 SHALL NOT 通过猜测 `choice` 的业务来源来决定处理者

### Requirement: pointer 层通过当前消费者路由语义 target
指针路由层 SHALL 仅负责终端鼠标模式、屏幕定位、frame/version 校验、坐标命中、hover 去重与按归属处理器身份派发。路由层 SHALL 从注册表解析区域 owner 对应的处理器，并只在存在匹配处理器时转交结构化语义目标与阶段。command 语义 SHALL 由一个常驻适配器转交给当前 active pointer consumer，且仅在区域 owner 与该 consumer 身份一致时生效。路由层 SHALL NOT 直接依赖或判断用户问题、工具审批、文件选择、slash suggestion、command 名、会话窗口控件或 AppContext 的业务方法。未注册 owner 或未命中区域的鼠标事件 SHALL 被消费且不产生业务动作。

#### Scenario: 匹配身份的鼠标命中被转交
- **WHEN** 当前 frame、屏幕定位与区域均有效
- **AND** 命中区域的 owner 已注册处理器
- **THEN** 路由层 SHALL 将该区域的语义目标与 hover 或 activate 阶段交给该处理器
- **THEN** 路由层 SHALL 不解释该目标对应的业务选择、审批、文件操作或折叠

#### Scenario: 匹配身份的滚轮区域被转交
- **WHEN** 当前 frame、屏幕定位与滚轮区域均有效
- **AND** 滚轮区域 owner 已注册处理器
- **THEN** 路由层 SHALL 仅转交该区域的栏位语义与滚轮上/下方向
- **THEN** 路由层 SHALL 不合成键盘事件、不调用点击或 hover handler、也不识别具体业务命令

#### Scenario: 活跃消费者变化后拒绝旧身份
- **WHEN** 一个高优先级 surface 替换了之前的 pointer consumer
- **AND** 后续鼠标事件命中旧 consumer 身份的 command 区域
- **THEN** 路由层 SHALL 忽略该事件
- **THEN** 旧 surface SHALL NOT 改变焦点、确认选择或修改 composer

### Requirement: 鼠标命中必须使用当前有效的屏幕坐标定位
系统 SHALL 仅在命中 footer 相对区域前取得与当前 render version 对应的终端屏幕位置定位，并通过终端 cursor position report 或等价可靠机制把屏幕绝对坐标换算为 footer 相对坐标。屏幕绝对区域 SHALL 直接使用终端报告的坐标。定位不可用、超时、失配、超界或在定位后 layout 已变化时，系统 SHALL 使 footer 相对区域不可命中，SHALL 保持屏幕绝对区域可用，并 SHALL 保持键盘交互可用。

#### Scenario: 已校准坐标命中当前列表项
- **WHEN** 当前 footer layout 与屏幕位置定位均有效且属于同一 render version
- **AND** 鼠标事件的行列落在一个当前可执行区域内
- **THEN** 系统 SHALL 将事件路由到该区域所属处理器与语义 target

#### Scenario: 已校准坐标命中当前滚轮栏位
- **WHEN** 当前 footer layout 与屏幕位置定位均有效且属于同一 render version
- **AND** 垂直滚轮报告的行列落在一个当前可见的滚轮区域内
- **THEN** 系统 SHALL 将该区域的栏位语义与方向交给对应处理器
- **THEN** 系统 SHALL NOT 将滚轮当作点击

#### Scenario: 终端无法提供可靠定位时安全降级
- **WHEN** 终端位置查询没有在实现定义的有界等待期内得到匹配回复，或回复与当前 render version 不匹配
- **THEN** 系统 SHALL 不执行任何 footer 区域的鼠标 hover、点击或滚轮动作
- **THEN** 屏幕绝对区域与键盘交互 SHALL 保持可用
