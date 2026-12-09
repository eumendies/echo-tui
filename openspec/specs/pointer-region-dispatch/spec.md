# pointer-region-dispatch Specification

## Purpose
TBD - created by archiving change generalize-pointer-regions. Update Purpose after archive.
## Requirements
### Requirement: 鼠标区域协议与坐标空间
系统 SHALL 用统一的区域描述表达所有可鼠标交互的位置，且 SHALL 只定义两类区域：可点区域（`click`）与可滚区域（`wheel`）。可点区域 SHALL 携带归属处理器身份、可见矩形范围、结构化语义目标与可选的 hover 语义；可滚区域 SHALL 携带归属处理器身份、可见矩形范围与栏位目标。每条区域 SHALL 自带坐标空间标签：`footer` 的行相对 footer（0-based），`screen` 的行是屏幕绝对（1-based）。帧 SHALL 用单个区域列表表达全部区域，SHALL NOT 按坐标空间拆成多个集合。元素身份 SHALL 可由「归属处理器身份 + 语义目标」派生，使同一元素跨帧稳定。区域 SHALL 是可序列化数据，SHALL NOT 携带回调、渲染器实例或应用状态引用。归属身份 SHALL 由知道归属的产出方一次性补齐（footer 组合层在裁剪后盖章，窗口区域由 fullscreen 渲染层给出），帧构造 SHALL NOT 再注入身份、包装语义目标或按坐标空间分组。

#### Scenario: footer 区域沿用相对坐标
- **WHEN** command surface、slash suggestion、choice、file picker 等 footer 内元素产生可点击区域
- **THEN** 其行范围 SHALL 相对 footer 计算，并带 `space: 'footer'` 标签
- **THEN** 渲染层 SHALL NOT 为这些元素计算整屏绝对位置

#### Scenario: 窗口内控件使用绝对坐标
- **WHEN** fullscreen 的会话窗口内产生可交互区域
- **THEN** 其行范围 SHALL 为屏幕绝对 1-based 行，并带 `space: 'screen'` 标签
- **THEN** 系统 SHALL NOT 为其请求终端光标位置定位

#### Scenario: 两类区域共存于同一列表
- **WHEN** 同一帧同时包含 footer 控件与窗口控件
- **THEN** 系统 SHALL 用同一个区域列表表达两者
- **THEN** 命中 SHALL 依据每条区域的 `kind` 与 `space` 标签选择，SHALL NOT 依赖它位于哪个集合

#### Scenario: 区域不含回调
- **WHEN** 渲染层产出区域
- **THEN** 区域 SHALL 只包含种类、坐标空间、身份、范围、语义目标与 hover 语义
- **THEN** 系统 SHALL NOT 通过闭包把业务动作附着在区域上

### Requirement: 帧版本与区域生命周期
系统 SHALL 把区域与产出它的渲染帧绑定：每帧 SHALL 携带单调递增版本号与当帧完整区域集合，新帧 SHALL 使上一帧的区域集合不再参与命中。鼠标报告不携带来源帧标识，系统无法识别一条报告产生于哪一帧，因此命中 SHALL 只使用当前帧的区域集合与匹配当前帧的屏幕定位；当前帧为空、定位与当前帧不匹配或 owner 未注册时，对应区域 SHALL NOT 可命中。所有产生新帧的重绘路径（含会话窗口滚动）SHALL 把新帧交给路由层，SHALL NOT 只更新屏幕而保留旧区域集合。区域 SHALL NOT 跨帧缓存或持久化。有效的会话选区拖选捕获可按其生命周期跨普通帧更新继续处理后续报告，但 SHALL NOT 为此保留旧区域、旧命中结果或旧坐标定位。

#### Scenario: 迟到事件不作用于旧帧
- **WHEN** 终端在上一帧之后才送达需要区域命中的鼠标事件，而当前帧已用新集合替换旧区域
- **THEN** 系统 SHALL 只在当前帧的区域集合上命中该坐标
- **THEN** 旧帧存在但当前帧已不包含的元素 SHALL NOT 被选中或触发

#### Scenario: 滚动后立即点击
- **WHEN** 会话窗口滚动重绘后，用户在滚动前被点击元素所在的行上按下鼠标
- **THEN** 系统 SHALL 以滚动后的可见内容命中
- **THEN** SHALL NOT 触发滚动前位于该行的元素

#### Scenario: 区域随帧重建
- **WHEN** 会话窗口滚动、终端 resize 或内容变化导致可见范围改变
- **THEN** 系统 SHALL 按新可见范围重新产出区域
- **THEN** 已移出可见范围或已裁剪的区域 SHALL NOT 可命中

#### Scenario: 关闭鼠标交互只收走可选交互
- **WHEN** `ui.mouseInteractionEnabled` 为 false
- **THEN** 渲染层 SHALL NOT 为状态栏等可选交互产出区域
- **THEN** fullscreen 会话窗口的滚轮与选区区域 SHALL 照常产出，终端鼠标报告 SHALL 保持启用

### Requirement: 命中与按 owner 派发
普通区域交互 SHALL 先做坐标命中，再按区域的归属处理器身份派发：命中区域的 owner SHALL 能被注册表解析为处理器，解析 SHALL 先尝试精确 id、再按注册顺序尝试匹配规则（用于无法枚举的稳定身份，例如当前 command session）。系统 SHALL 把该区域的语义目标与 `hover` 或 `activate` 阶段交给该处理器。系统 SHALL NOT 在路由层解释选择、确认、审批、文件操作、折叠等业务语义。未被会话选区拖选捕获且未命中的鼠标事件 SHALL 被消费且 SHALL NOT 派发，SHALL NOT 回落到键盘输入或应用级滚动。有效捕获中的左键移动和释放 SHALL 交给原处理器，即使指针已移出起始区域；新的按下仍按当前帧命中。

#### Scenario: 命中已注册的 owner
- **WHEN** 当前帧有效且鼠标位置落在某区域内
- **AND** 该区域的 owner 已注册处理器
- **THEN** 系统 SHALL 把该区域的语义目标与阶段交给该处理器
- **THEN** 系统 SHALL NOT 调用其他 owner 的处理器

#### Scenario: owner 未注册
- **WHEN** 命中的区域 owner 既无精确匹配的处理器、也无匹配规则认同
- **THEN** 系统 SHALL 忽略该事件
- **THEN** 系统 SHALL NOT 退化为猜测式派发

#### Scenario: 未命中任何区域
- **WHEN** 鼠标位置不落在当前帧任何区域内，且事件不属于有效的会话选区拖选捕获
- **THEN** 系统 SHALL 消费该事件并清除 hover 状态
- **THEN** 系统 SHALL NOT 修改 composer、会话、选择或滚动位置

### Requirement: 命中优先级与重叠规则
系统 SHALL 在 footer 空间与屏幕空间的区域之间保持互不相交的布局前提。同一坐标空间与同一交互种类的区域内 SHALL 以列表顺序表达层级，后写出的区域位于上层，命中时从后向前匹配。滚轮命中的优先级 SHALL 为 footer 空间的滚轮区域先于屏幕空间的滚轮区域。

#### Scenario: 嵌套区域的后写者优先
- **WHEN** 同一屏幕位置上存在同一坐标空间、同一交互种类的两个区域
- **THEN** 系统 SHALL 命中列表中更靠后的区域
- **THEN** 渲染层 SHALL NOT 产出无法确定层级的重复区域

#### Scenario: footer 滚轮区域优先
- **WHEN** 滚轮报告同时落在 footer 空间的滚轮区域与屏幕空间的会话窗口区域
- **THEN** 系统 SHALL 命中 footer 空间的滚轮区域
- **THEN** 会话窗口 SHALL NOT 滚动

#### Scenario: 屏幕空间点击优先
- **WHEN** 鼠标按下同时落在屏幕空间与 footer 空间的点击区域
- **THEN** 系统 SHALL 命中屏幕空间的区域
- **THEN** 系统 SHALL NOT 同时派发 footer 空间的区域

### Requirement: hover 的两种语义
区域 MAY 声明 `hover` 语义。声明为 `select` 时，系统 SHALL 在每个新命中的区域上向处理器派发一次 `hover`，并做去重；声明为 `highlight` 时，系统 SHALL 只记录当前 hover 的元素身份并请求重绘，SHALL NOT 调用处理器、SHALL NOT 改变任何业务状态。渲染层 SHALL 通过渲染状态中的 hover 标识决定视觉表现。hover 去重键 SHALL 由 owner 与元素身份共同构成。

#### Scenario: select 语义保持列表跟随
- **WHEN** 支持 pointer 的 command 列表进入可点击状态且用户移动鼠标到某个可见选项
- **THEN** 系统 SHALL 向 command 处理器派发一次该选项的 hover
- **THEN** 系统 SHALL 在指针停留于同一选项期间不重复派发

#### Scenario: highlight 语义不改变业务状态
- **WHEN** 用户把鼠标移到一个声明为 `highlight` 的控件上
- **THEN** 系统 SHALL 只记录该控件的元素身份并请求重绘
- **THEN** 系统 SHALL NOT 修改选中项、composer、会话或任何持久化状态

#### Scenario: 离开区域清除 hover
- **WHEN** 鼠标移动到不再命中该元素的坐标
- **THEN** 系统 SHALL 清除 hover 标识并在下一帧取消对应视觉表现

### Requirement: 鼠标报告模式由区域推导
系统 SHALL 依据当前帧区域推导终端鼠标报告模式：存在可执行点击区域时 SHALL 使用含移动追踪的模式；仅存在滚轮区域时 SHALL 使用不含移动追踪的基础模式；不存在任何区域时 SHALL 关闭鼠标报告。系统 SHALL 仅在 stdin 与 stdout 均为 TTY 且满足以下任一条件时启用鼠标报告：`ui.mouseInteractionEnabled` 为 true，或当前为 fullscreen 模式（标签栏、标签溢出列表、会话窗口滚轮与文本选区属于核心交互）。

#### Scenario: 仅有滚轮区域
- **WHEN** 当前帧只包含滚轮区域
- **THEN** 系统 SHALL 启用基础鼠标报告以接收滚轮
- **THEN** 系统 SHALL NOT 启用移动追踪

#### Scenario: 出现可点击区域时升级
- **WHEN** 当前帧出现可执行点击区域
- **THEN** 系统 SHALL 升级为含移动追踪的报告模式
- **THEN** 区域消失后 SHALL 降级回基础模式或关闭

#### Scenario: 关闭鼠标交互只收走可选交互
- **WHEN** `ui.mouseInteractionEnabled` 为 false 且当前为 fullscreen 模式
- **THEN** 渲染层 SHALL NOT 为状态栏等可选交互产出区域
- **THEN** 标签栏、标签溢出列表、会话窗口滚轮与文本选区区域 SHALL 照常产出，终端鼠标报告 SHALL 保持启用

#### Scenario: 非交互终端
- **WHEN** stdin 或 stdout 不是 TTY，或运行 headless `--once`
- **THEN** 系统 SHALL NOT 启用鼠标报告
- **THEN** 系统 SHALL 保持既有非交互输入、输出与退出语义

### Requirement: command 区域的行为等价委托
command 相关区域 SHALL 使用当前 command session 的稳定身份作为归属处理器身份，其语义目标 SHALL 复用既有 command pointer target 结构。系统 SHALL 通过一个常驻适配器把这些区域转交给当前 active pointer consumer，并 SHALL 在身份不匹配时忽略。适配器 SHALL NOT 解释具体业务 action。

#### Scenario: session 身份匹配时转交
- **WHEN** 命中区域的 owner 等于当前 active pointer consumer 的身份
- **THEN** 适配器 SHALL 把既有语义目标与阶段交给该 consumer
- **THEN** consumer 收到的数据 SHALL 与改造前一致

#### Scenario: 身份不匹配时忽略
- **WHEN** 命中的 command 区域 owner 与当前 active pointer consumer 身份不同
- **THEN** 系统 SHALL 忽略该事件
- **THEN** 旧 surface SHALL NOT 改变焦点、确认选择或修改 composer

#### Scenario: 无 pointer consumer
- **WHEN** 当前没有支持 pointer 的 command session、文件选择器、审批、提问或更新提示
- **THEN** command 处理器 SHALL NOT 派发任何 action
- **THEN** 其余 owner 的区域 SHALL 保持可用

### Requirement: 坐标定位的适用范围
系统 SHALL 仅在命中 footer 相对区域前取得与当前帧版本对应的屏幕定位，并把绝对坐标换算为 footer 相对坐标。屏幕绝对区域 SHALL 直接使用终端报告的坐标，SHALL NOT 依赖定位结果。定位不可用、超时或与当前帧不匹配时，系统 SHALL 使 footer 相对区域不可命中，并 SHALL 保持屏幕绝对区域与键盘交互可用。

#### Scenario: 定位失败只影响 footer 区域
- **WHEN** 终端未在实现定义的有界等待期内返回匹配的定位信息
- **THEN** 系统 SHALL NOT 执行 footer 区域的 hover、点击或滚轮动作
- **THEN** 屏幕绝对区域 SHALL 仍可命中
- **THEN** 用户 SHALL 仍能使用既有键盘操作

### Requirement: 未完成拖选的捕获具有明确生命周期
拖选捕获 SHALL 绑定发起手势的会话和 owner，直到正常释放、明确无按键恢复结束或明确取消。新的鼠标按下取代当前拖选时，系统 SHALL 先通知原 owner 取消未完成手势并停止其附属自动滚动，再按当前帧处理新的按下；取消 SHALL NOT 冒充正常释放或触发复制。活动会话切换或原 owner 失效时，系统 SHALL 取消旧手势，SHALL NOT 把旧捕获交给当前帧中的同名新 owner。普通重绘和不接管会话选区的瞬时通知 SHALL NOT 单独取消在途拖选。

#### Scenario: 拖选中另一个按键按下
- **WHEN** fullscreen 会话拖选正在边界自动滚动，终端报告另一个鼠标按键按下
- **THEN** 系统 SHALL 取消旧拖选捕获并停止旧自动滚动
- **THEN** 系统 SHALL NOT 因取消旧手势复制文本或触发其他区域的点击

#### Scenario: 新的合法左键按下开始新手势
- **WHEN** 旧会话拖选尚未结束，而新的左键按下命中当前帧的会话选区
- **THEN** 系统 SHALL 先取消旧拖选及其自动滚动，SHALL NOT 为旧手势复制
- **THEN** 系统 SHALL 按当前帧建立新的拖选，新的合法释放 SHALL 沿用既有复制语义

#### Scenario: 活动标签切换不转交旧捕获
- **WHEN** 一个标签仍有未完成的会话拖选，用户切换到另一标签
- **THEN** 系统 SHALL 取消原标签的未完成拖选与自动滚动，SHALL NOT 为其复制
- **THEN** 后续鼠标报告 SHALL NOT 被派发为新标签上旧手势的继续或释放
- **THEN** 不存在未完成拖选的其他标签选区 SHALL NOT 被改变

#### Scenario: 帧更新保留有效拖选
- **WHEN** 正常会话拖选期间由于流式输出、视口滚动或瞬时通知而发布新帧
- **AND** 发起手势的活动会话与 owner 仍然有效
- **THEN** 系统 SHALL 保留该拖选捕获并继续按既有语义处理按住左键的移动和释放

#### Scenario: 选区 owner 失效
- **WHEN** 在途拖选的原 owner 已被替换或不再有效
- **THEN** 系统 SHALL 取消该 owner 的未完成拖选及自动滚动
- **THEN** 系统 SHALL NOT 将其释放或移动交给替代 owner，也 SHALL NOT 因取消复制
