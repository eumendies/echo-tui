# session-tabs Specification

## Purpose
TBD - created by archiving change add-session-tabs. Update Purpose after archive.
## Requirements
### Requirement: 标签栏常驻与布局
fullscreen 后端 SHALL 在整帧首行渲染常驻标签栏；标签栏 SHALL NOT 因当前是普通输入、命令 surface 还是整屏页面而隐藏。标签栏 SHALL 使用等宽槽位，宽度足够时槽位宽度 SHALL 收敛在 18 至 26 显示列之间并按安全渲染宽度推导，窄终端允许把活动标签槽位压到 18 列以下；活动标签的关闭按钮 SHALL 预留 3 列。活动标签 SHALL 以强调色和加粗表达，运行中的标签 SHALL 以动态亮带表达。等待确认、未读与运行中等运行状态 SHALL 只由标签标题的前景色表达，SHALL NOT 占用槽位列或追加字形：等待确认使用警示色，未读使用成功色，运行中使用正文色。标题放不下时 SHALL 在槽位内裁剪并以省略号标记。活动标签 SHALL 展示关闭按钮；标签栏末尾 SHALL 固定展示新建入口和溢出列表入口。标签栏 SHALL NOT 折行或越过安全渲染宽度。窄终端 SHALL 先缩短标签标题，再收起关闭按钮；新建入口与溢出列表入口只要放得下就 SHALL 保留，因为它们是鼠标下唯一的新建与切换路径，只有连一个可绘制槽位都放不下时 SHALL 才整条收起槽位。存在多个标签时，标签栏 SHALL 优先保留，SHALL NOT 因终端高度不足被省略；系统 SHALL 先压缩会话窗口，再压缩 footer，帧 SHALL 仍恰好等于终端行数。仅当前只有一个标签时，系统 MAY 在终端高度不足时省略标签栏以保持帧合法。inline 后端 SHALL NOT 渲染标签栏。

标签栏的视觉层次 SHALL 分三档，按「活动最亮、运行中居中、空闲最暗」排布：活动标签 SHALL 向主题强调色混合并使用最亮的一档底色，运行中标签 SHALL 使用主题局部底色，空闲标签 SHALL 使用比局部底色更暗一档的底色。相邻两档之间的亮度差 SHALL 不小于一个色阶步长，使相邻 chip 之间存在肉眼可辨的边界；活动标签与运行中标签之间 SHALL 同时具备色相差异。局部底色上方不足一档提亮余量的浅色主题 SHALL 让三档整体下移一档、以局部底色本身作为活动档，SHALL NOT 依赖被着色抵消的提亮。hover SHALL 对三档一致生效，使用比局部底色更偏冷的一档底色，且 SHALL 只改变背景与文字强调，不改变文本内容。运行中亮带 SHALL 使用与底色同色系的中性色并逐帧渐入、由中心向两侧扩散，SHALL 覆盖整个槽位（含状态标记与关闭位），SHALL NOT 使用主题强调色。标签栏 SHALL 只绘制标签与入口自身占用的列，行尾 SHALL 留给终端默认底色，SHALL NOT 把安全渲染宽度整行铺满。新建与溢出入口 SHALL 始终贴在终端默认底色上，hover SHALL 只提亮前景色（与状态栏控件同一效果），SHALL NOT 铺底色。溢出列表打开期间，溢出入口 SHALL 保持强调色。

#### Scenario: 单标签也显示标签栏
- **WHEN** fullscreen 后端只有一个标签且处于普通输入态
- **THEN** 整帧首行 SHALL 显示该标签、新建入口与溢出列表入口
- **THEN** 会话窗口 SHALL 从第二行开始

#### Scenario: 三档底色之间有可辨边界
- **WHEN** 标签栏同时显示一个活动标签、一个后台运行中标签和一个空闲标签
- **THEN** 三者的背景色 SHALL 两两不同
- **THEN** 运行中标签与空闲标签的亮度差 SHALL 不小于一个色阶步长
- **THEN** 活动标签的背景 SHALL 相对运行中标签带有主题强调色的色相偏移
- **THEN** 活动标签与运行中标签重合时（当前标签正在运行）SHALL 仍取活动档底色

#### Scenario: 多标签状态标记
- **WHEN** 一个标签正在运行、另一个标签有未读结果、第三个标签等待审批
- **THEN** 运行中标签 SHALL 显示动态亮带
- **THEN** 未读标签的标题 SHALL 使用未读前景色
- **THEN** 等待审批的标签的标题 SHALL 使用等待确认前景色，且该色 SHALL 区别于未读色
- **THEN** 三种状态 SHALL NOT 通过字形标记表达

#### Scenario: 整屏页面保留标签栏
- **WHEN** 用户打开 `/config`、`/usage` 等整屏页面
- **THEN** 标签栏 SHALL 继续显示在首行
- **THEN** 页面内容 SHALL 从第二行开始，SHALL NOT 覆盖标签栏

#### Scenario: 极窄终端降级
- **WHEN** 安全渲染宽度不足以容纳一个最小标签槽位、新建入口与溢出列表入口
- **THEN** 标签栏 SHALL 只保留裁剪后的活动标签、新建入口与溢出列表入口
- **THEN** 帧 SHALL 仍恰好等于终端总行数

#### Scenario: 空闲标签与悬停层次
- **WHEN** 指针移入一个非活动标签的槽位
- **THEN** 该槽位 SHALL 使用悬停底色，且 SHALL NOT 影响其它槽位
- **THEN** 空闲标签在无悬停时 SHALL 保持比活动标签更暗一档的底色

#### Scenario: 多标签极小高度仍保留标签栏
- **WHEN** 终端高度不足以同时容纳标签栏、会话窗口与 footer，且存在多个标签
- **THEN** 标签栏 SHALL 仍占 1 行并可被鼠标点击
- **THEN** 系统 SHALL 先压缩会话窗口，再压缩 footer，帧 SHALL 仍恰好等于终端总行数

#### Scenario: 单标签可省略标签栏
- **WHEN** 只有一个标签且终端高度不足以容纳标签栏、会话窗口与 footer
- **THEN** 系统 MAY 省略标签栏以保留至少 1 行可用内容
- **THEN** 帧 SHALL 仍恰好等于终端总行数

#### Scenario: inline 不显示标签栏
- **WHEN** 当前后端为 inline
- **THEN** 输出 SHALL 保持既有 inline 形态，SHALL NOT 出现标签栏行

### Requirement: 标签集合与活动标签
fullscreen 会话 SHALL 维护有序标签集合与唯一活动标签。新建标签 SHALL 追加到集合末尾，创建空白会话，并继承新建时活动标签的工作目录；空白标签 SHALL NOT 立即创建 session journal。激活标签 SHALL 把该标签设为活动标签，并把它标记为已读。关闭活动标签后，新活动标签 SHALL 为原下标与剩余标签数减一中的较小者；关闭最后一个标签时系统 SHALL 创建一个新的空标签，SHALL NOT 退出应用。系统 SHALL 在启动时按上次退出时落盘的标签布局恢复标签集合、顺序、活动标签与每个标签的工作目录，恢复规则与失效降级见 `tab-layout-restore`；没有可用布局时 SHALL 只创建一个标签。

#### Scenario: 新建标签
- **WHEN** 用户在活动标签中触发新建
- **THEN** 新标签 SHALL 出现在标签集合末尾并成为活动标签
- **THEN** 新标签的 composer SHALL 为空，session 指针 SHALL 为空
- **THEN** 新标签的工作目录 SHALL 等于触发时活动标签的工作目录

#### Scenario: 关闭活动标签后的焦点
- **WHEN** 标签集合有 4 个标签，活动标签下标为 2，用户关闭该标签
- **THEN** 新活动标签下标 SHALL 为 2（原下标与剩余标签数减一中的较小者）
- **THEN** 被关闭标签的会话记录 SHALL 保留在磁盘上

#### Scenario: 关闭最后一个标签
- **WHEN** 标签集合只有一个标签且用户确认关闭
- **THEN** 系统 SHALL 创建一个新的空白标签并使其成为活动标签
- **THEN** 应用 SHALL NOT 退出

#### Scenario: 启动恢复标签集合
- **WHEN** 用户重新启动 echo-tui，且上次退出时存在可用的标签布局
- **THEN** 系统 SHALL 按原顺序与原活动标签恢复标签集合
- **THEN** 关闭过的标签 SHALL NOT 因恢复而重新出现

#### Scenario: 没有可用布局时单标签启动
- **WHEN** 用户首次启动，或上次布局缺失、损坏、版本不符
- **THEN** 系统 SHALL 只创建一个标签
- **THEN** 系统 SHALL NOT 报告错误

### Requirement: 标签栏鼠标交互
fullscreen 后端 SHALL 为可见标签、活动标签关闭按钮、新建入口与溢出列表入口发布屏幕绝对坐标的可点区域，并声明 hover 高亮语义。标签栏是 fullscreen 的核心交互，SHALL NOT 受 `ui.mouseInteractionEnabled` 关闭影响；即使活动标签正在等待工具审批或用户提问，点击其他标签 SHALL 仍然有效。点击标签 SHALL 激活该标签；点击活动标签关闭按钮 SHALL 请求关闭该标签；点击新建入口 SHALL 新建标签；点击溢出列表入口 SHALL 打开列表；点击标签栏空白区域 SHALL NOT 改变活动标签、草稿或任何焦点。hover SHALL 只改变视觉并请求一次重绘，SHALL NOT 改变活动标签、草稿或滚动位置；非活动标签激活区域的 hover SHALL 另按「标签悬停预览」显示该标签的会话预览，该预览属于视觉反馈，SHALL NOT 使 hover 具备选中或切换语义。标签栏的可见标签、关闭按钮、新建入口和溢出入口 SHALL 均可通过鼠标操作；标签的新建、切换与关闭 SHALL 另由「标签键盘快捷键与动作语义」提供等价键盘入口，关闭确认内部的取消与关闭 SHALL 按「标签关闭确认」具备键盘操作。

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
- **THEN** 悬停非活动标签时 SHALL 另外按「标签悬停预览」显示该标签的会话预览，移出后 SHALL 立即清除
- **THEN** 系统 SHALL NOT 改变活动标签

#### Scenario: 审批期间仍可切换
- **WHEN** 活动标签显示工具审批或用户提问，用户用鼠标点击另一个标签
- **THEN** 该标签 SHALL 成为活动标签
- **THEN** 原审批或提问 SHALL 保持挂起

#### Scenario: 关闭鼠标交互仍可切换
- **WHEN** `ui.mouseInteractionEnabled` 为 false 且用户用鼠标点击标签
- **THEN** 标签栏区域 SHALL 照常发布并可命中
- **THEN** 活动标签 SHALL 切换；会话窗口滚轮与拖选 SHALL 继续可用

### Requirement: 标签悬停预览

fullscreen 后端 SHALL 在指针悬停于**非活动标签的激活区域**时，在标签栏下方显示该标签的会话预览。活动标签、关闭按钮、新建入口与溢出列表入口的 hover SHALL NOT 触发预览。预览 SHALL NOT 改变活动标签、草稿、会话状态、滚动位置或任一标签的渲染缓冲。

预览内容 SHALL 由目标标签当前驻留的已提交记录，按**预览卡片的内宽**（由终端列数推导）、主题与渲染偏好，用主会话窗口同一套投影从尾部排版得到；排版宽度 SHALL 等于卡片内宽，SHALL NOT 先按终端宽度排版再逐行截断。预览 SHALL NOT 为预览另写排版规则，SHALL NOT 读取或复用任何标签的屏幕行缓冲。预览 SHALL NOT 包含流式尾部、待提交消息、banner 与 footer 内容；预览没有 footer 与增量渲染态，因此 SHALL NOT 应用并行子运行的即时过滤与 pending 内部调用过滤——这些记录由活动标签的 footer 承担可见性，在预览里按普通工具块显示。

预览 SHALL 是悬停发生那一刻的快照：同一段悬停期间，目标标签产生新记录、继续流式输出或周期重绘 SHALL NOT 改变预览行。指针离开该激活区域、切换/新建/关闭标签、标签栏浮层打开或目标激活区域消失时，预览 SHALL 在下一次绘制中清除；终端列数、行数或主题变化后，预览 SHALL 按新值重新排版（行与宽度绑定，不能拉伸）；再次悬停 SHALL 重新计算。

预览的排版 SHALL 以预览正文行数为预算从尾部开始并在此之前停止，SHALL NOT 排版预算之外的历史；被预算裁掉的旧内容 SHALL 由首行省略标记表示，整块超出预算时 SHALL 保留最新行。

预览 SHALL 为无边框矩形：宽度 SHALL 取「终端列数减 6」并收敛在安全渲染宽度之内，左右各留 2 列内边距，正文行数 SHALL 不超过会话窗口行数、且不超过「终端行数减 8」；安全宽度不足以容纳 24 列或没有可用会话窗口行时 SHALL NOT 绘制。正文预算被窗口压到只剩一行时 SHALL 直接显示最新一行，SHALL NOT 用省略标记占掉唯一的正文行。预览 SHALL 从标签栏下方首行开始，左边缘 SHALL 对齐被悬停槽位的起始列，越过安全渲染宽度时 SHALL 左移收敛到安全宽度之内。预览 SHALL 使会话前景退焦，SHALL NOT 使标签栏与 footer 退焦，SHALL NOT 改变 footer 行数、会话窗口高度、footer 首个屏幕行或视口偏移。

预览 SHALL NOT 接管焦点：输入光标、会话拖选与视口滚轮 SHALL 继续按原语义工作，预览 SHALL NOT 发布任何可点或可滚轮区域。预览 SHALL NOT 受 `ui.mouseInteractionEnabled` 影响。

标签栏自身浮层（溢出列表、关闭确认）与会话浮层（状态栏菜单、用量卡、通知）SHALL 优先于预览；一帧之内 SHALL NOT 同时出现预览与其它浮层。整屏页面与没有会话窗口的帧 SHALL NOT 显示预览。目标标签没有可预览内容（空白标签、只有不可见记录或只有被裁掉的填充）时 SHALL NOT 绘制预览，SHALL NOT 用占位文案补出一张空卡片。预览 SHALL NOT 出现在 inline 后端与 headless 路径。

#### Scenario: 悬停非活动标签
- **WHEN** 存在两个以上标签，指针移入一个非活动标签的激活区域
- **THEN** 标签栏下方 SHALL 出现该标签的会话预览
- **THEN** 预览内容 SHALL 等于同一投影函数在该标签的卡片内宽下、仅按已提交记录排版出的尾部画面（分组、Markdown、表格、代码与工具块样式一致）
- **THEN** 预览 SHALL NOT 复现该标签自身窗口的 footer、流式尾部与增量渲染态，因此并行子运行与 pending 内部调用 SHALL 按普通工具块显示
- **THEN** 活动标签 SHALL 保持不变

#### Scenario: 悬停活动标签与标签栏入口
- **WHEN** 指针移入活动标签的槽位、关闭按钮、新建入口或溢出列表入口
- **THEN** SHALL NOT 出现会话预览
- **THEN** 这些区域的既有 hover 视觉与点击语义 SHALL 保持不变

#### Scenario: 快照冻结
- **WHEN** 指针停在某个非活动标签上，该标签随后产生新记录或继续流式输出
- **THEN** 预览行 SHALL 保持不变，直到指针离开或悬停目标改变
- **THEN** 系统 SHALL NOT 因该标签的新内容而重排预览

#### Scenario: 移出即恢复
- **WHEN** 指针从被悬停标签移出到标签栏之外的会话区域
- **THEN** 预览 SHALL 立即消失
- **THEN** 会话内容、footer 行数、窗口高度与视口偏移 SHALL 与悬停前完全一致

#### Scenario: 只显示已提交记录
- **WHEN** 目标标签正在流式输出
- **THEN** 预览 SHALL 只包含已提交记录
- **THEN** 流式尾部、待提交消息与 banner SHALL NOT 出现在预览中

#### Scenario: 标签栏浮层优先
- **WHEN** 标签溢出列表或关闭确认打开，指针落在某个标签槽位上
- **THEN** SHALL 只显示该标签栏浮层
- **THEN** SHALL NOT 同时出现会话预览

#### Scenario: 整屏页面不显示预览
- **WHEN** 当前帧由整屏页面接管（无会话窗口），指针移入某个标签槽位
- **THEN** SHALL NOT 出现会话预览
- **THEN** 标签栏的 hover 视觉 SHALL 照常生效

#### Scenario: 极窄与极矮终端降级
- **WHEN** 安全渲染宽度不足以容纳 24 列，或会话窗口没有任何可用行
- **THEN** SHALL NOT 出现会话预览
- **THEN** SHALL NOT 留下浮层矩形、命中区域或退焦效果

#### Scenario: 空标签不预览
- **WHEN** 被悬停标签没有任何可见记录
- **THEN** SHALL NOT 绘制预览，画面与未悬停时一致
- **THEN** SHALL NOT 用占位文案、留白或退焦效果补出一张空卡片

#### Scenario: 悬停期间仍可操作会话
- **WHEN** 预览正在显示，用户在预览覆盖区域内按下左键并拖动
- **THEN** 会话选区 SHALL 按既有语义响应
- **THEN** 预览 SHALL NOT 拦截该手势，也 SHALL NOT 发布自己的区域

### Requirement: 标签溢出列表
当标签数量超过标签栏可见槽位，或用户点击溢出列表入口时，系统 SHALL 以**下拉菜单**形式投影标签列表：菜单 SHALL 右边缘对齐溢出列表入口，SHALL 从入口向左展开，SHALL 只覆盖右侧列区间并把左侧会话片段按显示列保留，SHALL NOT 压暗会话、SHALL NOT 遮挡标签栏。列表 SHALL 按标签顺序展示全部标签、标题与当前标记；点击某个标签行 SHALL 激活该标签并关闭列表；点击列表矩形之外 SHALL 关闭列表并返回会话；再次点击溢出列表入口 SHALL 关闭列表；滚轮 SHALL 移动焦点且 SHALL NOT 提交；hover SHALL 只改变视觉。列表 SHALL NOT 提供分屏动作。列表可见行数 SHALL 由当前帧会话窗口行数决定，且 SHALL 不超过 8 行；窗口足够高时 SHALL 在列表上下各留一行空白。列表宽度 SHALL 为卡片的常规宽度（安全渲染宽度内最多 48 列），SHALL NOT 越出安全渲染宽度；「只遮住自己这一块」由列区间覆盖保证——卡片 SHALL 只替换自己覆盖的列，左侧与右侧的会话片段 SHALL 都保留，SHALL NOT 通过缩小卡片或整行清空实现。列表打开期间关闭确认不得同时存在。列表自身的焦点移动、选择与关闭 SHALL 全部通过鼠标完成。列表打开期间标签键盘快捷键 SHALL 按对应鼠标动作的既有语义执行：激活类快捷键 SHALL 激活目标标签并关闭列表，新建类快捷键 SHALL 新建标签并关闭列表。列表打开期间系统 MAY 继续按既有模态取消语义吞掉 `Esc` 并关闭列表，以避免该按键落到 composer 触发中断，但 SHALL NOT 把 `Esc` 宣传为标签操作或标签快捷键。

#### Scenario: 打开溢出列表
- **WHEN** 用户点击溢出列表入口
- **THEN** 系统 SHALL 显示全部标签的列表，并标出当前活动标签
- **THEN** 列表打开 SHALL NOT 改变活动标签

#### Scenario: 从列表切换标签
- **WHEN** 用户点击列表中的某个标签行
- **THEN** 被点击的标签 SHALL 成为活动标签，列表 SHALL 关闭

#### Scenario: 列表打开时快捷键按点击语义执行
- **WHEN** 标签溢出列表打开，用户按下 `Ctrl+N`
- **THEN** 系统 SHALL 激活下一个标签并关闭列表
- **THEN** 列表在打开期间由滚轮或 hover 产生的焦点行 SHALL NOT 参与该次切换

#### Scenario: 点击列表外
- **WHEN** 列表打开且用户点击列表矩形之外
- **THEN** 列表 SHALL 关闭并返回会话
- **THEN** 系统 SHALL NOT 激活列表中的任何标签

#### Scenario: 悬停高亮列表行本身
- **WHEN** 列表打开且指针移入某个标签行
- **THEN** 该行 SHALL 成为视觉焦点行，页码 SHALL 同步为该行位置
- **THEN** 标签栏 SHALL NOT 因这次悬停而点亮对应槽位
- **THEN** 指针移出后 SHALL 回落到滚轮焦点行

#### Scenario: 再次点击溢出入口
- **WHEN** 列表打开且用户再次点击标签栏的溢出列表入口
- **THEN** 列表 SHALL 关闭并返回会话
- **THEN** 系统 SHALL NOT 改变活动标签

#### Scenario: 滚轮只移动焦点
- **WHEN** 列表打开且指针在列表矩形内滚动滚轮
- **THEN** 系统 SHALL 按滚轮方向移动焦点并在边界处停止
- **THEN** 系统 SHALL NOT 提交切换、关闭列表或滚动底层会话

#### Scenario: 列表不提供分屏
- **WHEN** 用户查看标签列表
- **THEN** 列表 SHALL NOT 显示分屏动作、分屏提示或分屏快捷键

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

### Requirement: 标签标题与运行状态
标签标题 SHALL 优先使用当前会话标题；会话标题尚未生成或为空时 SHALL 显示派生标题或未命名占位。从布局恢复但尚未载入会话的标签 SHALL 使用布局中的标题快照，SHALL NOT 显示为空白标签或「新会话」占位；该标签完成载入后标题 SHALL 改用会话标题。会话标题在后台生成完成后 SHALL 更新标签栏，SHALL NOT 改变活动标签或滚动位置。标签运行状态 SHALL 从该标签自己的 turn/shell 状态派生，未读状态 SHALL 在用户激活该标签时清除，等待审批或提问 SHALL 作为独立于运行和未读的状态。等待确认、未读与运行中 SHALL 只由标签标题的前景色表达，SHALL NOT 占用槽位列或追加字形。

#### Scenario: 标题生成后更新
- **WHEN** 非活动标签的会话标题在后台生成完成
- **THEN** 该标签的可见标题 SHALL 更新
- **THEN** 系统 SHALL NOT 自动切换到该标签

#### Scenario: 待加载标签使用标题快照
- **WHEN** 一个从布局恢复的标签尚未载入会话
- **THEN** 标签栏 SHALL 显示布局中的标题快照
- **THEN** 该标签 SHALL NOT 被显示为新会话

#### Scenario: 载入后改用会话标题
- **WHEN** 待加载标签被激活并完成载入
- **THEN** 标签标题 SHALL 使用载入后的会话标题

#### Scenario: 激活清除未读
- **WHEN** 用户激活一个有未读结果的标签
- **THEN** 该标签的未读标记 SHALL 被清除
- **THEN** 其他标签的未读标记 SHALL 不受影响

#### Scenario: 状态只用前景色区分
- **WHEN** 一个标签既有未读结果又正在运行新的请求
- **THEN** 标签栏 SHALL 按固定优先级（活动 > 等待确认 > 运行中 > 未读 > 悬停 > 空闲）只展示最高的一档
- **THEN** 标签栏 SHALL NOT 为此追加字形或占用槽位列
- **THEN** 状态的判定事实 SHALL NOT 因展示优先级而被清除

### Requirement: 已打开会话的标签去重
系统 SHALL 保证同一已落盘 session 至多由一个标签持有。任何会把标签切换到某个 session 的入口，包括新建标签后恢复、`/resume` 和状态栏会话切换浮层，SHALL 先判定该 session 是否已由某个标签持有；若是，系统 SHALL 关闭入口浮层并激活该标签，SHALL NOT 重复加载 session，也 SHALL NOT 停止当前标签的任务，且 SHALL NOT 向用户报告失败。若目标 session 已由当前标签持有，入口 SHALL 关闭且不改变任何会话状态。由标签布局恢复但尚未载入的 session SHALL 同样计入持有判定：入口命中它时 SHALL 只激活持有它的标签并在那里完成载入，删除入口 SHALL 拒绝删除该 session。空白标签没有 session 身份，SHALL 允许同时存在多个。

#### Scenario: 新标签恢复已打开会话
- **WHEN** 用户在标签 B 中通过恢复入口选择已由标签 A 打开的 session
- **THEN** 系统 SHALL 激活标签 A
- **THEN** 标签 B SHALL 保持原样，SHALL NOT 加载第二份 session

#### Scenario: 恢复入口命中待加载会话
- **WHEN** 标签 A 从布局恢复出的 session 尚未载入，用户在标签 B 中通过恢复入口选择它
- **THEN** 系统 SHALL 激活标签 A 并在那里完成载入
- **THEN** 标签 B SHALL 保持原样，SHALL NOT 加载第二份 session

#### Scenario: 删除待加载会话被拒绝
- **WHEN** 某 session 仍由待加载标签持有，用户请求在 `/resume` 中删除它
- **THEN** 系统 SHALL 拒绝删除并说明该会话正在使用中

#### Scenario: 当前标签重复恢复
- **WHEN** 当前标签选择它已经打开的 session
- **THEN** 入口 SHALL 关闭
- **THEN** 当前会话、草稿与任务 SHALL 保持不变

#### Scenario: 空白标签可以并存
- **WHEN** 用户连续新建多个尚未发送消息的标签
- **THEN** 系统 SHALL 允许多个空白标签同时存在
- **THEN** 系统 SHALL NOT 因缺少 session id 而拒绝新建

### Requirement: inline 与 headless 边界
本能力 SHALL 只作用于 fullscreen 后端。inline 后端 SHALL 保持单标签语义，SHALL NOT 创建标签栏、标签指针区域或额外会话运行时。`--once` headless 路径 SHALL NOT 创建标签集合、标签栏或任何标签生命周期。inline 的会话切换 SHALL 继续只通过 `/resume` 完成。

#### Scenario: inline 不提供标签入口
- **WHEN** 当前后端为 inline
- **THEN** 系统 SHALL NOT 渲染标签栏或发布标签指针区域
- **THEN** 当前 composer、会话与既有键盘语义 SHALL 保持不变

#### Scenario: headless 不受影响
- **WHEN** 用户运行 `echo-tui --once`
- **THEN** 系统 SHALL NOT 创建标签运行时、标签栏或标签注册表
- **THEN** 输出格式、退出码与既有 headless 行为 SHALL 保持不变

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

### Requirement: 标签键盘快捷键与动作语义
`fullscreen` 后端 SHALL 提供以下标签键盘快捷键：`Ctrl+T` 新建标签；`Ctrl+W` 关闭当前标签；`Ctrl+P` 激活上一个标签；`Ctrl+N` 激活下一个标签；`Alt+1`…`Alt+9` 激活第 N 个标签。新建 SHALL 等同于点击新建入口：新标签追加到集合末尾、继承触发时活动标签的工作目录并立即成为活动标签。`Ctrl+P` 与 `Ctrl+N` SHALL 在标签集合内首尾环绕；集合只有一个标签时 SHALL 保持当前活动标签与帧内容不变，SHALL NOT 触发重绘。`Alt+数字` SHALL 在目标序号超出标签集合时无操作，SHALL NOT 回退为其它动作。

`Ctrl+W` SHALL 等同于点击活动标签的关闭按钮：SHALL 走同一条风险判定，标签空闲时 SHALL 直接关闭，存在风险时 SHALL 投影关闭确认卡片并 SHALL NOT 立即关闭；确认卡片的焦点、按键与取消语义见「标签关闭确认」。关闭后的焦点规则 SHALL 与关闭按钮相同；集合只有一个空闲标签时，关闭 SHALL 复刻「新建空标签承载焦点」的既有规则，SHALL NOT 退出应用。

键盘动作 SHALL 复用与鼠标同名动作相同的标签生命周期事务：激活 SHALL 清除目标标签的未读标记、摘挂会话指针并在激活后按当前终端宽度重建帧；新建 SHALL 走同一创建路径。系统 SHALL NOT 为键盘入口引入独立的标签状态、独立的未读判定或第二份标签动作实现。

`Alt+数字` SHALL 只匹配带 ESC 前缀的完整序列；裸数字键 SHALL 继续作为普通文本输入，SHALL NOT 因该绑定改变既有文本语义。`Alt+数字` SHALL 复用既有孤立 `Esc` 的判别窗口：窗口内到达的数字 SHALL 与前置 `Esc` 合并为一次标签直跳，SHALL NOT 额外产生 `Esc` 事件，因此该次 `Esc` SHALL NOT 触发 assistant turn 或 shell 的中断；窗口结束后到达的数字 SHALL 按普通文本处理。系统 SHALL NOT 探测终端是否启用 Option-as-Meta，也 SHALL NOT 因该键位不可用而改变其它键位或给出额外提示。

本组快捷键 SHALL 只在 `fullscreen` 后端生效；`inline` 后端与 headless `--once` 路径 SHALL NOT 获得标签动作。

#### Scenario: Ctrl+T 新建并激活
- **WHEN** 用户在活动标签中按下 `Ctrl+T`
- **THEN** 系统 SHALL 追加一个空白标签并使其成为活动标签
- **THEN** 新标签的 composer、session 指针与工作目录 SHALL 与点击新建入口的结果一致
- **THEN** 原标签的草稿、滚动位置与运行中请求 SHALL 保持不变

#### Scenario: Ctrl+P 与 Ctrl+N 环绕切换
- **WHEN** 标签集合有 3 个标签且活动标签为第一个，用户按下 `Ctrl+P`
- **THEN** 系统 SHALL 激活最后一个标签
- **WHEN** 活动标签为最后一个时用户按下 `Ctrl+N`
- **THEN** 系统 SHALL 激活第一个标签
- **THEN** 两次切换 SHALL NOT 改变任何标签的草稿或滚动位置

#### Scenario: 单标签时顺序切换无操作
- **WHEN** 标签集合只有一个标签，用户按下 `Ctrl+P` 或 `Ctrl+N`
- **THEN** 系统 SHALL 保持当前活动标签与帧内容不变
- **THEN** 系统 SHALL NOT 触发重绘

#### Scenario: Ctrl+W 关闭空闲标签
- **WHEN** 活动标签没有草稿、运行中请求、等待中的提示或后台任务，用户按下 `Ctrl+W`
- **THEN** 该标签 SHALL 被关闭
- **THEN** 焦点 SHALL 按既有规则落到「原下标与剩余末位中的较小者」
- **THEN** 剩余标签的草稿与滚动位置 SHALL 保持不变

#### Scenario: Ctrl+W 在风险标签上先确认
- **WHEN** 活动标签存在未发送草稿，用户按下 `Ctrl+W`
- **THEN** 系统 SHALL 投影关闭确认卡片并 SHALL NOT 立即关闭该标签
- **THEN** 卡片默认焦点 SHALL 位于「取消」
- **WHEN** 用户此时直接按下 `Enter`
- **THEN** 系统 SHALL 取消关闭并保持标签与草稿原样
- **WHEN** 用户先把焦点移到「关闭」再按下 `Enter`
- **THEN** 系统 SHALL 执行关闭事务

#### Scenario: Ctrl+W 关闭最后一个标签
- **WHEN** 标签集合只有一个空闲标签，用户按下 `Ctrl+W`
- **THEN** 系统 SHALL 关闭该标签并创建一个新的空白标签承载焦点
- **THEN** 应用 SHALL NOT 退出

#### Scenario: Alt+数字直跳与越界
- **WHEN** 标签集合有 4 个标签，用户按下 `Alt+3`
- **THEN** 系统 SHALL 激活第 3 个标签
- **WHEN** 用户按下 `Alt+7`
- **THEN** 系统 SHALL 保持当前活动标签不变

#### Scenario: 裸数字仍是文本
- **WHEN** 普通输入态下用户按下 `1`
- **THEN** composer SHALL 插入字符 `1`
- **THEN** 系统 SHALL NOT 把该按键解释为标签切换

#### Scenario: Esc 判别窗口内的数字
- **WHEN** 用户按下 `Esc`，并在窗口结束前按下 `3`
- **THEN** 系统 SHALL 把这两次输入合并为第 3 个标签的直跳
- **THEN** 系统 SHALL NOT 用该次 `Esc` 中断 assistant turn 或 shell
- **WHEN** 用户在窗口结束后才按下 `3`
- **THEN** 系统 SHALL 先交付 `Esc` 的既有语义，再把 `3` 作为普通文本输入

#### Scenario: 键盘新建与鼠标新建同形
- **WHEN** 用户用 `Ctrl+T` 新建标签
- **THEN** 新标签 SHALL 与鼠标新建得到同一形态的空标签
- **THEN** 标签标题投影、未读清除与指针挂载规则 SHALL NOT 因键盘入口而不同

### Requirement: 标签快捷键的输入边界
标签键盘快捷键 SHALL 属于应用外壳级输入边界，与应用级标签浮层共用同一处理顺序：在会话输入链之前被消费。被消费的快捷键 SHALL NOT 进入当前会话的输入链——SHALL NOT 写入 composer、SHALL NOT 改变 interaction mode、SHALL NOT 触发 assistant turn 或 shell 的中断路径、SHALL NOT 被命令面板或整屏页面解释为自身按键。

该边界 SHALL 与鼠标标签交互保持同一可用范围：`Ctrl+T`、`Ctrl+W`、`Ctrl+P`、`Ctrl+N` 与 `Alt+数字` SHALL NOT 受 `ui.mouseInteractionEnabled` 影响，SHALL NOT 被活动标签正在等待的工具审批或用户提问拦截，SHALL NOT 因该标签打开了 command session 或整屏页面而失效。

标签关闭确认处于打开状态时，标签快捷键 SHALL NOT 生效；这些按键 SHALL 被关闭确认消费但 SHALL NOT 被解释为任何动作，关闭确认与目标标签 SHALL 保持原样，包括 `Ctrl+W` SHALL NOT 重复请求关闭。这与鼠标在该状态下点击其它标签无效保持一致。

#### Scenario: 审批期间仍可切换
- **WHEN** 活动标签正在等待工具审批，用户按下 `Ctrl+N`
- **THEN** 系统 SHALL 激活下一个标签
- **THEN** 原审批 SHALL 保持挂起，SHALL NOT 被取消、批准或拒绝

#### Scenario: 整屏页面期间仍可切换
- **WHEN** 活动标签打开了 `/config` 等整屏页面，用户按下 `Alt+2`
- **THEN** 系统 SHALL 激活第 2 个标签
- **THEN** 原标签的页面与编辑草稿 SHALL 完整保留

#### Scenario: 快捷键不进入 composer
- **WHEN** 用户按下 `Ctrl+T`、`Ctrl+W`、`Ctrl+P`、`Ctrl+N` 或 `Alt+数字`
- **THEN** 活动标签的 composer 文本、光标与 input history SHALL 保持不变
- **THEN** `Tab`、`Shift+Tab` 与其它既有快捷键语义 SHALL 不受影响

#### Scenario: 关闭确认期间不响应
- **WHEN** 标签关闭确认打开且用户按下 `Ctrl+T`、`Ctrl+W` 或 `Ctrl+P`
- **THEN** 系统 SHALL NOT 新建、关闭或切换标签
- **THEN** 关闭确认与待关闭标签 SHALL 保持原样

#### Scenario: inline 后端不响应
- **WHEN** 当前后端为 `inline`
- **THEN** 上述按键 SHALL NOT 改变会话、插入文本或改写 interaction mode
- **THEN** inline 的会话切换 SHALL 继续只通过 `/resume` 完成

