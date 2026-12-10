# terminal-mouse-list-interaction Specification

## Purpose
TBD - created by archiving change add-mouse-list-interactions. Update Purpose after archive.
## Requirements
### Requirement: 鼠标能力按交互列表生命周期启停
系统 SHALL 在 stdin 与 stdout 均为 TTY 且满足任一条件时启用终端鼠标报告：`ui.mouseInteractionEnabled` 为 `true`，或当前处于 fullscreen 模式（会话窗口的滚轮与拖选是基础能力，不受该设置限制）。报告模式 SHALL 由当前帧区域推导：存在可执行点击区域（slash suggestion、用户问题 choice、工具审批 choice、file picker、handler 显式声明 pointer 能力的 `select`、`/resume`、`/copy`、`/diff` command session surface，或 fullscreen 的会话窗口控件与选区）时启用含移动追踪的模式；仅存在滚轮区域时启用不含移动追踪的基础模式。系统 SHALL 使用支持移动、按下、释放和垂直滚轮报告的 SGR 扩展格式。在可点击区域消失、owner 切换、应用退出、信号清理或终端初始化失败时 SHALL 相应降级或禁用鼠标模式。系统 SHALL NOT 在 headless `--once`、非 TTY 路径，或非 fullscreen 且用户关闭 UI 鼠标交互时启用该模式。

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
- **WHEN** fullscreen 模式且当前帧没有任何可执行点击区域
- **THEN** 系统 SHALL 保持鼠标报告能力以接收垂直滚轮
- **THEN** 系统 SHALL NOT 因缺少可点击区域而请求 CPR

#### Scenario: 关闭 UI 鼠标交互时保持终端原生滚动路径
- **WHEN** `ui.mouseInteractionEnabled` 为 false
- **AND** 应用处于 inline 模式
- **AND** 当前 footer 是支持鼠标的交互列表
- **THEN** 系统 SHALL NOT 输出鼠标模式 ANSI 序列或请求用于鼠标命中的 CPR
- **THEN** 系统 SHALL 保持键盘交互，并将终端原生鼠标与 scrollback 行为留给宿主终端

#### Scenario: fullscreen 关闭设置仍保留滚轮与拖选
- **WHEN** fullscreen 模式、stdin 与 stdout 均为 TTY，且 `ui.mouseInteractionEnabled` 为 false
- **THEN** 系统 SHALL 保持鼠标报告以接收垂直滚轮与左键拖拽
- **THEN** 系统 SHALL 因选区区域存在而使用含移动追踪的模式
- **THEN** 系统 SHALL NOT 为状态栏等可选交互产出区域

#### Scenario: 关闭或替换列表时恢复鼠标模式
- **WHEN** 已启用鼠标的当前支持列表关闭、被更高优先级 surface 替换或应用退出
- **THEN** 系统 SHALL 禁用其先前启用的鼠标报告；fullscreen 模式 SHALL 降级为基础滚轮与拖选能力而非完全关闭
- **THEN** 后续普通 composer 输入 SHALL NOT 因该列表残留终端鼠标模式而接收鼠标报告

### Requirement: 鼠标与终端位置报告安全地解析为输入事件
系统 SHALL 将 SGR 鼠标报告作为状态化 stdin 字节流解析的一部分，并 SHALL 支持报告跨多个 chunk 到达。完整且合法的普通鼠标报告 SHALL 产生包含阶段、按键、修饰键及 1-based 屏幕行列的鼠标事件；合法且无修饰符的垂直滚轮上/下报告 SHALL 产生可区分方向和坐标的滚轮输入。水平滚轮、滚轮释放帧、未知扩展键、非法坐标与修饰键滚轮 SHALL NOT 被误判为可执行业务滚轮。系统 SHALL 仅在存在匹配的位置查询时消费终端 cursor position report；鼠标残片、未知控制序列、过长报告、无效坐标与未匹配的位置报告 SHALL NOT 变成 composer 文本或触发业务动作。

#### Scenario: 分 chunk 接收鼠标移动报告
- **WHEN** 一个合法 SGR 鼠标移动报告被拆分到两个或更多 stdin chunk
- **THEN** 系统 SHALL 在收到完整报告前不生成部分输入事件
- **THEN** 系统 SHALL 在报告完整后生成一个带正确行列的移动事件

#### Scenario: 分 chunk 接收垂直滚轮报告
- **WHEN** 一个合法无修饰符 SGR 垂直滚轮上/下报告被拆分到多个 stdin chunk
- **THEN** 系统 SHALL 在完整报告到达前不触发任何滚动
- **THEN** 系统 SHALL 解析出方向及 1-based 屏幕坐标，而 SHALL NOT 将它当作 hover、左键或 composer 文本

#### Scenario: 未支持的滚轮编码不触发业务
- **WHEN** 收到横向滚轮、带修饰键滚轮、释放帧或未知扩展按键报告
- **THEN** 系统 SHALL 不把报告作为可执行的垂直滚轮事件
- **THEN** 系统 SHALL 不确认选项或修改 composer

#### Scenario: 鼠标控制序列不污染 composer
- **WHEN** 普通 composer 可见且 stdin 收到不完整、无效或当前不应消费的鼠标/位置控制序列
- **THEN** 系统 SHALL NOT 将控制序列的字符插入 composer
- **THEN** 系统 SHALL NOT 提交 composer 或启动 slash command

#### Scenario: 仅消费待处理查询的位置回复
- **WHEN** 系统收到 cursor position report
- **AND** 当前不存在匹配且未过期的终端位置查询
- **THEN** 系统 SHALL 忽略该报告
- **THEN** 系统 SHALL NOT 将该报告作为鼠标点击、普通文本或业务输入分发

### Requirement: 当前 footer 布局提供版本化鼠标命中区域
系统 SHALL 仅在 `ui.mouseInteractionEnabled` 为 true 时产出可选鼠标区域；fullscreen 后端的标签栏、标签溢出列表、会话窗口滚轮与文本选区属于核心交互，SHALL 不因该开关关闭而消失。每个区域 SHALL 绑定当前 render version、归属处理器身份、该处理器内的稳定元素身份、可见范围与结构化语义目标，并 MAY 声明 hover 语义。footer 内元素 SHALL 使用 footer 相对行坐标，fullscreen 标签栏、标签列表与会话窗口内控件 SHALL 使用屏幕绝对坐标。高度裁剪、窗口化、`more` 提示、不可选行、用户关闭 UI 鼠标交互或被替换的 footer SHALL NOT 暴露可执行区域；核心交互区域不受该限制。区域、hover 状态与定位信息 SHALL NOT 写入 transcript、会话持久化或 provider request。

#### Scenario: 仅可见 option 可命中
- **WHEN** 已开启 UI 鼠标交互的支持鼠标列表因 footer 高度预算而窗口化
- **THEN** 区域集合 SHALL 只包含当前实际渲染的可选项
- **THEN** 被裁剪的 option 与 `more` 提示行 SHALL NOT 可通过鼠标直接选择或确认

#### Scenario: 关闭设置不生成可选区域
- **WHEN** `ui.mouseInteractionEnabled` 为 false
- **AND** 当前 footer 的布局 surface 本身提供候选区域
- **THEN** 最终 footer layout SHALL 不包含该 surface 的可执行区域
- **THEN** 系统 SHALL NOT 因该 layout 启用可选交互的 hover 或点击动作
- **THEN** fullscreen 标签栏、标签溢出列表、会话窗口滚轮与文本选区区域 SHALL 照常产出

#### Scenario: 新 render 使旧区域失效
- **WHEN** footer 因输入、UI 鼠标交互设置变化、surface owner 切换、resize recovery 或清理而完成新 render
- **THEN** 系统 SHALL 使上一 render version 的区域集合失效
- **THEN** 迟到的鼠标事件 SHALL NOT 作用于旧 layout 的目标

#### Scenario: 通用 choice 布局保留消费者身份
- **WHEN** 已开启 UI 鼠标交互且不同业务消费者使用同一个 choice footer 布局
- **THEN** renderer SHALL 为当前可见 option 生成带当前消费者身份的 region
- **THEN** 系统 SHALL NOT 通过猜测 `choice` 的业务来源来决定处理者

### Requirement: pointer 层通过当前消费者路由语义 target
指针路由层 SHALL 仅负责终端鼠标模式、屏幕定位、frame/version 校验、坐标命中、hover 去重、会话选区拖选捕获的生命周期与按归属处理器身份派发。路由层 SHALL 从注册表解析区域 owner 对应的处理器，并只在存在匹配处理器时转交普通区域交互的结构化语义目标与阶段。command 语义 SHALL 由一个常驻适配器转交给当前 active pointer consumer，且仅在区域 owner 与该 consumer 身份一致时生效。路由层 SHALL NOT 直接依赖或判断用户问题、工具审批、文件选择、slash suggestion、command 名、会话窗口控件或 AppContext 的业务方法。没有有效拖选捕获时，未注册 owner 或未命中区域的鼠标事件 SHALL 被消费且不产生业务动作；有效的会话选区拖选捕获按其生命周期处理后续报告，不视为复用旧区域。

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

### Requirement: hover 焦点更新受限且去重
系统 SHALL 仅在鼠标进入当前 hit map 中不同的可聚焦 target 时更新焦点和重绘。鼠标移出命中区域、停留在同一 target、使用非左键或命中当前 owner 之外的区域 SHALL NOT 改变业务状态。mouse move SHALL NOT 提交 composer、确认审批、提交用户问题、插入文件 mention 或修改 transcript。

#### Scenario: hover 移到不同选项
- **WHEN** 当前有效鼠标移动事件从一个可聚焦 target 移到另一个可聚焦 target
- **THEN** 系统 SHALL 将当前焦点更新为新 target
- **THEN** renderer SHALL 使用既有焦点样式显示该 target

#### Scenario: hover 停留不重复重绘
- **WHEN** 连续鼠标移动事件命中同一个当前聚焦 target
- **THEN** 系统 SHALL NOT 因这些事件重复更新焦点或重复触发列表重绘

### Requirement: slash 命令建议支持鼠标补全
当前 composer 显示 slash suggestion 时，系统 SHALL 为当前可见建议项提供命中区域。hover SHALL 更新建议选择；左键点击某建议 SHALL 补全该建议的命令文本并添加一个分隔空格，但 SHALL NOT 提交 composer、启动命令或改变非建议 composer 文本。

#### Scenario: hover 选择 slash 建议
- **WHEN** slash suggestion 可见且鼠标移动到一个可见建议项
- **THEN** 系统 SHALL 将该建议设为当前选择
- **THEN** 该建议 SHALL 使用既有 active 焦点样式渲染

#### Scenario: 点击 slash 建议只补全
- **WHEN** slash suggestion 可见且用户左键点击一个可见建议项
- **THEN** 系统 SHALL 将 composer 补全为该 slash command 并追加分隔空格
- **THEN** 系统 SHALL 关闭或更新已不匹配的 slash suggestion
- **THEN** 系统 SHALL NOT 提交该 composer 或开始对应 slash command session

### Requirement: choice surface 支持语义化鼠标选择
用于 `ask_user_questions` 和工具审批的 choice surface SHALL 为当前可见 option 提供命中区域。hover SHALL 更新 option 焦点。左键点击的效果 SHALL 由 option 类型和选择模式决定：单选普通 option 与工具审批普通 action 等同于聚焦后确认；多选普通 option 等同于 `Space` 切换；带 inline input 的 `Other` 或 feedback option 仅聚焦输入，且 SHALL NOT 因空输入被确认。

#### Scenario: 点击单选用户问题 option
- **WHEN** 单选 `ask_user_questions` 当前题可见
- **AND** 用户左键点击一个不带 inline input 的可见 option
- **THEN** 系统 SHALL 将该 option 作为当前题答案并执行与键盘 Enter 相同的确认语义

#### Scenario: 点击多选用户问题 option
- **WHEN** 多选 `ask_user_questions` 当前题可见
- **AND** 用户左键点击一个不带 inline input 的可见 option
- **THEN** 系统 SHALL 切换该 option 的 checked 状态
- **THEN** 系统 SHALL 保持当前问题打开且不得提交全部答案

#### Scenario: 点击 Other 或审批反馈输入
- **WHEN** 用户左键点击带 inline input 的 `Other` 或 tool approval feedback option
- **THEN** 系统 SHALL 聚焦该 inline input
- **THEN** 系统 SHALL NOT 因该点击确认用户问题或工具审批

#### Scenario: 点击工具审批 action
- **WHEN** tool approval choice surface 可见
- **AND** 用户左键点击一个不带 inline input 的可见 action option
- **THEN** 系统 SHALL 执行与先聚焦该 action 后按 Enter 相同的既有审批决议
- **THEN** 系统 SHALL 保持既有 allow、deny、会话级授权和反馈安全语义

### Requirement: 文件选择器支持鼠标列表浏览和选择
file picker SHALL 为左栏当前可见 entry 提供命中区域，并声明 hover 高亮语义：hover SHALL 只改变该行的视觉表现并请求一次重绘，SHALL NOT 改变当前项、已选路径集合或 preview 滚动位置。列表列滚轮 SHALL 逐项移动当前项、把焦点交给列表并重置 preview 滚动位置。

左键点击 SHALL 分两级：点击未选中 entry SHALL 只把当前项切换为该 entry、把焦点交给列表并重置 preview 滚动位置；点击当前已选中 entry SHALL 执行既有语义——目录进入目录、可选择的非目录切换多选状态、不可选择文件保持选择器打开并显示既有反馈。鼠标点击 SHALL NOT 直接插入 mention，mention 插入仍要求既有 Enter 确认。

#### Scenario: hover 文件列表项只高亮
- **WHEN** file picker 可见且鼠标移动到左栏一个当前可见 entry
- **THEN** 系统 SHALL 只高亮该行并重绘
- **THEN** 系统 SHALL NOT 改变当前项、焦点或 preview 滚动位置

#### Scenario: 首次点击只切换当前项
- **WHEN** file picker 可见且用户左键点击一个当前未选中的可见 entry
- **THEN** 系统 SHALL 把 list 设为当前焦点并将该 entry 设为当前项
- **THEN** 系统 SHALL 重置 preview 滚动位置，SHALL NOT 进入目录或改变多选状态

#### Scenario: 再次点击目录进入目录
- **WHEN** file picker 可见且用户左键点击当前已选中的可见目录
- **THEN** 系统 SHALL 执行与键盘 Right 相同的目录进入语义
- **THEN** 系统 SHALL 重置目录浏览所要求的当前项、query 和 preview 滚动状态

#### Scenario: 再次点击可选择文件切换多选
- **WHEN** file picker 可见且用户左键点击当前已选中的可选择非目录文件
- **THEN** 系统 SHALL 执行与键盘 Space 相同的选中状态切换
- **THEN** 系统 SHALL 保持 file picker 打开并更新已选路径摘要

#### Scenario: 文件选择仍须显式插入确认
- **WHEN** 用户通过鼠标改变 file picker 当前项或已选路径集合
- **THEN** 系统 SHALL NOT 仅因鼠标事件替换 composer trigger range 或插入 `@path` mention
- **WHEN** 用户随后按 Enter
- **THEN** 系统 SHALL 保持既有插入已选路径或当前项的语义

### Requirement: 当前 footer 为滚轮提供独立的版本化区域
系统 SHALL 仅为 file picker、`/resume`、`/copy` 和 `/diff` 当前可见的右侧预览/详情主体生成临时滚轮区域，与仅为可操作数据项生成的点击 hit region 分离。滚轮区域 SHALL 绑定当前 consumer identity、frame version、surface owner、secondary 栏位及相对 footer 的实际可见行列范围；右栏空白行进入滚轮区域时 SHALL NOT 变成可点击区域。单列选项与双栏左侧列表 SHALL NOT 生成滚轮区域。尾部裁剪、owner 切换、设置关闭和 resize SHALL 同步更新或移除滚轮区域；区域及定位状态 SHALL NOT 持久化。

#### Scenario: 右栏允许滚轮但不允许列表点击
- **WHEN** `/resume` 处于 preview focus，或者 file picker、`/copy`、`/diff` 右侧显示可见预览/详情
- **THEN** renderer SHALL 为右侧实际可见主体投影滚轮区域
- **THEN** renderer SHALL 不因右侧滚轮区域生成可点击的列表条目

#### Scenario: 左栏和单列选项仅保留点击区域
- **WHEN** slash suggestion、choice、select 或双栏左侧列表当前可见
- **THEN** renderer SHALL 不为这些选项投影滚轮区域
- **THEN** 既有可点击数据项 hit region SHALL 保持原有命中与业务语义

#### Scenario: 窗口化和极窄布局不泄漏过期区域
- **WHEN** footer 高度裁剪、终端宽度无法容纳对应主体栏位或 resize 导致 frame 更新
- **THEN** 最终滚轮区域 SHALL 只覆盖已绘制且仍可定位的当前行列
- **THEN** 旧 frame 或未绘制区域 SHALL NOT 可触发滚轮动作

#### Scenario: 面板外滚轮不回放终端滚动
- **WHEN** tracking 已启用而滚轮坐标落在所有滚轮区域之外
- **THEN** 应用 SHALL 消费该报告但不触发业务动作或原生 scrollback 模拟

### Requirement: 鼠标移动保留终端报告的无按键语义
系统 SHALL 从合法 SGR 移动报告中区分终端明确报告的无按键移动与按住左键的移动，并把该区别保留到指针路由。系统 SHALL NOT 仅凭 `button: other` 或编码低两位认定无按键；未知、未支持或扩展按键 SHALL NOT 被误判为明确无按键。该语义表示终端报告的状态，SHALL NOT 被描述为应用直接读取的物理鼠标状态。

#### Scenario: 无修饰键的无按键移动
- **WHEN** 系统收到完整的 SGR `35M` 鼠标移动报告及合法坐标
- **THEN** 系统 SHALL 将其识别为终端报告的无按键移动，并保留原来的屏幕坐标

#### Scenario: 带修饰键的无按键移动
- **WHEN** 系统收到无按键移动且编码包含 Shift、Alt 或 Ctrl 修饰键
- **THEN** 系统 SHALL 仍能识别无按键语义
- **THEN** 系统 SHALL 同时保留各修饰键状态

#### Scenario: 按住左键的移动
- **WHEN** 系统收到无修饰键的 SGR `32M` 报告
- **THEN** 系统 SHALL 将其识别为按住左键的移动
- **THEN** 系统 SHALL NOT 将其认定为无按键移动

#### Scenario: 扩展按键不能冒充无按键
- **WHEN** 系统收到低位与无按键移动相同、但含扩展按键标志的移动报告，例如 `163M`
- **THEN** 系统 SHALL NOT 将该报告识别为明确无按键移动
- **THEN** 未支持的扩展按键 SHALL NOT 被当作左键或可执行业务滚轮

#### Scenario: 无按键报告跨输入块
- **WHEN** 一个合法的无按键移动报告跨多个 stdin chunk 到达
- **THEN** 系统 SHALL 在报告完整后产生与整块输入相同的无按键语义与坐标
- **THEN** 系统 SHALL NOT 把报告残片写入 composer

### Requirement: 悬空拖选后的鼠标追踪恢复尝试
系统 SHALL 在识别出 fullscreen 会话拖选捕获与终端无按键报告矛盾后，先结束本地悬空手势；若 stdin、stdout 与鼠标追踪仍处于有效交互状态，系统 SHALL 针对此次异常尝试一次关闭并重新启用当前需要的鼠标报告模式。该尝试 SHALL NOT 合成鼠标事件，也 SHALL NOT 假定终端一定恢复释放和拖动报告。退出、鼠标追踪已关闭或非 TTY 时，系统 SHALL NOT 重新启用鼠标报告。

#### Scenario: 单次异常触发一次重初始化
- **WHEN** fullscreen 正在捕获会话选区拖选，终端报告明确的无按键移动，且鼠标追踪仍应启用
- **THEN** 系统 SHALL 停止本地旧拖选，并为该手势尝试一次追踪关闭和重新启用
- **THEN** 重新启用 SHALL 采用仍有效的当前帧所需模式，SHALL NOT 因同模式去重而吞掉恢复尝试

#### Scenario: 后续 hover 与普通重绘不反复重置
- **WHEN** 一次悬空拖选已经完成恢复处理，随后连续收到无按键移动或普通重绘
- **THEN** 系统 SHALL NOT 因这些事件重复执行同一次恢复的追踪重初始化
- **THEN** 后续移动 SHALL 遵循正常 hover 与当前帧命中语义

#### Scenario: 已关闭或退出时不恢复旧模式
- **WHEN** 异常发生后但重初始化生效前，应用开始退出或当前状态不再需要鼠标追踪
- **THEN** 系统 SHALL NOT 为旧手势重新启用鼠标追踪
- **THEN** 终端清理 SHALL 仍沿用既有清理路径

#### Scenario: 正常交互与非交互路径不触发恢复
- **WHEN** 没有悬空选区捕获，或正常拖选收到左键释放，或运行于非 TTY 与 headless 模式
- **THEN** 系统 SHALL NOT 因普通 hover、正常释放或重绘尝试异常重初始化
- **THEN** 既有终端模式、键盘输入和非交互行为 SHALL 保持不变

