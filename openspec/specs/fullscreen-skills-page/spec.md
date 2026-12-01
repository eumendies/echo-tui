# fullscreen-skills-page Specification

## Purpose
TBD - created by archiving change add-fullscreen-skills-page. Update Purpose after archive.
## Requirements
### Requirement: `skills` surface 以整屏页面呈现
fullscreen 后端 SHALL 将 `skills` command surface 以整屏页面呈现：页面行 SHALL 占满终端全部行数，SHALL NOT 在同屏保留会话窗口、composer、status line 或 footer 首行槽位。呈现方式 SHALL 由渲染后端按 surface kind 选择；surface 数据 SHALL NOT 为页面新增字段，command handler SHALL NOT 感知渲染后端或终端尺寸，SHALL NOT 因后端不同改变启用草稿、策略取值或按键语义。inline 后端 SHALL 继续渲染既有 `/skills` 卡片，其可见输出 SHALL 与迁移前逐字节一致。

#### Scenario: fullscreen 打开 skills 管理
- **WHEN** fullscreen 后端渲染 `skills` surface
- **THEN** 屏幕 SHALL 只显示 skill 管理页面
- **THEN** 页面 SHALL NOT 显示会话窗口、composer、status line 与「回到底部」控件
- **THEN** 帧长 SHALL 恰好等于终端行数

#### Scenario: 页面不改变领域状态
- **WHEN** 页面渲染任意 `skills` surface
- **THEN** 渲染 SHALL NOT 修改 surface 快照
- **THEN** 启停草稿、当前字段与选中项 SHALL 仍由 command session 持有

#### Scenario: inline 输出不变
- **WHEN** inline 后端渲染 `skills` surface
- **THEN** 可见输出 SHALL 与迁移前的 `/skills` 卡片一致
- **THEN** 卡片 SHALL 继续使用自身的 8 行窗口与「↑/↓ N 更多」提示

### Requirement: 页面外壳、计数与策略说明
页面 SHALL 在固定行号上依次给出标题、上分隔线、副标题、空行、表格栏头、主体、下分隔线与末行键位提示；页面首行 SHALL 是标题，SHALL NOT 渲染页眉。标题右侧 SHALL 给出 `启用数/总数` 计数。副标题左侧 SHALL 说明模型与 effort 策略只作用于显式 `/<skill-name>` 调用；列表溢出时副标题右侧 SHALL 给出当前可见区间与总数。任一渲染行 SHALL NOT 超出安全渲染宽度。主体高度 SHALL 由终端行数减去页面固定外壳行数得到，并与视图端口的页面预算使用同一份推导。

#### Scenario: 标题与副标题
- **WHEN** 页面渲染存在 skill 的列表
- **THEN** 标题右侧 SHALL 显示 `启用数/总数 启用`
- **THEN** 副标题 SHALL 说明策略只用于显式 skill 调用

#### Scenario: 列表溢出时给出可见区间
- **WHEN** skill 数量超过列表一屏可见行数
- **THEN** 副标题右侧 SHALL 显示 `起始–结束 / 总数`
- **THEN** 窗口起点 SHALL 让当前选中项尽量居中
- **WHEN** skill 数量不超过一屏
- **THEN** 页面 SHALL NOT 显示可见区间

### Requirement: 五列表格与焦点 skill 预览
正文宽度足够时，页面 SHALL 左右分栏：左栏 SHALL 是 `状态 / Skill / 来源 / 模型 / effort` 五列表格，右栏 SHALL 是当前焦点 skill 的预览。表格 SHALL 逐列对齐栏头与数据行；活动字段的列头 SHALL 用样式与其它列区分；当前焦点行 SHALL 用共享焦点语言（`▌` 与选中底色）标识，且该行活动字段的取值 SHALL 以 `‹ ›` 包裹。右栏 SHALL 依次给出名称、来源与启停状态、按栏宽折行的描述，以及 `模型：` 与 `effort：` 两条策略；策略只看 surface 的显式覆盖，覆盖时注明「（固定）」，未覆盖时写「当前模型」/「模型默认」，SHALL NOT 推断或展示有效值。右栏 SHALL 按主体高度铺满，超出预算时末行 SHALL 标注剩余行数。

#### Scenario: 宽终端分栏
- **WHEN** 页面在正文宽度满足分栏断点的终端渲染
- **THEN** 左栏 SHALL 显示五列表格，名称列与来源列 SHALL 与栏头同一列起点
- **THEN** 右栏 SHALL 显示焦点 skill 的完整描述与两条显式策略

#### Scenario: 活动字段与焦点行
- **WHEN** 当前活动字段是 `model` 或 `effort`
- **THEN** 对应列头 SHALL 加粗并使用强调色
- **THEN** 焦点行该列取值 SHALL 显示为 `‹取值›`

#### Scenario: 不展示推断的有效值
- **WHEN** skill 未覆盖模型或 effort
- **THEN** 预览 SHALL 显示「当前模型」/「模型默认」
- **THEN** 预览 SHALL NOT 附带推测出来的 profile 或强度取值

### Requirement: 窄终端单栏与堆叠预览
正文宽度不足分栏断点时，页面 SHALL 退回单栏表格，只保留启停圆点、skill 名称与当前活动字段三列；来源与另一策略列 SHALL 让位给名称。焦点 skill 的预览 SHALL 压到列表下方，给出「名称 · 来源 · 状态」与折行描述，SHALL NOT 重复表格里已有的策略列。堆叠布局 SHALL 为列表保留至少 3 行；主体高度不足时预览 SHALL 收缩到 3 行而不是挤掉列表。

#### Scenario: 窄终端
- **WHEN** 页面在低于分栏断点的终端渲染
- **THEN** 主体 SHALL NOT 出现分栏竖线
- **THEN** 表格 SHALL 只显示启停圆点、名称与活动字段
- **THEN** 列表下方 SHALL 显示焦点 skill 的名称、来源、状态与描述

#### Scenario: 矮终端不挤掉列表
- **WHEN** 终端行数很少但仍达到页面最小尺寸
- **THEN** 列表 SHALL 至少保留 3 行
- **THEN** 预览超出预算时 SHALL 标注剩余行数

### Requirement: 空态与极小终端降级
没有有效 skill 时，页面 SHALL 在主体起始行铺开 surface 给出的说明与「项目级 / 用户级」两个目录模板，SHALL NOT 显示表格栏头与启用计数。终端窄于页面最小列数或矮于最小行数时，页面 SHALL 退化为单行尺寸提示，SHALL 仍返回恰好等于终端行数的帧。

#### Scenario: 空态
- **WHEN** `surface.skills` 为空
- **THEN** 页面 SHALL 显示「当前没有发现可用 skill」与两个目录模板
- **THEN** 页面 SHALL NOT 显示表格栏头与 `0/0 启用` 之类计数

#### Scenario: 极小终端
- **WHEN** 终端尺寸低于页面最小尺寸
- **THEN** 页面 SHALL 只在首行显示 `Resize terminal · Esc`
- **THEN** 帧长 SHALL 仍等于终端行数

### Requirement: 键位提示与不新增按键语义
页面 SHALL 在最后一行给出键位提示，内容来自 `surfaceHint()` 的 `skills` 分支，并按可用列数逐级收起说明与次要动作；最窄一档 SHALL 至少保留保存与退出键。页面 SHALL NOT 新增 `PgUp/PgDn`、`Home/End` 或其它按键语义，SHALL NOT 发布点击与滚轮区域，SHALL NOT 显示真实终端光标。

#### Scenario: 提示按宽度降级
- **WHEN** 终端宽度不足以放下完整提示
- **THEN** 页面 SHALL 依次收起括号说明、「当前字段」与次要动作
- **THEN** 最窄一档 SHALL 仍包含保存与退出键

#### Scenario: 键位与卡片一致
- **WHEN** 页面处于列表层
- **THEN** ↑↓、Tab、←→、Space、Enter、Esc 的语义 SHALL 与 inline 卡片一致
- **THEN** 页面 SHALL NOT 提供翻页键或首尾跳转键

