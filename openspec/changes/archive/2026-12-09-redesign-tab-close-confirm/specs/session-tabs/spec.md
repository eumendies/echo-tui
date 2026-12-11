## MODIFIED Requirements

### Requirement: 标签栏鼠标交互
fullscreen 后端 SHALL 为可见标签、活动标签关闭按钮、新建入口与溢出列表入口发布屏幕绝对坐标的可点区域，并声明 hover 高亮语义。标签栏是 fullscreen 的核心交互，SHALL NOT 受 `ui.mouseInteractionEnabled` 关闭影响；即使活动标签正在等待工具审批或用户提问，点击其他标签 SHALL 仍然有效。点击标签 SHALL 激活该标签；点击活动标签关闭按钮 SHALL 请求关闭该标签；点击新建入口 SHALL 新建标签；点击溢出列表入口 SHALL 打开列表；点击标签栏空白区域 SHALL NOT 改变活动标签、草稿或任何焦点。hover SHALL 只改变视觉并请求一次重绘，SHALL NOT 改变活动标签、草稿或滚动位置。标签栏的可见标签、关闭按钮、新建入口和溢出入口 SHALL 均可通过鼠标操作；标签的新建与切换 SHALL 另由「标签键盘快捷键与动作语义」提供等价键盘入口，标签关闭 SHALL 仍只由鼠标发起（点击关闭按钮），关闭确认内部的取消与关闭 SHALL 另具备键盘操作，见「标签关闭确认」。

#### Scenario: 点击非活动标签
- **WHEN** 用户点击一个非活动标签的可见区域
- **THEN** 该标签 SHALL 成为活动标签
- **THEN** 原活动标签的草稿与滚动位置 SHALL 完整保留

#### Scenario: 点击关闭按钮
- **WHEN** 用户点击活动标签的关闭按钮
- **THEN** 系统 SHALL 按关闭确认规则处理，SHALL NOT 立即丢弃草稿或中断请求

#### Scenario: hover 只改视觉
- **WHEN** 指针移入或移出标签栏槽位
- **THEN** 系统 SHALL 只更新悬停标签的背景并重绘一次
- **THEN** 系统 SHALL NOT 改变活动标签

#### Scenario: 审批期间仍可切换
- **WHEN** 活动标签显示工具审批或用户提问，用户用鼠标点击另一个标签
- **THEN** 该标签 SHALL 成为活动标签
- **THEN** 原审批或提问 SHALL 保持挂起

#### Scenario: 关闭鼠标交互仍可切换
- **WHEN** `ui.mouseInteractionEnabled` 为 false 且用户用鼠标点击标签
- **THEN** 标签栏区域 SHALL 照常发布并可命中
- **THEN** 活动标签 SHALL 切换；会话窗口滚轮与拖选 SHALL 继续可用

### Requirement: 标签关闭确认
系统 SHALL 在关闭标签前判断该标签是否存在未发送草稿、运行中的 assistant turn、运行中的 shell、等待中的审批或提问、或该会话仍在运行的后台任务。存在任一情况时，系统 SHALL 显示关闭确认，逐条说明将中断的请求或将被停止的任务；不存在任一情况时 SHALL 直接关闭标签，SHALL NOT 显示确认。

关闭确认 SHALL 以**贴住触发入口的卡片**形式投影：卡片 SHALL 从标签栏下方首行开始向下展开，SHALL NOT 覆盖标签栏、footer 与 composer；卡片右边缘 SHALL 对齐目标标签关闭按钮的右沿，目标标签在当前帧没有关闭按钮时 SHALL 右对齐到安全渲染宽度的右沿。卡片宽度 SHALL 收敛在安全渲染宽度内最多 36 列，SHALL NOT 越出安全渲染宽度。卡片 SHALL 只替换自身覆盖的列区间，左邻与右邻的会话片段 SHALL 按显示列保留，SHALL NOT 压暗会话，SHALL NOT 通过清空整行实现覆盖。

卡片内容 SHALL 自上而下为：可选的一行顶部留白、风险原因、一行空白、按钮行、可选的一行底部留白。风险原因 SHALL 逐条一行，最多 3 条；存在第 4 条及以上时，第 3 条末 SHALL 追加省略标记，SHALL NOT 增加第 4 行。按钮行 SHALL 只包含 `取消` 与 `关闭` 两个按钮，两者 SHALL 等宽、相邻居中排列并各自发布可点区域；`取消` SHALL 使用正文色，`关闭` SHALL 使用危险色。

投影高度不足时，系统 SHALL 按固定顺序降级：先去掉底部留白，再去掉顶部留白，再去掉原因与按钮之间的空白行，最后逐条丢弃风险原因（至少保留第一条）；按钮行 SHALL 始终保留。卡片宽度不足以容纳按钮行时，系统 SHALL NOT 绘制卡片正文，SHALL 仍发布覆盖标签栏以下内容区的遮罩，使点击卡片外取消与键盘取消继续有效。

关闭确认 SHALL 接管焦点：隐藏光标与选区、屏蔽底层滚轮与拖选，SHALL NOT 压暗会话。取消与关闭 SHALL 同时支持鼠标与键盘：默认键盘焦点 SHALL 位于 `取消`；`Tab`、`Shift+Tab`、`←`、`→` SHALL 在两个按钮之间切换焦点；`Enter` SHALL 执行当前焦点按钮的动作；`Esc` SHALL 取消。焦点按钮 SHALL 以包含标记与底色的强化方式呈现，指针悬停 SHALL 使用弱于焦点的强调，且 SHALL NOT 改变键盘焦点或 `Enter` 的含义。

点击取消按钮、点击卡片与遮罩之外、或按下 `Esc` SHALL 取消关闭并保持标签、草稿、请求与任务原样；点击关闭按钮或在焦点位于 `关闭` 时按下 `Enter` SHALL 执行关闭事务。关闭确认打开期间，系统 SHALL 消费进程退出键以外的全部按键：上述操作键 SHALL 执行对应动作，其余按键 SHALL NOT 进入活动标签的输入链、SHALL NOT 触发标签动作或改变会话状态，见「标签浮层保留既有键盘透传」。

#### Scenario: 有草稿时确认
- **WHEN** 标签存在非空草稿且用户请求关闭
- **THEN** 系统 SHALL 显示关闭确认并在卡片中逐行列出风险原因
- **WHEN** 用户选择取消
- **THEN** 标签、草稿与光标位置 SHALL 保持不变

#### Scenario: 运行中确认后中断
- **WHEN** 标签正在运行 assistant turn，用户确认关闭
- **THEN** 系统 SHALL 中断该 turn，停止该会话的后台任务，并移除标签
- **THEN** 已落盘的 transcript 记录 SHALL 保留

#### Scenario: 空闲标签直接关闭
- **WHEN** 标签没有草稿、运行中请求、等待中的提示或后台任务
- **THEN** 系统 SHALL 直接关闭标签，SHALL NOT 弹出确认

#### Scenario: 卡片贴住关闭按钮
- **WHEN** 用户点击活动标签的关闭按钮且该标签存在风险
- **THEN** 确认卡片 SHALL 从标签栏下方首行开始，右边缘对齐该关闭按钮的右沿
- **THEN** 卡片 SHALL NOT 覆盖标签栏、footer 与 composer
- **THEN** 卡片左右两侧的会话片段 SHALL 保持可见，会话前景 SHALL NOT 被压暗

#### Scenario: 风险原因逐条列出且不超过三行
- **WHEN** 目标标签同时命中 6 项关闭风险
- **THEN** 卡片 SHALL 只列出前 3 条原因，每行一条
- **THEN** 第 3 条原因末 SHALL 带省略标记，且卡片 SHALL NOT 出现第 4 行原因

#### Scenario: 高度不足时保留按钮行
- **WHEN** 会话窗口行数不足以完整绘制卡片
- **THEN** 系统 SHALL 先去掉底部与顶部留白，再丢弃靠后的风险原因
- **THEN** 按钮行与两个按钮的可点区域 SHALL 保留

#### Scenario: 宽度不足时不绘制卡片正文
- **WHEN** 安全渲染宽度不足以容纳并排的两个按钮
- **THEN** 系统 SHALL NOT 绘制卡片正文，SHALL 保留遮罩
- **THEN** 点击卡片外与按下 `Esc` SHALL 仍取消关闭

#### Scenario: 默认焦点在取消
- **WHEN** 关闭确认打开且用户尚未移动指针或按下方向键
- **THEN** 键盘焦点 SHALL 位于 `取消`，并以强化样式标出
- **WHEN** 用户直接按下 `Enter`
- **THEN** 系统 SHALL 取消关闭并保持标签原样

#### Scenario: 切换焦点并确认关闭
- **WHEN** 关闭确认打开，用户按下 `Tab`、`Shift+Tab`、`←` 或 `→`
- **THEN** 键盘焦点 SHALL 在两个按钮之间移动
- **WHEN** 用户按下 `Enter`
- **THEN** 系统 SHALL 执行当前焦点按钮的动作

#### Scenario: 悬停不改变 Enter 的含义
- **WHEN** 关闭确认打开且键盘焦点在 `取消`，指针移入 `关闭` 按钮
- **THEN** 该按钮 SHALL 只获得悬停强调，键盘焦点 SHALL 保持在 `取消`
- **WHEN** 用户按下 `Enter`
- **THEN** 系统 SHALL 执行 `取消`，SHALL NOT 关闭标签

#### Scenario: 点击外部取消
- **WHEN** 关闭确认打开且用户点击卡片与按钮之外
- **THEN** 系统 SHALL 取消关闭并保持标签原样

#### Scenario: Esc 只取消确认
- **WHEN** 关闭确认打开且用户按下 `Esc`
- **THEN** 系统 SHALL 取消关闭
- **THEN** 系统 SHALL NOT 把该 `Esc` 交给 assistant turn 或 shell 的中断路径

#### Scenario: 模态期间其它按键不进入会话
- **WHEN** 关闭确认打开，用户输入普通字符，或按下标签快捷键、模式循环键与中断键
- **THEN** 该按键 SHALL 被关闭确认消费且 SHALL NOT 产生动作
- **THEN** composer 文本、interaction mode、运行中的 turn、后台任务与会话浮层 SHALL 保持原样

#### Scenario: 进程退出键仍然生效
- **WHEN** 关闭确认打开，用户按下 `Ctrl+C` 或 `Ctrl+D`
- **THEN** 系统 SHALL 按既有退出路径结束应用并清理终端
- **THEN** 该按键 SHALL NOT 被当作取消关闭

### Requirement: 标签浮层保留既有键盘透传
标签溢出列表处于打开状态时，应用外壳 SHALL 优先消费 `Esc` 并关闭该列表；除 `Esc` 与「标签快捷键的输入边界」声明的标签快捷键外，其它语义按键 SHALL 原样继续进入当前活动会话的既有输入链，SHALL NOT 被列表吞掉或转换为标签操作。会话输入链 SHALL 继续按原有优先级处理这些事件，即使当前会话菜单被列表遮住；本规则 SHALL NOT 改变命令、审批、提问或 composer 的行为。

标签关闭确认 SHALL NOT 适用上述透传规则：该卡片持有键盘焦点并赋予 `Enter` 确认语义，SHALL 按「标签关闭确认」的模态规则消费按键，只有进程退出键继续走既有退出路径。两个标签浮层的键盘边界因此不同：列表是只读浏览器，确认是可操作的模态卡片。

#### Scenario: Esc 只关闭应用级浮层
- **WHEN** 标签列表或关闭确认打开且当前会话还存在活跃输入状态，用户按下 `Esc`
- **THEN** 系统 SHALL 关闭标签浮层并消费该事件
- **THEN** 会话 SHALL NOT 因同一事件关闭下层面板或中断 assistant turn

#### Scenario: 列表打开时其它键继续交给会话
- **WHEN** 标签溢出列表打开，用户输入普通字符或按下非 Esc、非标签快捷键的语义按键
- **THEN** 该事件 SHALL 继续交给当前会话的输入链
- **THEN** 系统 SHALL NOT 把该按键解释为标签切换或标签关闭确认

#### Scenario: 关闭确认打开时快捷键不解释为标签动作
- **WHEN** 标签关闭确认打开，用户按下 `Ctrl+P`
- **THEN** 系统 SHALL NOT 切换或新建标签
- **THEN** 该按键 SHALL 被确认卡片消费，SHALL NOT 被解释为取消或确认动作

#### Scenario: 列表遮住会话菜单
- **WHEN** 标签溢出列表遮住仍处于打开状态的会话菜单，且用户按下非 Esc 的按键
- **THEN** 该按键 SHALL 仍按原有会话输入优先级处理
- **THEN** 系统 SHALL NOT 因视觉遮挡自动关闭或重新定义该会话菜单的键盘语义

### Requirement: 标签快捷键的输入边界
标签键盘快捷键 SHALL 属于应用外壳级输入边界，与应用级标签浮层共用同一处理顺序：在会话输入链之前被消费。被消费的快捷键 SHALL NOT 进入当前会话的输入链——SHALL NOT 写入 composer、SHALL NOT 改变 interaction mode、SHALL NOT 触发 assistant turn 或 shell 的中断路径、SHALL NOT 被命令面板或整屏页面解释为自身按键。

该边界 SHALL 与鼠标标签交互保持同一可用范围：`Ctrl+T`、`Ctrl+P`、`Ctrl+N` 与 `Alt+数字` SHALL NOT 受 `ui.mouseInteractionEnabled` 影响，SHALL NOT 被活动标签正在等待的工具审批或用户提问拦截，SHALL NOT 因该标签打开了 command session 或整屏页面而失效。

标签关闭确认处于打开状态时，标签快捷键 SHALL NOT 生效；这些按键 SHALL 被关闭确认消费但 SHALL NOT 被解释为任何动作，关闭确认与目标标签 SHALL 保持原样。这与鼠标在该状态下点击其它标签无效保持一致。

#### Scenario: 审批期间仍可切换
- **WHEN** 活动标签正在等待工具审批，用户按下 `Ctrl+N`
- **THEN** 系统 SHALL 激活下一个标签
- **THEN** 原审批 SHALL 保持挂起，SHALL NOT 被取消、批准或拒绝

#### Scenario: 整屏页面期间仍可切换
- **WHEN** 活动标签打开了 `/config` 等整屏页面，用户按下 `Alt+2`
- **THEN** 系统 SHALL 激活第 2 个标签
- **THEN** 原标签的页面与编辑草稿 SHALL 完整保留

#### Scenario: 快捷键不进入 composer
- **WHEN** 用户按下 `Ctrl+T`、`Ctrl+P`、`Ctrl+N` 或 `Alt+数字`
- **THEN** 活动标签的 composer 文本、光标与 input history SHALL 保持不变
- **THEN** `Tab`、`Shift+Tab` 与其它既有快捷键语义 SHALL 不受影响

#### Scenario: 关闭确认期间不响应
- **WHEN** 标签关闭确认打开且用户按下 `Ctrl+T` 或 `Ctrl+P`
- **THEN** 系统 SHALL NOT 新建或切换标签
- **THEN** 关闭确认与待关闭标签 SHALL 保持原样

#### Scenario: inline 后端不响应
- **WHEN** 当前后端为 `inline`
- **THEN** 上述按键 SHALL NOT 改变会话、插入文本或改写 interaction mode
- **THEN** inline 的会话切换 SHALL 继续只通过 `/resume` 完成
