# fullscreen-file-picker Specification

## Purpose
定义 fullscreen 后端 `@` 文件选择器的整屏页面：页面外壳与行号、左栏文件列表、右栏预览列、已选路径托盘、过滤查询行、键位提示、页面预算与滚动上界同源、指针与焦点语言、极小终端降级，以及 inline 面板不受影响。
## Requirements
### Requirement: 文件选择器页面外壳
fullscreen 后端 SHALL 以整屏页面呈现 `file_picker` surface：页面行占满终端全部行数，SHALL NOT 在同屏保留会话窗口、composer、status line 或 footer 首行槽位。页面 SHALL 在固定行号上依次给出页面标题、当前目录路径行、上分隔线、过滤查询行、栏头、双栏主体、下分隔线与末行键位提示，并在下分隔线与键位提示之间保留一行已选路径托盘。页面首行 SHALL 是页面标题，其文案 SHALL 取自 `surface.title`；页面 SHALL NOT 渲染页眉、产品名行或标题之前的空行。每一行的显示宽度 SHALL NOT 超出安全渲染宽度；页边距 SHALL 复用页面通用分档（安全宽度 ≥70 列取 3、≥45 列取 2、其余 1）。

#### Scenario: 打开文件选择器页面
- **WHEN** fullscreen 后端的 file picker surface 变为可见
- **THEN** 屏幕 SHALL 只显示该页面
- **THEN** 帧长 SHALL 恰好等于终端行数
- **THEN** 系统 SHALL NOT 渲染会话窗口、输入框、状态行与「回到底部」控件

#### Scenario: 路径行显示当前目录
- **WHEN** 页面渲染第 5 行
- **THEN** 该行 SHALL 显示 `surface.currentDir` 的绝对路径
- **THEN** 路径超出内容宽度时 SHALL 保留尾部并在前面加省略号，使最深目录可见

#### Scenario: 首行即标题
- **WHEN** 页面渲染第一行
- **THEN** 该行 SHALL 显示 `surface.title` 的文案
- **THEN** 页面 SHALL NOT 出现产品名行、页眉行或标题之前的空行

#### Scenario: 行宽不越界
- **WHEN** 页面在任意宽度下渲染
- **THEN** 任一渲染行 SHALL NOT 超出安全渲染宽度

### Requirement: 左栏文件列表
左栏 SHALL 展示 `surface.entries` 的当前选中窗口。可选项 SHALL 使用 `●` 表达已选、`○` 表达可选未选，不可选项 SHALL 使用 `-` 并以弱化文本渲染；每个条目 SHALL 在名称之后以弱化文本显示类型标签（目录 / 文本 / PDF / 图片 / 不支持）。列表 SHALL NOT 显示文件大小。当前选中项 SHALL 使用 `▌` 标记；左栏获得键盘焦点时另以 active 背景与高亮文本表达。列表窗口 SHALL 以选中项为中心投影，溢出时 SHALL 用首行或末行提示未显示数量，SHALL NOT 显示滚动百分比或额外状态。

#### Scenario: 条目状态与类型标签
- **WHEN** 左栏渲染一条 entry
- **THEN** 已选条目 SHALL 显示 `●`，可选未选条目 SHALL 显示 `○`，不可选条目 SHALL 显示 `-`
- **THEN** 目录名 SHALL 以 `/` 结尾
- **THEN** 类型标签 SHALL 由 entry 的 kind 派生，且 SHALL NOT 显示文件大小

#### Scenario: 选中项跟随窗口
- **WHEN** 用户移动选中项直到越过可见窗口边界
- **THEN** 列表窗口 SHALL 平移以保持选中项可见
- **THEN** 选中项 SHALL 始终显示 `▌`

#### Scenario: 溢出提示
- **WHEN** 条目数量多于列表可见行数
- **THEN** 未显示的方向 SHALL 在首行或末行显示 `↑ N 更多` / `↓ N 更多`
- **THEN** 被提示顶替的那一行 SHALL NOT 作为可点击条目

#### Scenario: 列表为空
- **WHEN** 当前目录没有任何可显示路径或查询无匹配
- **THEN** 左栏 SHALL 显示与 `surface.notice` 一致的中文说明
- **THEN** 页面 SHALL NOT 因为空列表而崩溃或输出空帧

### Requirement: 右栏预览列
右栏 SHALL 显示当前选中项的文件名、元信息与预览正文。文件名与元信息 SHALL 取自 surface 预览数据的前两行，正文 SHALL 取自其后的内容行；`previewMode` 为 `code` 时正文 SHALL 应用语法高亮。正文行 SHALL 保留行号前缀并让续行与正文左边界对齐。内容超过可见行数时，栏头右侧 SHALL 显示当前可见行区间与总行数。目录、PDF、图片与不支持类型 SHALL 显示 surface 已提供的既有中文说明文案。

#### Scenario: 文本预览折行
- **WHEN** 某行预览文本超过右栏内容宽度
- **THEN** 该行 SHALL 折行为多行，续行与正文左边界对齐
- **THEN** 任一渲染行 SHALL NOT 超出右栏列宽

#### Scenario: 代码预览高亮
- **WHEN** 当前项的 `previewMode` 为 `code`
- **THEN** 正文 SHALL 按主题语法高亮渲染
- **THEN** 高亮 SHALL NOT 改变字符的显示宽度或行号对齐

#### Scenario: 可见行区间
- **WHEN** 预览正文超过一屏
- **THEN** 栏头右侧 SHALL 显示当前可见行区间与总行数
- **THEN** 滚动到底后该指示 SHALL 落到最后一行

#### Scenario: 无可预览内容
- **WHEN** 当前选中项没有正文，或 surface 给出目录/PDF/图片/不支持的说明
- **THEN** 右栏 SHALL 原样显示 surface 提供的中文说明
- **THEN** 系统 SHALL NOT 伪造文件内容

### Requirement: 已选路径托盘
下分隔线与键位提示之间的托盘行 SHALL 显示已选路径摘要：非空时 SHALL 显示已选数量与能放入当前宽度的路径列表，放不下的路径 SHALL 以 `+N` 收尾；为空时 SHALL 显示未多选的中文说明。路径 SHALL 按 surface 给出的顺序展示，SHALL NOT 排序、去重或改写。

#### Scenario: 已选多条路径
- **WHEN** `surface.selectedPaths` 非空
- **THEN** 托盘 SHALL 显示 `● 已选 N`
- **THEN** 托盘 SHALL 显示尽可能多的已选路径，剩余以 `+N` 提示
- **THEN** 托盘整行 SHALL NOT 超出内容宽度

#### Scenario: 未多选
- **WHEN** `surface.selectedPaths` 为空
- **THEN** 托盘 SHALL 显示未多选的中文说明
- **THEN** 该行 SHALL NOT 显示 `●` 计数

### Requirement: 过滤查询行
过滤查询行 SHALL 显示 `@` 前缀与当前查询文本；查询为空时 SHALL 显示占位说明与块状光标。该行 SHALL 只反映 surface 已有的 `query` 值，页面 SHALL NOT 自行维护查询状态或改变输入语义；查询文本超出内容宽度时 SHALL 保留尾部。

#### Scenario: 显示当前查询
- **WHEN** `surface.query` 非空
- **THEN** 过滤行 SHALL 显示 `@` 与该查询文本
- **THEN** 过度增长时 SHALL 保留末尾字符而截断开头

#### Scenario: 查询为空
- **WHEN** `surface.query` 为空
- **THEN** 过滤行 SHALL 显示占位说明与块状光标
- **THEN** 页面 SHALL NOT 抢占键盘输入

### Requirement: 页面键位提示
页面最后一行 SHALL 生成键位提示，内容由渲染层依据 surface 种类与当前焦点派生，并按可用宽度降级：依次收起次要动作，最终只保留主操作与退出键。surface 数据与 command 层 SHALL NOT 携带提示文案。提示 SHALL 只列出文件选择器实际可用的按键。

#### Scenario: 完整提示
- **WHEN** 可用宽度足以容纳全部提示
- **THEN** 提示 SHALL 包含 `Enter` 插入、`Space` 多选、上下键移动、`→/Tab` 预览或进入目录、`←` 上级与 `Esc` 取消

#### Scenario: 提示随宽度降级
- **WHEN** 终端宽度变窄导致完整提示放不下
- **THEN** 系统 SHALL 依次收起次要动作，只保留主操作与 `Esc`
- **THEN** 提示 SHALL NOT 超出安全渲染宽度

#### Scenario: 不列不可用动作
- **WHEN** 页面处于窄屏单栏或列表为空的状态
- **THEN** 提示 SHALL NOT 声明该状态实际不可用的动作

### Requirement: 页面预算与滚动上界同源
文件选择器页面的预览正文高度 SHALL 由终端行数减去页面固定外壳行数得到：无 notice 时为 `rows - 13`，有 notice 时为 `rows - 14`。`surface.notice` 非空且列表非空时 SHALL 占用下分隔线上方一行，其余固定行位置保持不变；列表为空时 notice SHALL 改由左栏说明承担，正文高度 SHALL NOT 因此减少。视图端口计算滚动上界与一屏行数时 SHALL 使用该高度与页面渲染器相同的一份「预览正文 → 物理行」投影，并 SHALL 采用与渲染器同一份「notice 是否独占一行」的判据；command 层 SHALL NOT 读取终端行列数或自行计算上界。终端尺寸变化后 SHALL 用同一份推导重新钳制偏移。

#### Scenario: 滚动到末行
- **WHEN** 用户在页面中把预览滚动到上界
- **THEN** 最后一屏 SHALL 铺满预览列并以最后一条正文行结束
- **THEN** 系统 SHALL NOT 出现整屏空白或越界偏移

#### Scenario: notice 占位
- **WHEN** `surface.notice` 非空
- **THEN** notice SHALL 显示在下分隔线上方
- **THEN** 预览正文高度 SHALL 相应减少一行，下分隔线、托盘与键位行位置不变

#### Scenario: 尺寸变化后重新钳制
- **WHEN** 终端行数或列数变化
- **THEN** 视图端口 SHALL 按新的主体高度与折行结果重新计算上界
- **THEN** 当前偏移 SHALL 被钳制到新上界内

### Requirement: 页面内的指针区域与焦点
页面 SHALL 按 footer 相对行发布指针区域：左栏每个当前可见条目 SHALL 发布一个可点区域并携带该条目的稳定路径标识，并声明 hover 高亮语义——hover SHALL 只改变该行的视觉表现，SHALL NOT 改变当前项、已选路径集合、预览内容或滚动偏移。左栏列区间 SHALL 发布滚轮区域并逐项移动当前条目（重置预览偏移但不改已选路径）。右栏预览正文行区间 SHALL 发布一个滚轮区域且列区间限定在预览列内。点击 SHALL 分两级：点击未选中条目 SHALL 把焦点移回列表、选中该条目并重置预览偏移；点击当前已选中条目 SHALL 沿用既有文件选择器语义——目录进入目录、可选文件切换多选、不可选文件保持打开并提示。SHALL NOT 因鼠标事件插入 mention。

#### Scenario: hover 不改变当前项
- **WHEN** 用户在左栏划过若干可见条目
- **THEN** 系统 SHALL 只高亮被悬停行并重绘
- **THEN** 当前项、已选路径集合与预览内容 SHALL 保持不变

#### Scenario: 首次点击只选中条目
- **WHEN** 用户点击页面左栏一个当前未选中的可见条目
- **THEN** 系统 SHALL 把焦点移回列表、选中该条目并重置预览偏移
- **THEN** 系统 SHALL NOT 进入目录、切换多选或插入 mention
- **THEN** 系统 SHALL NOT 命中装饰行、栏头或未显示的条目

#### Scenario: 再次点击执行既有语义
- **WHEN** 用户点击页面左栏当前已选中的可见条目
- **THEN** 点击目录 SHALL 执行与键盘 `→` 相同的进入语义
- **THEN** 点击可选文件 SHALL 执行与 `Space` 相同的多选切换
- **THEN** 点击不可选文件 SHALL 保持选择器打开并显示既有提示

#### Scenario: 列表滚轮移动当前条目
- **WHEN** 用户在左栏列区间滚动
- **THEN** 系统 SHALL 逐项移动当前条目并重置预览偏移
- **THEN** 已选路径集合与 composer 文本 SHALL 保持不变

#### Scenario: 滚轮只作用于预览列
- **WHEN** 用户在预览列区间使用滚轮
- **THEN** 系统 SHALL 滚动预览正文
- **THEN** 系统 SHALL NOT 改变选中项或已选路径集合

#### Scenario: 窄屏单栏不发布预览区域
- **WHEN** 页面收成单栏且焦点在文件列表
- **THEN** 系统 SHALL NOT 发布预览滚轮区域

### Requirement: 极小终端降级
当终端列数小于 30 或行数小于 15 时，页面 SHALL 退化为单行尺寸提示，其中包含调整终端尺寸的建议与退出键，SHALL NOT 输出越界内容或半截布局。该降级 SHALL 保持 `Esc` 可关闭选择器。

#### Scenario: 终端过小
- **WHEN** 终端列数小于 30 或行数小于 15
- **THEN** 页面 SHALL 只显示一行尺寸提示
- **THEN** 用户按 `Esc` SHALL 仍能关闭文件选择器

#### Scenario: 恰好可容纳
- **WHEN** 终端为 30 列 15 行
- **THEN** 页面 SHALL 正常渲染外壳与至少两行预览正文
- **THEN** 系统 SHALL NOT 退化为尺寸提示

### Requirement: inline 面板不受影响
本变更 SHALL 只改变 fullscreen 后端的呈现、滚动上界来源与 `surface.title` 的文案。inline 后端的文件选择器面板 SHALL 保持既有 boxed 两栏输出、面板高度预算、点击与滚轮区域逐字节不变；唯一允许的差异是面板标题渲染 `surface.title` 的新文案（`选择文件`）。

#### Scenario: inline 面板输出不变
- **WHEN** inline 后端渲染 file picker surface
- **THEN** 面板行内容、光标与区域 SHALL 与变更前一致，仅标题文案按新 `surface.title` 呈现
- **THEN** 系统 SHALL NOT 套用页面行号或页面主体高度

#### Scenario: 呈现方式不进入数据模型
- **WHEN** 检查 `FilePickerCommandSurface` 与 `FilePickerController`
- **THEN** 两者 SHALL NOT 新增呈现方式字段
- **THEN** command 层与控制器 SHALL NOT 因后端不同产生分支

