# fullscreen-hooks-page Specification

## Purpose
TBD - created by archiving change add-fullscreen-hooks-page. Update Purpose after archive.
## Requirements
### Requirement: `hooks` surface 以整屏页面呈现
fullscreen 后端 SHALL 将 `hooks` command surface 以整屏页面呈现：页面行 SHALL 占满终端全部行数，SHALL NOT 在同屏保留会话窗口、composer、status line 或 footer 首行槽位。呈现方式 SHALL 由渲染后端按 surface kind 选择；surface 数据 SHALL NOT 为页面新增字段，command handler SHALL NOT 感知渲染后端或终端尺寸，SHALL NOT 因后端不同改变草稿、启停、synthetic test 或按键语义。inline 后端 SHALL 继续渲染既有 `/hooks` 卡片，其可见输出 SHALL 与迁移前逐字节一致。

#### Scenario: fullscreen 打开 hooks 管理
- **WHEN** fullscreen 后端渲染 `hooks` surface
- **THEN** 屏幕 SHALL 只显示 hooks 管理页面
- **THEN** 页面 SHALL NOT 显示会话窗口、composer、status line 与「回到底部」控件
- **THEN** 帧长 SHALL 恰好等于终端行数

#### Scenario: 页面不改变领域状态
- **WHEN** 页面渲染任意 `hooks` surface
- **THEN** 渲染 SHALL NOT 修改 surface 快照
- **THEN** 草稿、当前事件、当前条目与编辑缓冲区 SHALL 仍由 command session 持有

#### Scenario: inline 输出不变
- **WHEN** inline 后端渲染 `hooks` surface
- **THEN** 可见输出 SHALL 与迁移前的 `/hooks` 卡片一致
- **THEN** 卡片 SHALL 继续使用自身的 8 行窗口与 56–110 列宽度

### Requirement: 页面外壳、标题与副标题
页面 SHALL 在固定行号上依次给出标题、上分隔线、副标题、空行、栏头、主体、下分隔线、状态行与末行键位提示；页面首行 SHALL 是标题，SHALL NOT 渲染页眉。标题 SHALL 由 surface 标题加当前层级组成（events 只用 surface 标题，其余层级补当前事件），右侧 SHALL 给出条目数量或 `#N / 总数` 位置。events 的副标题 SHALL 给出生命周期事件数量与 Hook 总量，其余层级 SHALL 说明保存边界；存在配置诊断时副标题右侧 SHALL 给出诊断项数。任一渲染行 SHALL NOT 超出安全渲染宽度；主体高度 SHALL 由终端行数减去页面固定外壳行数得到，并与视图端口的页面预算使用同一份推导。

#### Scenario: events 副标题
- **WHEN** 页面在 events 层渲染
- **THEN** 副标题 SHALL 显示事件数量与 Hook 总量
- **THEN** 标题右侧 SHALL NOT 重复 Hook 数量

#### Scenario: 诊断计数
- **WHEN** surface 携带配置诊断
- **THEN** 副标题右侧 SHALL 显示 `诊断 N 项`
- **THEN** 状态行 SHALL 显示首条诊断

### Requirement: 事件与条目列表的分栏与焦点摘要
正文宽度足够时，events 与 entries SHALL 左右分栏：左栏 SHALL 是可聚焦列表，右栏 SHALL 是焦点项摘要。events 左栏 SHALL 逐行给出事件名与 `N 个 Hook`；entries 左栏 SHALL 逐行给出 `#N`、启停圆点与状态、超时与折叠成单行的命令摘要，并在条目之后追加「添加 Hook」「保存更改」两个可聚焦动作行。右栏 SHALL 按主体高度铺满：events 给焦点事件下的 Hook 清单并在无条目时给出说明，entries 给焦点 Hook 的完整命令、启停与超时，或在焦点落在动作行时给出该动作的说明。左栏 SHALL 满足「打开、关闭焦点行时最长事件名与计数都不被截断」的宽度下限，SHALL NOT 复用主从双栏的固定比例。当前焦点行 SHALL 用共享焦点语言（`▌` 与选中底色）标识，且焦点竖条 SHALL NOT 推动正文列。

#### Scenario: events 分栏
- **WHEN** 页面在宽终端渲染 events 层
- **THEN** 左栏 SHALL 显示全部事件与各自 Hook 数量
- **THEN** 右栏 SHALL 显示焦点事件下的 Hook 与数量
- **THEN** 最长事件名 SHALL 完整显示，不被截成省略号

#### Scenario: entries 分栏
- **WHEN** 页面在宽终端渲染 entries 层
- **THEN** 左栏 SHALL 显示条目与「添加 Hook」「保存更改」动作行
- **THEN** 右栏 SHALL 显示焦点 Hook 的完整命令与启停/超时
- **WHEN** 焦点落在动作行
- **THEN** 右栏 SHALL 给出该动作的说明而不是上一条 Hook 的命令

### Requirement: 可见区间与窄屏堆叠摘要
列表窗口溢出时，栏头 SHALL 用 `起始–结束 / 总数` 取代单点位置，窗口起点 SHALL 让当前焦点行尽量居中；未溢出时 SHALL 给出 `当前位置 / 总数`，焦点落在动作行且未溢出时 SHALL 留空。正文宽度不足分栏断点时，entries 的摘要 SHALL 压到列表下方，给出焦点 Hook 的名称、启停与超时以及折行命令；堆叠布局 SHALL 为列表保留至少 3 行，主体高度不足时先收缩摘要而不是挤掉列表。events 在窄终端 SHALL 只保留列表。

#### Scenario: 窗口溢出
- **WHEN** 可聚焦行数超过列表一屏可见行数
- **THEN** 栏头 SHALL 显示 `起始–结束 / 总数`
- **THEN** 被窗口挡住的「保存更改」行 SHALL 能通过该区间被感知

#### Scenario: 窄终端 entries
- **WHEN** 页面在低于分栏断点的终端渲染 entries 层
- **THEN** 主体 SHALL NOT 出现分栏竖线
- **THEN** 列表下方 SHALL 显示焦点 Hook 的摘要
- **THEN** 摘要超出预算时 SHALL 标注剩余行数

### Requirement: entryDetail 的命令正文窗口
entryDetail SHALL 单栏渲染，字段区 SHALL 依次给出「命令」「超时时间」「启用状态」三行，其后为可选分隔线与「运行模拟测试」「删除 Hook」「保存更改」三个动作行；固定行数 SHALL 不含当前事件与 `#N`（由标题承担）。「命令」行右侧 SHALL 给出可见行区间与总行数；命令正文 SHALL 按正文宽度折行并保留原始换行，占用扣除固定行后的全部余量，且 SHALL 能通过既有 `←/→` 按键滚动到末行。剩余余量不足两行时页面 SHALL 先让出分隔线，正文预算为 0 时 SHALL 在「命令」行给出「当前高度放不下」的说明。页面渲染与滚动上界 SHALL 共用同一份折行投影与可见行数推导。行内编辑（命令与超时）SHALL 返回真实终端光标，多行缓冲 SHALL 按单行投影。

#### Scenario: 长命令可读
- **WHEN** entryDetail 的命令折行后超过可见行数
- **THEN** 「命令」行 SHALL 显示可见区间与总行数
- **THEN** `←/→` SHALL 逐行滚动正文，末行必然可达

#### Scenario: 矮终端
- **WHEN** 终端行数只够放下字段与动作行
- **THEN** 页面 SHALL 让出分隔线
- **THEN** 「命令」行 SHALL 说明正文因高度不足未显示

#### Scenario: 行内编辑光标
- **WHEN** 页面处于命令或超时的行内编辑态
- **THEN** 页面 SHALL 显示真实终端光标，列位置与字段值内偏移一致
- **THEN** 多行缓冲 SHALL NOT 增加正文行数

### Requirement: 状态行与键位提示
页面 SHALL 在末行之上给出一行状态行，取值优先级 SHALL 为「保存错误 > synthetic test 状态 > 首条配置诊断」，无上述内容时 SHALL 留空；synthetic test 文案 SHALL 与 inline 卡片共用同一份实现并区分运行中、成功、失败与超时。末行 SHALL 给出键位提示，内容来自 `surfaceHint()` 的 `hooks` 分支，并按可用列数逐级收起说明与次要动作；最窄一档 SHALL 至少保留退出键。页面 SHALL NOT 新增 `PgUp/PgDn`、`Home/End` 或其它按键语义，SHALL NOT 发布点击与滚轮区域。

#### Scenario: 状态行优先级
- **WHEN** surface 同时携带保存错误与 synthetic test 结果
- **THEN** 状态行 SHALL 显示保存错误
- **WHEN** 只有配置诊断
- **THEN** 状态行 SHALL 显示首条诊断

#### Scenario: 提示按宽度降级
- **WHEN** 终端宽度不足以放下完整提示
- **THEN** 页面 SHALL 依次收起说明与次要动作
- **THEN** inline 卡片 SHALL 仍显示完整提示

### Requirement: 极小终端降级
终端窄于页面最小列数或矮于最小行数时，页面 SHALL 退化为单行尺寸提示，SHALL 仍返回恰好等于终端行数的帧。

#### Scenario: 极小终端
- **WHEN** 终端尺寸低于页面最小尺寸
- **THEN** 页面 SHALL 只在首行显示 `Resize terminal · Esc`
- **THEN** 帧长 SHALL 仍等于终端行数

