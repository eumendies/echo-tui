# fullscreen-resume-browser Specification

## Purpose
TBD - created by archiving change add-fullscreen-resume-page. Update Purpose after archive.
## Requirements
### Requirement: /resume 页面布局
fullscreen 的 `/resume` SHALL 以整屏页面呈现：首行显示页面标题（command 层已把可恢复会话总数写进标题），第 2 行显示上分隔线，第 3 行显示双栏栏头，倒数第 2 行显示下分隔线，末行显示键位提示，其余行用于双栏主体。页面 SHALL NOT 渲染页眉、产品名行或 `/resume` 面包屑。页边距 SHALL 随安全宽度分档收紧（≥70 列 3 列、≥45 列 2 列、其余 1 列），预览列宽 SHALL 设上限以免超宽终端一行过长。

#### Scenario: 宽终端双栏
- **WHEN** 安全宽度不小于 82 列
- **THEN** 页面 SHALL 左右并排显示会话列表与预览，中间以竖线分隔
- **THEN** 左栏宽度 SHALL 保持在 25 至 39 列之间

#### Scenario: 窄终端单栏
- **WHEN** 安全宽度小于 82 列
- **THEN** 页面 SHALL 只显示当前焦点栏，并允许在列表与预览之间切换
- **THEN** 任一渲染行 SHALL NOT 超出安全渲染宽度

#### Scenario: 首行即标题
- **WHEN** 页面渲染第一行
- **THEN** 该行 SHALL 显示 command 层给出的页面标题
- **THEN** 页面 SHALL NOT 出现产品名行、`/resume` 面包屑或标题之前的空行

#### Scenario: 页边距随宽度收紧
- **WHEN** 安全宽度落在不同档位
- **THEN** 页面左右边距 SHALL 按 3 / 2 / 1 列逐档收紧
- **THEN** 标题 SHALL 在放不下时按安全宽度裁剪，而不是挤压其他固定行

### Requirement: 分组会话列表
页面左栏 SHALL 按 command 层提供的分组标签对候选会话分组，组与组之间 SHALL 以空行分隔并显示分组标题；当前选中项 SHALL 使用 `▌` 标记，列表获得焦点时另以 active 背景与高亮文本表达。列表窗口 SHALL 以选中项为中心投影，溢出时 SHALL 提示仍有未显示项，SHALL NOT 另行存储隐藏数量。

#### Scenario: 分组展示
- **WHEN** 候选会话跨多个分组标签
- **THEN** 页面 SHALL 在每组第一条会话之前显示该分组标题
- **THEN** 相邻分组之间 SHALL 有一个空行

#### Scenario: 选中项跟随窗口
- **WHEN** 用户移动选中项直到越过可见窗口边界
- **THEN** 列表窗口 SHALL 平移以保持选中项可见
- **THEN** 选中项 SHALL 始终显示 `▌` 与高亮文本

### Requirement: 预览列内容
页面预览列 SHALL 显示当前选中会话的标题、次要信息（更新时间与消息数）与记录正文；每条记录 SHALL 以角色标记开头并按可用宽度折行，续行 SHALL 保持悬挂缩进，记录之间 SHALL 以空行分隔。内容超出可见高度时，预览标题右侧 SHALL 显示当前可见行区间与总行数。加载中、读取失败与无记录三种状态 SHALL 各自显示稳定的中文文案。

#### Scenario: 长记录折行
- **WHEN** 一条记录文本超过预览列宽度
- **THEN** 该记录 SHALL 折行为多行，续行与正文左边界对齐
- **THEN** 任一渲染行 SHALL NOT 超出预览列宽度

#### Scenario: 显示可见行区间
- **WHEN** 预览内容超过一屏
- **THEN** 预览标题右侧 SHALL 显示当前可见行区间与总行数
- **THEN** 滚动到底后该指示 SHALL 落到最后一行

#### Scenario: 空预览与失败
- **WHEN** 选中会话没有可预览记录，或预览读取失败
- **THEN** 页面 SHALL 显示对应的中文提示
- **THEN** 系统 SHALL NOT 显示空白正文或伪造记录

### Requirement: 页面键位与分页
页面 SHALL 支持：上下键在列表焦点移动选中项、在预览焦点滚动内容；`PageUp` / `PageDown` 按一屏滚动内容或在列表上移动一屏选中项；`Home` / `End` 跳到内容首尾或列表首尾；右方向键与 `Tab` 切到预览、左方向键切回列表；`Enter` 恢复选中会话；`d` 请求删除选中会话；`Esc` 退出。所有滚动 SHALL 经视图端口执行，选中项变化 SHALL 重置预览偏移。

#### Scenario: 列表与预览的按键分工
- **WHEN** 焦点在列表且用户按上下键
- **THEN** 页面 SHALL 移动选中项并重置预览偏移
- **WHEN** 焦点在预览且用户按上下键
- **THEN** 页面 SHALL 只滚动内容，不改变选中项

#### Scenario: 分页与首尾
- **WHEN** 用户在预览焦点按 `PageDown`、`End`
- **THEN** 内容 SHALL 分别前进一屏与跳到末行
- **WHEN** 用户在列表焦点按 `Home`、`End`
- **THEN** 选中项 SHALL 分别跳到首个与最后一个候选

#### Scenario: 退出与恢复不改语义
- **WHEN** 用户在页面上按 `Enter` 或 `Esc`
- **THEN** 系统 SHALL 分别执行既有的恢复流程与关闭流程
- **THEN** 页面化 SHALL NOT 改变候选枚举、预览加载或删除确认的既有语义

### Requirement: 删除确认的页面化呈现
`/resume` 的删除确认 SHALL 继续使用独立确认 surface，并在 fullscreen 后端以页面呈现：页面标题表达待执行动作，正文包含目标会话标题、更新时间、不可恢复提示与失败原因，键位提示只列出确认与返回。inline 后端 SHALL 保持既有确认面板呈现，删除状态机与持久化语义 SHALL NOT 因呈现方式改变。

#### Scenario: 确认页面
- **WHEN** 用户在 `/resume` 页面按 `d` 请求删除
- **THEN** 系统 SHALL 以页面呈现该确认，展示目标标题、更新时间与不可恢复提示
- **THEN** 此时 SHALL NOT 删除任何 journal、索引条目或 settings sidecar

#### Scenario: 取消与失败
- **WHEN** 用户在确认页面按 `Esc`，或确认后删除失败
- **THEN** 系统 SHALL 分别返回原浏览器或保留确认上下文并显示中文原因
- **THEN** 焦点与预览滚动位置 SHALL 按既有语义恢复

