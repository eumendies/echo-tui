# fullscreen-page-surfaces Specification

## Purpose
TBD - created by archiving change add-fullscreen-resume-page. Update Purpose after archive.
## Requirements
### Requirement: 整屏页面占满整帧
fullscreen 后端 SHALL 支持 command surface 以整屏页面呈现：标签栏可见时，页面 SHALL 占据第 2 行至末行；仅当只有一个标签且标签栏因终端过小而省略时，页面 SHALL 占据全部行。页面呈现时系统 SHALL NOT 在同屏保留会话窗口、composer、status line 或 footer 首行槽位。页面逐行内容 SHALL 遵守安全渲染宽度，帧长 SHALL 恒等于终端行数。页面关闭后 SHALL 恢复打开前的会话窗口、footer、视口位置与标签栏状态。

#### Scenario: 打开页面
- **WHEN** 一个已迁移的 surface 在 fullscreen 后端打开且标签栏可见
- **THEN** 页面 SHALL 从屏幕第 2 行开始显示，直到末行
- **THEN** 系统 SHALL NOT 渲染会话窗口、输入框、状态行与「回到底部」控件
- **THEN** 帧长 SHALL 仍恰好等于终端行数

#### Scenario: 单标签且标签栏省略时占满全屏
- **WHEN** 只有一个标签且终端高度过小使标签栏被省略，一个已迁移的 surface 打开
- **THEN** 页面 SHALL 占据全部行
- **THEN** 帧长 SHALL 仍恰好等于终端行数

#### Scenario: 页面关闭后恢复
- **WHEN** 用户从页面退出
- **THEN** 会话窗口、footer 与标签栏 SHALL 恢复为打开前的内容
- **THEN** 系统 SHALL NOT 丢失行缓冲中的已提交行

#### Scenario: 页面态不发布会话窗口区域
- **WHEN** 页面正在显示
- **THEN** 系统 SHALL NOT 发布会话窗口的选区区域与视口滚轮区域
- **THEN** 页面自己的可点与可滚区域 SHALL 继续按 footer 相对行发布，由整帧层加上标签栏偏移
- **THEN** 页面区域 SHALL NOT 覆盖标签栏

### Requirement: 页面预算与滚动上界同源
页面的主体高度 SHALL 由终端行数减去标签栏占用行数与页面固定外壳行数得到；标签栏可见时 SHALL 扣减 1 行，标签栏省略时 SHALL NOT 扣减。视图端口计算滚动上界与一屏行数时 SHALL 使用与当前呈现方式相同的主体高度与相同的「内容 → 可见行」推导；command handler SHALL NOT 读取终端行列数或自行计算上界。终端尺寸变化后 SHALL 用同一份推导重新钳制偏移。同屏呈现多个列表的页面（例如 `/usage` 的日期栏与模型栏）SHALL 为每一栏给出各自的上界与一屏行数，栏位 SHALL 从 surface 声明的活动项推导，且两栏 SHALL 来自同一份主体高度推导。同一页面内主体区块高度不同时（例如 `/copy` 的列表栏与预览栏），两处高度 SHALL 由同一份页面行号常量推导，滚动上界 SHALL 使用较矮区块对应的行数。同一页面内视图模式改变可见行数时（例如 `/diff` 的 unified 与 split），滚动上界 SHALL 使用当前视图模式下的同一份行投影推导。

#### Scenario: 标签栏占用后主体预算
- **WHEN** fullscreen 页面打开且标签栏可见
- **THEN** 页面主体高度 SHALL 比无标签栏时少 1 行
- **THEN** 滚动上界与一屏行数 SHALL 使用该主体高度

#### Scenario: 分页滚动不越过末行
- **WHEN** 用户在页面内容区连续按 PageDown
- **THEN** 最后一屏 SHALL 停在内容末行
- **THEN** 系统 SHALL NOT 出现整屏空白或越界偏移

#### Scenario: 高度变化后重新钳制
- **WHEN** 终端行数变化导致页面主体高度或标签栏可见性改变
- **THEN** 视图端口 SHALL 按新的主体高度重新计算上界
- **THEN** 当前偏移 SHALL 被钳制到新上界内

#### Scenario: 多栏页面的栏位预算
- **WHEN** 页面同屏呈现两栏且两栏主体高度不同
- **THEN** 视图端口 SHALL 按 surface 声明的活动栏返回该栏的上界与一屏行数
- **THEN** 两栏 SHALL NOT 各自维护一份主体高度

#### Scenario: 单页内列表与预览高度不同
- **WHEN** 页面左栏列表与右栏预览的可用行数不同（例如 `/copy`）
- **THEN** 两处高度 SHALL 由同一份页面行号推导
- **THEN** 可滚动区块 SHALL 使用自身可用行数作为滚动上界的分母

#### Scenario: 视图模式改变详情行数
- **WHEN** 页面详情在 unified 与 split 之间切换导致物理行数变化（例如 `/diff`）
- **THEN** 视图端口 SHALL 按新模式的同一份投影重新计算上界
- **THEN** 当前偏移 SHALL 被钳制到新上界内

### Requirement: 按 surface kind 的页面渲染分派
fullscreen 后端 SHALL 以 surface `kind` 为键选择页面渲染器；未迁移的 kind SHALL 继续复用既有共享面板渲染器。surface 数据 SHALL NOT 携带呈现方式字段，command handler SHALL NOT 感知渲染后端或终端尺寸。inline 后端的输出 SHALL 不受分派逻辑影响。

#### Scenario: 已迁移的 surface 走页面
- **WHEN** fullscreen 后端渲染已迁移的 surface
- **THEN** 系统 SHALL 使用页面渲染器
- **THEN** 该 surface 的 handler SHALL NOT 因后端不同而改变行为或数据

#### Scenario: 未迁移的 surface 仍走面板
- **WHEN** fullscreen 后端渲染未迁移的 surface
- **THEN** 系统 SHALL 继续使用既有面板渲染器
- **THEN** 面板预算、首行槽位与 status line 行为 SHALL 保持不变

### Requirement: 页面键位提示
页面 SHALL 在最后一行生成键位提示，内容由渲染层依据 surface 种类与当前状态派生，并按可用宽度降级（依次收起次要动作与说明）。surface 数据与 command handler SHALL NOT 携带提示文案。

#### Scenario: 提示随宽度降级
- **WHEN** 终端宽度变窄导致完整提示放不下
- **THEN** 系统 SHALL 依次收起次要动作，只保留主操作与退出提示
- **THEN** 提示 SHALL NOT 超出安全渲染宽度

#### Scenario: 提示只描述当前可用键位
- **WHEN** 页面处于删除确认等子状态
- **THEN** 提示 SHALL 只列出该状态实际可用的按键
- **THEN** 系统 SHALL NOT 列出该状态不可用的动作

### Requirement: 页面内的指针与焦点语言
页面内的列表行 SHALL 使用 footer 相对行坐标发布可点区域，且 SHALL 只覆盖当前可见的语义项；页面内的可滚区域 SHALL 限定在该页面声明的列区间。页面 SHALL 复用共享 focus 语言：`▌` 表达当前焦点项，`selectionBackground` 与高亮文本表达当前焦点行。

页面内列表行的可点区域 SHALL 声明 hover 高亮语义：hover SHALL 只改变被悬停行的视觉表现并请求一次重绘，SHALL NOT 派发处理器、修改选中项、加载或刷新预览、重置滚动偏移，也 SHALL NOT 写入 command session 或任何持久化状态。被悬停的非选中行 SHALL 使用与 status line 浮层同源的轻微底色；当前选中行 SHALL 保持焦点条与 `selectionBackground`，选中视觉 SHALL 优先于 hover 视觉。

页面列表行的左键点击 SHALL 分两级：首次点击一个当前未选中的可见项 SHALL 只把它设为当前选中项，并按该页面既有规则把焦点交给列表、刷新预览或详情、重置内容偏移，SHALL NOT 执行该页面的提交动作；再次点击当前已选中项 SHALL 执行该页面定义的提交动作。页面未定义提交动作时，第二级点击 SHALL 保持幂等，SHALL NOT 关闭页面或产生业务副作用。两级判定 SHALL 以「命中项是否已是当前选中项」为准，SHALL NOT 依赖点击次数计数或时间窗口。

页面的可选中列表列 SHALL 在列区间内发布滚轮区域：页面列表没有独立的视觉偏移，因此滚轮 SHALL 与方向键走同一条路径逐项移动当前项、把焦点交给该列表并按页面规则刷新预览或详情，SHALL NOT 执行提交动作、SHALL NOT 改变勾选集合；到达边界时 SHALL 保持选中项、焦点、偏移与预览请求不变。右栏预览/详情各自的滚轮区域 SHALL 只滚动自身内容。列表列与右栏的滚轮区域 SHALL NOT 重叠。

#### Scenario: hover 只高亮
- **WHEN** 用户把鼠标移到页面列表中一个可见项上
- **THEN** 系统 SHALL 只记录该行的 hover 身份并请求一次重绘
- **THEN** 系统 SHALL NOT 修改选中项、预览内容、滚动偏移或 command session 状态

#### Scenario: 首次点击只选中
- **WHEN** 用户左键点击页面列表中一个当前未选中的可见项
- **THEN** 系统 SHALL 把该页面列表设为焦点并选中该项，按页面规则刷新预览或详情
- **THEN** 系统 SHALL NOT 执行该页面的提交动作

#### Scenario: 再次点击提交
- **WHEN** 用户左键点击页面列表中当前已选中的可见项
- **THEN** 系统 SHALL 执行该页面定义的提交动作

#### Scenario: 未定义提交动作时第二级保持幂等
- **WHEN** 页面没有定义提交动作，用户连续点击同一可见项
- **THEN** 系统 SHALL 保持该项选中与焦点不变
- **THEN** 系统 SHALL NOT 关闭页面或写入业务状态

#### Scenario: 选中视觉优先
- **WHEN** 指针停在当前选中的列表行上
- **THEN** 该行 SHALL 保持焦点条与 `selectionBackground`
- **THEN** 系统 SHALL NOT 用 hover 底色覆盖选中样式

#### Scenario: 列表列滚轮移动当前项
- **WHEN** 用户在页面列表列区间滚动
- **THEN** 系统 SHALL 按方向逐项移动当前选中项，列表窗口随选中项平移
- **THEN** 系统 SHALL NOT 执行该页面的提交动作，也 SHALL NOT 改变勾选集合

#### Scenario: 右栏滚轮不移动当前项
- **WHEN** 用户在页面的预览/详情列区间滚动
- **THEN** 系统 SHALL 只滚动该栏内容并取得该栏焦点
- **THEN** 当前选中项 SHALL 保持不变

#### Scenario: 页面装饰行不可命中
- **WHEN** 用户左键点击页面列表中的栏头、空行、溢出提示或未显示的项
- **THEN** 系统 SHALL NOT 命中任何语义项
- **THEN** 选中项、预览与滚动偏移 SHALL 保持不变

#### Scenario: 滚轮只作用于声明区域
- **WHEN** 用户在页面声明的可滚列区间使用滚轮
- **THEN** 系统 SHALL 滚动该区域的内容
- **THEN** 系统 SHALL NOT 因滚轮改变页面的选中项或焦点，除非该 surface 明确如此声明

### Requirement: 极小终端降级
当终端列数或行数不足以容纳页面外壳与至少一行主体时，页面 SHALL 退化为单行提示（包含调整终端尺寸的建议与退出键），SHALL NOT 输出越界内容或半截布局。该降级 SHALL 保持 `Esc` 可退出。

#### Scenario: 终端过小
- **WHEN** 页面渲染时终端列数小于外壳所需最小宽度或行数小于最小高度
- **THEN** 页面 SHALL 只显示一行尺寸提示
- **THEN** 用户按 `Esc` SHALL 仍能退出该 surface

### Requirement: 页面外壳不渲染页眉
fullscreen 整屏页面的外壳 SHALL NOT 渲染页眉行：页面首行 SHALL 是页面标题，SHALL NOT 出现产品名行、命令面包屑或标题之前的空行。省下的行 SHALL 全部还给页面主体。该规则对全部已迁移页面一致适用，无限定某个 surface；inline 面板的标题框与状态行不受本规则影响。

#### Scenario: 页面首行即标题
- **WHEN** 任一已迁移 surface 以整屏页面呈现
- **THEN** 第一行 SHALL 显示该页面的标题
- **THEN** 页面 SHALL NOT 出现产品名、命令面包屑或前置空行

#### Scenario: 省下的行交给主体
- **WHEN** 页面的主体高度由其行号推导
- **THEN** 主体高度 SHALL 比带页眉的版式多出页眉与其前后空行占用的行数
- **THEN** 滚动上界 SHALL 按新的主体高度重新推导，不保留带页眉时的预算

#### Scenario: 不同页面共用同一外壳
- **WHEN** 检查 `/resume`、删除确认、`@` 文件选择器、`/usage`、`/copy` 与 `/diff` 页面
- **THEN** 六者 SHALL 都在首行显示标题，且都不含页眉
- **THEN** 各页面的页边距与分栏规则 SHALL 不受本规则影响

### Requirement: 页面可用行数扣除标签栏
fullscreen 后端 SHALL 在把可用行数交给页面渲染器与视图端口之前扣除标签栏占用行数：标签栏可见时页面可用行数 SHALL 为 `rows - 1`，标签栏省略时 SHALL 为 `rows`。存在多个标签时标签栏 SHALL 始终可见，因此页面可用行数 SHALL 始终为 `rows - 1`；只有仅有一个标签且标签栏被省略时，页面可用行数才 SHALL 为 `rows`。页面渲染器 SHALL 把收到的可用行数当作自己的整帧行数，页面内部的行号、外壳行数、主体高度、一屏行数与滚动上界 SHALL 全部基于该可用行数推导；视图端口 SHALL 使用同一份扣除后的可用行数，SHALL NOT 再从终端原始行数自行扣除一次。页面类 capability 中关于「终端全部行数」「整屏行数」「终端行数」的表述，在标签栏可见时 SHALL 解释为「标签栏以下的全部行数」；标签栏省略时 SHALL 仍等于终端全部行数。command handler 与 surface 数据 SHALL NOT 感知标签栏占用的行数。页面自己的可点与可滚区域 SHALL 继续使用 footer 相对行发布，由整帧层加上标签栏偏移，SHALL NOT 覆盖标签栏。

#### Scenario: 标签栏可见时的页面可用行数
- **WHEN** 标签栏可见且终端总行数为 24
- **THEN** 页面渲染器与视图端口收到的可用行数 SHALL 为 23
- **THEN** 页面内部的固定行号与主体高度 SHALL 基于 23 推导

#### Scenario: 标签栏省略时恢复全屏
- **WHEN** 只有一个标签、终端过小使标签栏被省略，且终端总行数为 10
- **THEN** 页面渲染器与视图端口收到的可用行数 SHALL 为 10
- **THEN** 页面内部布局 SHALL 与没有标签栏时一致

#### Scenario: 多标签时标签栏始终可见
- **WHEN** 存在多个标签且终端高度很小
- **THEN** 标签栏 SHALL 继续占据首行
- **THEN** 页面渲染器与视图端口收到的可用行数 SHALL 为 `rows - 1`

#### Scenario: 视图端口不重复扣除
- **WHEN** 页面打开且标签栏可见
- **THEN** 视图端口 SHALL 使用整帧层传入的扣除后可用行数
- **THEN** 系统 SHALL NOT 在视图端口再扣除一次标签栏行

#### Scenario: 页面区域不覆盖标签栏
- **WHEN** 页面发布自己的可点或可滚区域
- **THEN** 区域的行号 SHALL 相对于页面自身坐标系
- **THEN** 整帧层 SHALL 在合成时加上标签栏偏移，页面区域 SHALL NOT 落在标签栏行

#### Scenario: handler 与 surface 不感知标签栏
- **WHEN** 同一个 command handler 分别在标签栏可见与省略时渲染同一份 surface
- **THEN** handler 与 surface 数据 SHALL 保持不变
- **THEN** 差异 SHALL 只来自整帧层传入的可用行数

