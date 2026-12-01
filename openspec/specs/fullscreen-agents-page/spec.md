# fullscreen-agents-page Specification

## Purpose
TBD - created by archiving change add-fullscreen-agents-page. Update Purpose after archive.
## Requirements
### Requirement: `agents` surface 以整屏页面呈现
fullscreen 后端 SHALL 将 `agents` command surface 以整屏页面呈现：页面行 SHALL 占满终端全部行数，SHALL NOT 在同屏保留会话窗口、composer、status line 或 footer 首行槽位。呈现方式 SHALL 由渲染后端按 surface kind 选择，surface 数据与 command handler SHALL NOT 携带呈现方式字段，SHALL NOT 因渲染后端不同改变条目集合、焦点标识、草稿或按键语义。inline 后端 SHALL 继续渲染既有 `/agents` footer 卡片，其可见输出 SHALL 与迁移前逐字节一致。

#### Scenario: fullscreen 打开 Agent 管理
- **WHEN** fullscreen 后端渲染 `agents` surface
- **THEN** 屏幕 SHALL 只显示 Agent 管理页面
- **THEN** 页面 SHALL NOT 显示会话窗口、composer、status line 与「回到底部」控件
- **THEN** 帧长 SHALL 恰好等于终端行数

#### Scenario: handler 不感知后端
- **WHEN** 同一个 `agents` command session 分别在 inline 与 fullscreen 下渲染
- **THEN** 两个后端 SHALL 消费同一份 surface 数据
- **THEN** command handler SHALL NOT 读取渲染后端或终端尺寸来决定行为

#### Scenario: inline 输出不变
- **WHEN** inline 后端渲染任意层级的 `agents` surface
- **THEN** 可见输出 SHALL 与迁移前的 `/agents` 卡片一致
- **THEN** 系统 SHALL NOT 因页面注册改变 inline 的预算、边框或提示

### Requirement: 页面外壳与来源 Tab strip
页面 SHALL 在固定行号上依次给出标题、层级次要行、上分隔线、空行、栏头、主体、下分隔线与末行键位提示；页面首行 SHALL 是标题，SHALL NOT 渲染页眉、产品名或标题之前的空行。页面标题 SHALL 直接使用 surface 提供的层级标题，SHALL NOT 解析或重写该字符串；列表层级还 SHALL 在宽度允许时于右侧追加当前范围统计，放不下时统计整块让位给标题。列表层级的层级次要行 SHALL 是来源 Tab strip，展示 surface 提供的四个固定范围；当前范围 SHALL 以整块背景高亮与高亮文本呈现，其他范围 SHALL 使用弱化文本，SHALL NOT 使用方括号包裹当前范围。非列表层级的次要行 SHALL 留空。任一渲染行 SHALL NOT 超出安全渲染宽度。

#### Scenario: 列表层级的标题与 Tab strip
- **WHEN** 页面渲染列表层级
- **THEN** 首行 SHALL 显示 surface 提供的层级标题与范围统计
- **THEN** 次行 SHALL 显示四个来源范围，当前范围整块高亮
- **THEN** 页面 SHALL NOT 用 `[标签]` 表达当前范围

#### Scenario: 子层级的标题
- **WHEN** 页面渲染详情、表单、工具、Skills 或确认层级
- **THEN** 首行 SHALL 显示 surface 提供的该层级标题
- **THEN** 页面 SHALL NOT 渲染 Tab strip，SHALL NOT 在标题前拼接自定义面包屑

#### Scenario: 行宽不越界
- **WHEN** 页面在任意宽度下渲染，且 Agent 名称、描述或诊断超出栏宽
- **THEN** 任一渲染行 SHALL NOT 超出安全渲染宽度
- **THEN** 超宽文本 SHALL 在所属栏宽内截断而不是折行

### Requirement: 列表层级的主从双栏与选中项摘要
列表层级的主体 SHALL 在安全宽度足够时左右分栏：左栏为 Agent 窗口与栏头（含焦点项计数），右栏为当前选中项摘要与栏头；摘要 SHALL 复用与 inline 卡片相同的投影（标题与状态、来源元数据、策略字段、描述、诊断）与截断规则。分栏所需的最小正文宽度与左栏比例 SHALL 与 inline 面板共用同一份推导，SHALL NOT 在面板仍堆叠的更窄处提前分栏。安全宽度不足时主体 SHALL 改为上下堆叠：Agent 窗口在上，带明确分区标题的摘要在下，SHALL 保留当前焦点项与核心摘要。两种布局 SHALL 使用相同的条目集合、领域选中标识与摘要数据，并 SHALL 在终端 resize 后保持 `activeTab`、选中标识、草稿与当前层级。

#### Scenario: 宽屏主从分栏
- **WHEN** 列表层级在满足分栏断点的终端渲染
- **THEN** 左栏 SHALL 显示 Agent 窗口与焦点项计数
- **THEN** 右栏 SHALL 显示当前选中项的状态、来源、策略字段与描述
- **THEN** 左右栏 SHALL 用竖线分隔，长文本在各自栏宽内裁剪

#### Scenario: 窄屏上下堆叠
- **WHEN** 列表层级在低于分栏断点的终端渲染
- **THEN** 主体 SHALL 在 Agent 窗口下方显示带分区标题的摘要
- **THEN** 当前焦点项与核心摘要 SHALL 保持可见

#### Scenario: 分栏断点与面板一致
- **WHEN** 同一份 `agents` surface 分别在面板（正文宽度低于 87 列）与页面呈现
- **THEN** 两者 SHALL 都使用上下堆叠布局，SHALL NOT 出现面板堆叠而页面分栏

#### Scenario: resize 保持选择
- **WHEN** 用户在宽屏与窄屏之间调整终端
- **THEN** 页面 SHALL 切换分栏或堆叠投影
- **THEN** command session 的 `activeTab`、选中标识、草稿与当前层级 SHALL 保持不变

#### Scenario: 选中动作行
- **WHEN** 焦点位于「新建 Agent」动作行
- **THEN** 摘要区 SHALL 展示该动作的说明而不是先前选中 Agent 的策略

### Requirement: 摘要区折行显示选中定义正文
列表层级 SHALL 在摘要字段之后、以独立标签行起，按当前呈现的正文宽度折行显示当前选中自定义 Agent 的 Markdown 正文：分栏呈现使用右栏宽度，上下堆叠呈现使用单栏宽度。surface 携带的 SHALL 是有界正文预览而不是整篇定义正文，预览上限由 command 层限制，被截断时 SHALL 在预览末行标注未预览的字符数；渲染层 SHALL NOT 每帧折行整篇正文。正文 SHALL 保留自身的换行并在放不下时按行截断，末行 SHALL 标注未显示的行数。正文行 SHALL NOT 超出所在栏宽，SHALL NOT 覆盖列表或底部规则。摘要与正文共享可用行数时，正文块 SHALL 保留保底行数，SHALL NOT 因摘要过长而整块消失。内置 Agent 的 prompt 不由表面提供，因此 SHALL NOT 虚构正文。展开正文 SHALL NOT 改变条目集合、选中标识或按键语义。

#### Scenario: 分栏呈现显示折行正文
- **WHEN** 分栏呈现选中一个带 Markdown 正文的自定义 Agent
- **THEN** 右栏 SHALL 在摘要字段之后显示 `正文` 标签与折行后的正文
- **THEN** 正文中的每一处换行 SHALL 另起一行显示，而不是拼进一行摘要

#### Scenario: 正文超出可用行数
- **WHEN** 折行后的正文行数超过可用剩余行数
- **THEN** 页面 SHALL 显示可用行并在末行标注还有多少行未显示

#### Scenario: 堆叠呈现同样显示正文
- **WHEN** 页面处于上下堆叠布局且选中的是带正文的自定义 Agent
- **THEN** 页面 SHALL 在摘要字段之后按单栏宽度折行显示正文
- **THEN** 列表条目不足时省下的行 SHALL 交给正文，而不是留空

#### Scenario: 内置 Agent 不虚构正文
- **WHEN** 选中的是内置 Agent
- **THEN** 页面 SHALL NOT 显示正文块
- **THEN** 摘要字段与诊断 SHALL 保持原有呈现

#### Scenario: 正文超过预览上限
- **WHEN** 选中的自定义 Agent 正文超过预览上限
- **THEN** surface SHALL 只携带预览并标注未预览的字符数
- **THEN** 页面 SHALL 正常渲染该预览，SHALL NOT 因整篇正文体积改变布局

#### Scenario: 长摘要不挤掉正文
- **WHEN** 摘要字段、描述与诊断折行后占满可用行数
- **THEN** 页面 SHALL 仍为正文块保留保底行数
- **THEN** 摘要自身 SHALL 按预算截断并标注剩余行数

### Requirement: 页面摘要折行而不是按栏宽截断
列表层级的摘要在整屏页面中 SHALL 按当前栏宽流式排布：短字段 SHALL 共用一行，放不下的字段与描述 SHALL 折行显示，SHALL NOT 因为栏宽不足而把描述压成带省略号的单行。折行 SHALL 优先在单词边界断开；单个不含空白的值（路径、模型标识）SHALL 保留尾部并用省略号标记被省略的前缀，SHALL NOT 在 token 中间折行。摘要总行数超过可用行数时 SHALL 在末行标注剩余行数。inline 面板 SHALL 保持既有单行摘要投影，不因本规则改变输出。

#### Scenario: 长描述折行
- **WHEN** 选中项的描述宽于摘要栏宽
- **THEN** 页面 SHALL 把描述折成多行显示完整内容
- **THEN** 折行 SHALL 在单词边界发生，拼接各行后与原文一致

#### Scenario: 长路径保留尾部
- **WHEN** 摘要字段的值是不含空白的超长路径或标识
- **THEN** 该字段 SHALL 保持单行并保留尾部，前缀用省略号标记

#### Scenario: 摘要超出可用行数
- **WHEN** 折行后的摘要行数超过该栏可用行数
- **THEN** 页面 SHALL 显示可用行并在末行标注还有多少行未显示

#### Scenario: 面板输出不受影响
- **WHEN** inline 面板渲染同一份摘要
- **THEN** 面板 SHALL 继续显示单行摘要投影与既有省略号

### Requirement: 详情与表单层级的行投影
详情、表单、工具、Skills 与确认层级 SHALL 在主体内渲染按 `group` 分组的焦点窗口：当前焦点项 SHALL 始终可见，窗口外存在条目时 SHALL 显示带方向与数量的更多提示，分区标题 SHALL 不参与焦点索引且 SHALL 计入主体行数预算。只读字段、开关、可编辑字段与动作行 SHALL 保持可辨识的视觉角色，危险动作 SHALL 使用危险语气。`tools` 与 `skills` 多选 SHALL 用实心/空心标记表达勾选状态，确认层级 SHALL 把默认取消排在执行动作之前。系统提示、错误与成功反馈 SHALL 以各自语气显示且 SHALL NOT 挤掉焦点项。

#### Scenario: 详情分区与焦点
- **WHEN** 页面渲染 Agent 详情
- **THEN** 主体 SHALL 显示身份、运行策略、能力与权限、操作等分区
- **THEN** 当前焦点行 SHALL 用焦点竖条与高亮表达
- **THEN** 分区标题 SHALL NOT 被当作可选行

#### Scenario: 多选与确认
- **WHEN** 页面渲染工具多选或删除确认
- **THEN** 多选行 SHALL 用实心/空心标记表达勾选状态
- **THEN** 确认层级 SHALL 把默认取消排在第一行，危险动作使用危险语气

#### Scenario: 消息不挤掉焦点
- **WHEN** 页面同时显示系统提示、错误或成功反馈
- **THEN** 当前焦点行 SHALL 仍在主体内可见
- **THEN** 消息 SHALL 以 warning、danger、success 语气区分

### Requirement: 页面内的真实光标
当当前焦点是行内文本字段或 instructions 编辑器时，页面 SHALL 返回可见光标，并把光标行列指向文本当前位置。行内字段的光标列 SHALL 由页边距、标签列宽与值列视窗偏移共同决定；instructions 的光标行 SHALL 由主体首行与逻辑行窗口起点共同决定。两种投影 SHALL 与 inline 卡片使用同一份编辑器视窗实现，SHALL NOT 各自计算字符宽度。焦点不在文本编辑时页面 SHALL 隐藏光标。

#### Scenario: 行内字段编辑
- **WHEN** 用户在表单中对 name 或 description 按 Enter 进入编辑
- **THEN** 页面 SHALL 显示光标
- **THEN** 光标列 SHALL 落在当前字符位置，左右移动与折行后仍然正确

#### Scenario: instructions 编辑
- **WHEN** 用户在 instructions 编辑器中移动光标
- **THEN** 页面 SHALL 按逻辑行窗口滚动并保持光标行可见
- **THEN** 光标行 SHALL 只由主体首行与窗口起点推导

#### Scenario: 非编辑状态隐藏光标
- **WHEN** 当前层级没有文本编辑焦点
- **THEN** 页面 SHALL 隐藏光标

### Requirement: 页面预算与极小终端降级
页面主体高度 SHALL 由终端行数减去页面固定外壳行数推导，且渲染器与视图端口 SHALL 使用同一份推导。列表层级的栏头与主体之间 SHALL 保留一行空白，因此列表主体高度比同一终端的子层级少一行；子层级没有栏头，主体 SHALL 紧接标题区空行开始。`agents` 页面 SHALL NOT 声明内容滚动，因此视图端口 SHALL NOT 为该 surface 产生非零滚动上界。当终端列数或行数不足以容纳页面外壳与至少一行主体时，页面 SHALL 退化为单行尺寸提示（包含调整终端尺寸的建议与退出键），SHALL NOT 输出越界内容或半截布局，且 `Esc` SHALL 仍可逐层返回或关闭。

#### Scenario: 主体高度同源
- **WHEN** 页面在任一终端行数下渲染
- **THEN** 实际主体行数 SHALL 等于页面预算推导的结果
- **THEN** 渲染器与视图端口 SHALL NOT 各自维护一份外壳行数

#### Scenario: 栏头与主体之间留空行
- **WHEN** 页面渲染列表层级
- **THEN** 栏头下一行 SHALL 是空行
- **THEN** 列表与摘要内容 SHALL 从该空行之后开始

#### Scenario: 页面不产生滚动
- **WHEN** 视图端口为 `agents` 页面计算滚动上界
- **THEN** 上界 SHALL 为零
- **THEN** 方向键 SHALL 只移动焦点，SHALL NOT 滚动内容

#### Scenario: 终端过小
- **WHEN** 终端列数或行数低于页面最小尺寸
- **THEN** 页面 SHALL 只显示一行尺寸提示
- **THEN** 用户按 `Esc` SHALL 仍能退出当前层级

### Requirement: 页面键位提示复用共享来源
页面末行 SHALL 渲染由 render 层依据 surface 种类与当前层级派生的键位提示，SHALL NOT 使用 demo 的独立键位文案。提示文案 SHALL 与 inline 卡片来自同一份来源，页面只负责安全宽度裁剪与弱化着色。surface 数据与 command handler SHALL NOT 携带提示文案。

#### Scenario: 提示随层级变化
- **WHEN** 页面在列表、详情、表单、多选与确认层级之间切换
- **THEN** 末行提示 SHALL 跟随当前层级可用的键位
- **THEN** 提示 SHALL NOT 列出该层级不可用的动作

#### Scenario: 提示与卡片一致
- **WHEN** 同一层级分别以页面与卡片呈现
- **THEN** 两者的键位提示文案 SHALL 相同

### Requirement: 页面本轮不发布指针区域
页面 SHALL NOT 发布点击区域或滚轮区域，`agents` command handler SHALL NOT 声明指针或滚轮处理能力。因此鼠标交互启用时，`/agents` 页面 SHALL NOT 因鼠标点击或滚轮改变焦点、选中项或层级；键盘语义 SHALL NOT 受此限制。

#### Scenario: 点击与滚轮无效
- **WHEN** 用户在 Agent 管理页面上点击列表行或滚动滚轮
- **THEN** 页面焦点、选中项与层级 SHALL 保持不变
- **THEN** 系统 SHALL NOT 因此触发任何管理动作

#### Scenario: 键盘不受影响
- **WHEN** 用户在页面上使用方向键、Tab、Enter 与 Esc
- **THEN** 系统 SHALL 按既有管理语义处理

