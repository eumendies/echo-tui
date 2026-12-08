# fullscreen-prompts-page Specification

## Purpose
定义 `prompts` command surface 在 fullscreen 后端作为整屏页面呈现时的外壳行、主体预算、列表层双栏与堆叠布局、表单层真实光标与动作行贴底、空态以及极小终端降级；inline 卡片不受该注册影响。
## Requirements
### Requirement: `prompts` surface 以整屏页面呈现
fullscreen 后端 SHALL 把 `prompts` command surface 以整屏页面呈现：页面行 SHALL 占满终端全部行数（标签栏可见时从第 2 行开始），SHALL NOT 在同屏保留会话窗口、composer、status line 或 footer 首行槽位。呈现方式 SHALL 由渲染后端按 surface kind 选择；surface 数据与 command handler SHALL NOT 为页面新增字段、SHALL NOT 感知渲染后端或终端尺寸，也 SHALL NOT 因后端不同改变层级、选中项、草稿或按键语义。inline 后端 SHALL 继续渲染 `prompts` 卡片，其可见输出 SHALL 由共享面板渲染器决定，不受页面注册影响。

#### Scenario: fullscreen 打开预设管理
- **WHEN** fullscreen 后端渲染 `prompts` surface
- **THEN** 屏幕 SHALL 只显示预设管理页面
- **THEN** 帧长 SHALL 恰好等于终端行数

#### Scenario: 页面不改变领域状态
- **WHEN** 页面渲染任意 `prompts` surface
- **THEN** 渲染 SHALL NOT 修改 surface 快照
- **THEN** 选中项、表单草稿与错误 SHALL 仍由 command session 持有

#### Scenario: inline 仍是面板
- **WHEN** inline 后端渲染 `prompts` surface
- **THEN** 系统 SHALL 使用共享面板渲染器
- **THEN** 面板 SHALL 保留边框、内部高度上限与自身的光标投影

### Requirement: 页面外壳与计数
页面 SHALL 在固定行号上依次给出标题、上分隔线、副标题、栏头（列表层）、主体、下分隔线、状态行与末行键位提示；页面首行 SHALL 是标题，SHALL NOT 渲染页眉。标题右侧 SHALL 在列表层给出条目数，SHALL 按层级取「预设列表」「新增预设」「编辑预设」「删除预设」。副标题 SHALL 说明当前层级在做什么。状态行 SHALL 只表达一件事：优先显示没有字段归属的错误，其次显示保存/删除反馈，都没有时留白；字段级错误 SHALL NOT 在状态行重复出现。状态行占用固定外壳行，SHALL NOT 改变主体预算。任一渲染行 SHALL NOT 超出安全渲染宽度。主体高度 SHALL 由终端行数减去页面固定外壳行数得到，并与视图端口的页面预算使用同一份推导。

#### Scenario: 列表层标题与计数
- **WHEN** 页面渲染含两条预设的列表
- **THEN** 首行标题 SHALL 为「预设列表」
- **THEN** 副标题 SHALL 给出条目数

#### Scenario: 保存反馈占用状态行
- **WHEN** 刚保存完一条预设并返回列表
- **THEN** 页面 SHALL 显示保存反馈
- **THEN** 主体可用行数 SHALL 保持不变

### Requirement: 宽屏分栏列表与正文预览
正文宽度达到分栏断点时，列表层 SHALL 左右分栏：左栏为预设列表与栏头，右栏显示当前焦点预设的名称与按宽度折行的正文预览。焦点落在新增入口时右栏 SHALL 给出新增后的调用提示，SHALL NOT 沿用上一条预设的正文。预览超出右栏可用高度时 SHALL 截断并标注剩余行数。分栏所需的最小正文宽度 SHALL 与其他管理页面共用同一份推导。

#### Scenario: 宽屏分栏
- **WHEN** 列表在满足分栏断点的终端渲染且焦点落在某条预设上
- **THEN** 主体 SHALL 出现分栏竖线
- **THEN** 右栏 SHALL 显示该预设的 `/<name>` 与正文预览

#### Scenario: 焦点在新增入口
- **WHEN** 焦点落在新增入口
- **THEN** 右栏 SHALL NOT 显示上一条预设的正文

### Requirement: 窄屏与矮屏布局
正文宽度不足分栏断点时，页面 SHALL 退回单栏：列表在上，焦点预设的正文预览压到列表下方，SHALL NOT 出现分栏竖线。主体高度不足时预览 SHALL 收缩到最小可见行数，SHALL NOT 把列表挤到只剩一行。

#### Scenario: 窄终端
- **WHEN** 页面在低于分栏断点的终端渲染
- **THEN** 主体 SHALL NOT 出现分栏竖线
- **THEN** 列表下方 SHALL 显示正文预览

#### Scenario: 矮终端不挤掉列表
- **WHEN** 终端行数很少但仍达到页面最小尺寸
- **THEN** 列表 SHALL 至少保留最小可见行数
- **THEN** 预览超出预算时 SHALL 标注剩余行数

### Requirement: 表单层与空态
表单层 SHALL 以标签列 + 值列排版三个字段，值列超宽时按可见宽度截断；字段处于行内编辑且为单行时 SHALL 显示真实终端光标；正文处于编辑时 SHALL 按逻辑行渲染、按窗口滚动并给出上方省略行数。动作行 SHALL 贴在主体底部，删除动作 SHALL 使用危险语气。表单层的校验错误 SHALL 紧跟出错字段显示。列表层没有任何预设时，页面 SHALL 在主体起始行显示空态说明与新增入口，SHALL NOT 只显示动作行。

#### Scenario: 行内编辑光标
- **WHEN** 用户在表单层激活名称字段
- **THEN** 页面 SHALL 在值列对应位置显示真实终端光标

#### Scenario: 多行正文窗口
- **WHEN** 正文超过可见高度
- **THEN** 页面 SHALL 显示以光标行为中心的窗口
- **THEN** 上方被隐藏时 SHALL 标注省略行数

#### Scenario: 空态
- **WHEN** `surface.prompts` 为空
- **THEN** 主体 SHALL 显示空态说明
- **THEN** 新增入口 SHALL 可见且可聚焦

### Requirement: 极小终端降级与键位提示
终端窄于页面最小列数或矮于最小行数时，页面 SHALL 退化为单行尺寸提示，SHALL 仍返回恰好等于终端行数的帧。最后一行的键位提示 SHALL 来自统一提示来源并按可用宽度降级。页面 SHALL NOT 新增翻页键或首尾跳转键，SHALL NOT 发布点击与滚轮区域，列表与表单外的层级 SHALL NOT 显示真实终端光标。

#### Scenario: 极小终端
- **WHEN** 终端尺寸低于页面最小尺寸
- **THEN** 页面 SHALL 只在首行显示尺寸提示
- **THEN** 帧长 SHALL 仍等于终端行数

#### Scenario: 无新增按键语义
- **WHEN** 页面处于列表层
- **THEN** 可用键 SHALL 只有 Up、Down、Enter、Esc
- **THEN** 页面 SHALL NOT 提供 PageUp、PageDown、Home、End

