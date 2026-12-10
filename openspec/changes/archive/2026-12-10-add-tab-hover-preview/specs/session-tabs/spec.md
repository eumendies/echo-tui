## ADDED Requirements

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

## MODIFIED Requirements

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
