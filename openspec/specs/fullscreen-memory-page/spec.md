# fullscreen-memory-page Specification

## Purpose
TBD - created by archiving change add-fullscreen-memory-page. Update Purpose after archive.
## Requirements
### Requirement: `memory` surface 以整屏页面呈现
fullscreen 后端 SHALL 将 `memory` command surface 以整屏页面呈现：页面行 SHALL 占满终端全部行数，SHALL NOT 在同屏保留会话窗口、composer、status line 或 footer 首行槽位。呈现方式 SHALL 由渲染后端按 surface kind 选择，surface 数据与 command handler SHALL NOT 携带呈现方式字段，SHALL NOT 因渲染后端不同改变层级、条目集合、焦点标识、草稿或按键语义。inline 后端 SHALL 继续渲染既有 `/memory` 面板，其可见输出 SHALL 与迁移前逐字节一致。

#### Scenario: fullscreen 打开 memory 管理
- **WHEN** fullscreen 后端渲染 `memory` surface
- **THEN** 屏幕 SHALL 只显示 memory 管理页面
- **THEN** 页面 SHALL NOT 显示会话窗口、composer、status line 与「回到底部」控件
- **THEN** 帧长 SHALL 恰好等于终端行数

#### Scenario: inline 输出不变
- **WHEN** inline 后端渲染任意层级的 `memory` surface
- **THEN** 可见输出 SHALL 与迁移前的 `/memory` 卡片一致
- **THEN** 系统 SHALL NOT 因页面注册改变 inline 的边框、正文上限或提示

### Requirement: 页面外壳与层级副标题
页面 SHALL 在固定行号上依次给出标题、上分隔线、副标题、空行、栏头、主体、下分隔线、状态行与末行键位提示；页面首行 SHALL 是标题，SHALL NOT 渲染页眉。标题 SHALL 直接使用 surface 提供的层级标题，SHALL NOT 解析或重写。副标题 SHALL 由渲染层按 canonical 取值生成：一级菜单给出范围说明，user 列表给出条目与启用数，catalog 列表给出目录与启用数，catalog 与条目详情给出所属范围与启停状态，编辑层区分新增/编辑与范围，确认层说明删除立即写盘。任一渲染行 SHALL NOT 超出安全渲染宽度。

#### Scenario: 一级菜单与列表副标题
- **WHEN** 页面渲染一级菜单
- **THEN** 副标题 SHALL 说明正在选择记忆范围
- **WHEN** 页面渲染 user memory 列表
- **THEN** 副标题 SHALL 给出条目数与启用数

#### Scenario: 编辑层副标题区分新增与编辑
- **WHEN** 页面渲染编辑层且 surface 带有既有条目 id
- **THEN** 副标题 SHALL 显示「编辑」
- **WHEN** surface 未带既有条目 id
- **THEN** 副标题 SHALL 显示「新增」

### Requirement: 列表层主从双栏与全文预览
user memory 列表与 agent catalog 列表 SHALL 在正文宽度足够时左右分栏：左栏为焦点窗口与栏头（含位置），右栏为当前焦点条目的完整内容预览（标题、所属范围与状态、catalog 条目数、正文）；预览内容 SHALL 来自 surface 携带的 canonical 预览字段，SHALL NOT 由渲染层重新读取存储。分栏所需的最小正文宽度 SHALL 与其他管理页面共用同一份推导。焦点落在动作行或开关行时右栏 SHALL 留白，SHALL NOT 沿用上一项预览。安全宽度不足时 SHALL 改为单栏列表，行尾保留状态文案。列表层只剩新增动作时 SHALL 显示空态说明，SHALL NOT 只显示动作行。

#### Scenario: 宽屏列表分栏
- **WHEN** user memory 列表在满足分栏断点的终端渲染
- **THEN** 左栏 SHALL 显示条目、状态与焦点位置
- **THEN** 右栏 SHALL 显示焦点条目的完整正文与范围/状态
- **THEN** 右栏行数 SHALL 由主体高度决定，而不是由左栏条目数决定

#### Scenario: 窄屏单栏
- **WHEN** 列表在低于分栏断点的终端渲染
- **THEN** 主体 SHALL NOT 出现分栏竖线
- **THEN** 条目行尾 SHALL 显示启用/停用状态

#### Scenario: 空列表
- **WHEN** user memory 或 catalog 列表没有任何条目
- **THEN** 页面 SHALL 在主体首行显示空态说明
- **THEN** 新增动作 SHALL 仍然可见且可聚焦

### Requirement: 详情层正文、可见行区间与翻页
详情层 SHALL 以 `正文` 标签行起展示完整正文，并按正文宽度折行；正文超出可见窗口时 SHALL 在标签行右侧给出当前可见行区间与总行数。可见窗口行数 SHALL 等于「页面主体高度 − 标签行 − 底部动作行」，并与视图端口的滚动上界使用同一份推导。`PgUp`/`PgDn` SHALL 通过视图端口按页滚动正文，SHALL NOT 移动当前焦点；已到边界时按键 SHALL 仍被消费。进入另一条记忆或返回列表时阅读位置 SHALL 归零。底部动作行 SHALL 贴着正文可见区底部显示，正文较短时 SHALL 留白而不是把动作顶到正文下方。

#### Scenario: 长正文翻页
- **WHEN** 正文行数超过可见窗口且用户按下 `PgDn`
- **THEN** 页面 SHALL 从更靠后的行开始显示，并更新行区间
- **THEN** 当前焦点 SHALL 保持不变

#### Scenario: 阅读位置不跨条目
- **WHEN** 用户在一条记忆的详情里滚动后返回列表并打开另一条记忆
- **THEN** 新详情 SHALL 从正文首行开始

#### Scenario: 正文较短
- **WHEN** 正文行数不超过可见窗口
- **THEN** 页面 SHALL NOT 显示行区间
- **THEN** 键位提示 SHALL NOT 列出 `PgUp`/`PgDn`

### Requirement: 编辑层真实光标与 catalog 段落字段
编辑层 SHALL 返回真实终端光标：单字段编辑器 SHALL 以 `内容` 标签行起按逻辑行开窗，光标行始终可见；catalog 表单 SHALL 使用定宽标签列，活动单行字段的值在列内跟随光标横向滚动，活动段落字段 SHALL 在字段行给出换行提示并在下方另起编辑器。密钥类内容不在本 surface 中出现，因此 SHALL NOT 引入掩码语义。编辑态 SHALL NOT 改变按键语义：Enter 保存、Ctrl+J 换行、Esc 取消。

#### Scenario: 单字段编辑
- **WHEN** 用户编辑 user memory 或 agent item 的正文
- **THEN** 页面 SHALL 显示 `内容` 标签与真实光标
- **THEN** 光标 SHALL 落在缓冲内当前行、当前字符之后，且不触碰终端末列

#### Scenario: catalog 段落字段
- **WHEN** 用户新建 catalog 并聚焦第三个字段
- **THEN** 字段行 SHALL 提示 `Ctrl+J 换行`
- **THEN** 字段行下方 SHALL 显示段落编辑器，光标跟随该字段的草稿

### Requirement: 页面预算、确认层与极小终端
页面主体高度 SHALL 与 `pageSurfaceBodyHeight()` 使用同一份推导：列表层因栏头与栏头下空行各让一行，其余层级不再让行。确认层 SHALL 显示删除会立即写盘、不进入草稿的副标题，并在当前焦点动作行标注「当前选择」。安全宽度或行数低于页面下限时 SHALL 退化为单行尺寸提示并保留 `Esc` 可用。键位提示 SHALL 继续来自 `surfaceHint(surface, {pannable})`，页面只做安全宽度裁剪与弱化着色。页面 SHALL NOT 发布点击候选或滚轮区域。

#### Scenario: 主体高度与预算同源
- **WHEN** 同一份 `memory` surface 分别用于页面渲染与视图端口预算
- **THEN** 两者 SHALL 得到同一个主体高度

#### Scenario: 确认删除
- **WHEN** 页面渲染删除确认层
- **THEN** 副标题 SHALL 说明删除立即写盘
- **THEN** 当前焦点动作行 SHALL 标注「当前选择」

#### Scenario: 极小终端
- **WHEN** 终端低于页面下限
- **THEN** 页面 SHALL 只显示一行尺寸提示，其余行留白

