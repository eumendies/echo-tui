# fullscreen-status-line-interaction Specification

## Purpose
TBD - created by archiving change add-fullscreen-status-line-popover. Update Purpose after archive.
## Requirements
### Requirement: status line 段的可交互性
fullscreen 模式 SHALL 为主会话和 `/btw` 的 status line 上的模型段、推理强度段与会话标题段，以及主会话 status line 的目录段产出 footer 坐标空间的可点区域，并声明 hover 高亮语义。当主会话 status line 渲染了 `ctx` 段（即存在最近一次真实 provider context usage）时，该段 SHALL 同样产出 footer 坐标空间的可点区域。hover SHALL 只改变该段的视觉表现并请求一次重绘，SHALL NOT 改变选中项、模型、effort、当前会话、工作目录、浮层开关或任何持久化状态。点击 SHALL 打开与该段对应的浮层：模型段与推理强度段分别打开模型列表与推理强度列表，会话标题段打开会话切换浮层，`ctx` 段打开 context 用量浮层，目录段打开目录浏览浮层。可命中范围 SHALL 只覆盖该段的可见文本区间。该段被配置关闭或显示只读子 Agent 视图时，系统 SHALL NOT 产出对应区域；`ctx` 段还 SHALL 在没有 provider context usage 时不产出区域。助手回合进行中点击会话标题段或目录段时 SHALL NOT 打开浮层，SHALL 通过既有本地提示通道给出中文提示；助手回合进行中点击 `ctx` 段 SHALL 照常打开 context 用量浮层，且 SHALL NOT 中断该回合。

#### Scenario: hover 只改视觉
- **WHEN** 指针移入或移出模型段、推理强度段、会话标题段、目录段或 `ctx` 段的可见文本区间
- **THEN** 系统 SHALL 使悬停段的可见文字使用主题 `white` 字色（推理强度包含 `effort` 标签和值，目录段包含 `dir` 标签和目录名），移出时恢复原样，并重绘一次；不改变底色或列区间，不添加下划线
- **THEN** 系统 SHALL NOT 打开浮层、修改模型、改变当前会话、改变工作目录或改变 composer 内容

#### Scenario: 点击打开对应浮层
- **WHEN** 鼠标左键落在模型段、推理强度段、会话标题段、目录段或 `ctx` 段的可见文本区间内
- **THEN** 系统 SHALL 打开与点击段对应的浮层
- **THEN** 系统 SHALL NOT 因打开浮层改变当前模型、effort、会话或工作目录

#### Scenario: 点击 ctx 段打开用量卡
- **WHEN** 主会话 status line 显示 `ctx` 段且用户点击该段
- **THEN** 系统 SHALL 在 composer 上方打开 context 用量浮层
- **THEN** 该浮层 SHALL 展示最近一次真实 provider context usage 的构成

#### Scenario: 无 provider usage 时 ctx 段纯展示
- **WHEN** 尚未收到真实 provider context usage，或 `ui.statusLine.contextUsage` 为 `false`
- **THEN** 系统 SHALL NOT 为 `ctx` 段产出可点区域
- **THEN** 点击该位置 SHALL NOT 打开任何浮层

#### Scenario: 段文本之外不可命中
- **WHEN** 指针落在 status line 上但不在任何可交互段的文本区间内
- **THEN** 系统 SHALL 视为未命中任何区域
- **THEN** 系统 SHALL NOT 打开浮层或产生高亮

#### Scenario: 段被关闭
- **WHEN** 用户配置关闭了模型段、推理强度段、会话标题段、目录段或 `ctx` 段
- **THEN** 系统 SHALL NOT 为该段产出可点区域
- **THEN** 该段 SHALL 保持纯展示

#### Scenario: 子 Agent 状态栏只读
- **WHEN** fullscreen 显示只读子 Agent 视图
- **THEN** 模型段、推理强度段、会话标题段、目录段与 `ctx` 段 SHALL 保持纯展示，不响应 hover 或打开浮层
- **THEN** 切窗前遗留的状态栏命中区域 SHALL NOT 在子 Agent 视图内打开任何浮层

#### Scenario: btw 视图的目录段保持纯展示
- **WHEN** fullscreen 显示 `/btw` 旁路视图
- **THEN** 该视图 status line 的模型段、推理强度段与会话标题段 SHALL 保持既有可交互行为
- **THEN** 目录段 SHALL 保持纯展示，点击 SHALL NOT 打开目录浮层

#### Scenario: 运行中点击会话标题段
- **WHEN** 助手回合正在生成且用户点击会话标题段
- **THEN** 系统 SHALL NOT 打开会话切换浮层
- **THEN** 系统 SHALL 通过既有本地提示通道给出中文提示，且不改变当前会话

#### Scenario: 运行中点击目录段
- **WHEN** 助手回合正在生成且用户点击目录段
- **THEN** 系统 SHALL NOT 打开目录浏览浮层
- **THEN** 系统 SHALL 通过既有本地提示通道给出中文提示，且不改变当前工作目录与当前会话

#### Scenario: 运行中点击 ctx 段
- **WHEN** 助手回合正在生成且用户点击 `ctx` 段
- **THEN** 系统 SHALL 打开 context 用量浮层
- **THEN** 该回合 SHALL NOT 被中断或排队

### Requirement: 状态栏浮层的显示
模型、推理强度、会话切换与目录浮层 SHALL 以无边框的通栏主题卡片显示，占满终端安全宽度，底边紧贴 composer 上沿但不覆盖或移动 composer。空间足够时 SHALL 保留内边距和标题留白，并用主题竖条和色带一起表示键盘焦点。打开任一浮层时，系统 SHALL 隐藏输入光标，保留 composer 边框和正文的正常样式，降低 status line 可选段的强调样式，同时降低会话文字对比度、不铺底色、不降低卡片对比度。浮层标题由快照给出，会话浮层额外显示「当前」徽标与会话更新时间，目录浮层标题附带当前浏览目录的绝对路径。超长条目 SHALL 截断，卡片高度 SHALL 不超过会话窗口高度。选项多于可容纳行数且有空间保留提示行时，系统 SHALL 在列表底部显示当前可见区间与总数（形如 `6–12 / 12`）。关闭后 SHALL 恢复被遮盖的会话内容、提示和原有样式。

#### Scenario: 打开模型面板
- **WHEN** 用户点击模型段
- **THEN** 系统 SHALL 在 composer 上方显示与其紧贴的通栏模型面板，并将初始焦点放在当前会话模型上
- **THEN** 空间足够时系统 SHALL 弱化显示右侧的 provider 列

#### Scenario: 打开会话切换浮层
- **WHEN** 用户点击会话标题段
- **THEN** 系统 SHALL 在 composer 上方显示通栏会话列表，标题为会话切换
- **THEN** 每行 SHALL 显示会话标题，宽度允许时右对齐显示更新时间，当前会话行 SHALL 显示「当前」徽标

#### Scenario: 打开目录浮层
- **WHEN** 用户点击目录段
- **THEN** 系统 SHALL 在 composer 上方显示与其紧贴的通栏目录列表
- **THEN** 标题 SHALL 显示当前浏览目录的绝对路径，首行 SHALL 是「切换到此目录」动作行，其后是非根目录的 `../` 上级入口

#### Scenario: provider 使用行内剩余宽度
- **WHEN** 模型面板显示 provider，且模型名后的可用显示列能容纳完整名称
- **THEN** 系统 SHALL 完整显示并右对齐该 provider，不得因固定列宽提前截断
- **THEN** 当行内空间不足时 SHALL 优先保留模型名，再截断或省略 provider

#### Scenario: 打开推理强度面板
- **WHEN** 用户点击推理强度段
- **THEN** 系统 SHALL 在 composer 上方显示与其紧贴的通栏推理强度面板，并将初始焦点放在当前推理强度上
- **THEN** 卡片外的会话 SHALL 保持原有底色且文字降低对比度

#### Scenario: composer 上方有提示
- **WHEN** composer 上方有 spacer、引用或排队提示且任一浮层打开
- **THEN** 系统 SHALL 将面板直接贴在 composer 上沿，必要时覆盖前置提示而不改变布局
- **THEN** 关闭面板后系统 SHALL 恢复被覆盖的提示

#### Scenario: 移动焦点而未提交
- **WHEN** 用户在任一浮层中上下移动焦点而未提交
- **THEN** 键盘焦点色带及可见的主题竖条 SHALL 跟随焦点移到同一行
- **THEN** 系统 SHALL NOT 改变当前会话、模型、推理强度或工作目录

#### Scenario: 选项过多时显示可见区间
- **WHEN** 可用行数放不下全部选项
- **THEN** 系统 SHALL 只显示可容纳的选项
- **THEN** 系统 SHALL 在列表底部显示形如 `6–12 / 12` 的可见区间与总数

#### Scenario: 极小终端
- **WHEN** 会话窗口只保留最少行数
- **THEN** 菜单 SHALL 至少显示一个可操作选项
- **THEN** 帧 SHALL 仍恰好为终端总行数且 SHALL NOT 越界

### Requirement: 菜单导航与提交
浮层打开时，上移与下移键 SHALL 在选项之间移动选中项并在边界处停止；`Home` / `End` SHALL 仅在会话切换浮层中可用，分别跳到首项与末项；左右移动键 SHALL 仅由目录浮层用于下钻与回退，其他浮层 SHALL NOT 因左右移动键改变焦点或提交；回车键 SHALL 提交当前选中项；`Esc` SHALL 关闭浮层且不改变当前模型、effort、当前会话或工作目录；鼠标左键点击选项 SHALL 等同于选中并提交该项。模型与推理强度面板的提交 SHALL 复用会话级模型提交通道，保持既有「只影响当前会话、不改写用户级默认配置」的语义；会话切换浮层的提交 SHALL 遵循 `fullscreen-session-picker` 规定的切换事务；目录浮层的导航细节与提交 SHALL 遵循 `fullscreen-dir-picker` 规定的浏览语义与目录切换事务。提交成功后系统 SHALL 关闭浮层并重绘 status line；提交失败时系统 SHALL 关闭浮层、保留原有选择并通过既有本地提示通道报告错误。任何非导航按键 SHALL 先关闭菜单，再把按键交回下层处理。

#### Scenario: 键盘导航并提交
- **WHEN** 菜单打开且用户按下移动键改变选中项后按下回车
- **THEN** 系统 SHALL 提交新的选中项并关闭菜单
- **THEN** status line SHALL 显示新的模型、effort、会话标题或目录名

#### Scenario: 会话浮层的首尾跳转
- **WHEN** 会话切换浮层打开且用户按下 `Home` 或 `End`
- **THEN** 焦点 SHALL 分别跳到首项与末项
- **THEN** 模型、推理强度与目录浮层 SHALL NOT 因这些按键改变焦点或提交

#### Scenario: 目录浮层的左右移动键
- **WHEN** 目录浮层打开且用户按下左右移动键
- **THEN** 系统 SHALL 按目录浮层规则下钻或回退浏览路径，且 SHALL NOT 提交切换
- **THEN** 模型、推理强度与会话切换浮层 SHALL NOT 因这些按键改变焦点或提交

#### Scenario: 滚轮导航溢出列表
- **WHEN** 鼠标交互已开启、浮层有未显示项，且指针在浮层矩形内滚动
- **THEN** 系统 SHALL 按滚轮方向逐次移动一项焦点，在列表边界停止，必要时更新可见选项
- **THEN** 系统 SHALL NOT 提交选项、关闭浮层或滚动底层会话

#### Scenario: 滚轮不命中浮层列表
- **WHEN** 浮层打开且所有选项都可见，或指针在浮层矩形外滚动
- **THEN** 系统 SHALL NOT 改变浮层焦点或滚动底层会话

#### Scenario: 点击提交
- **WHEN** 用户用鼠标左键点击某个选项
- **THEN** 系统 SHALL 提交该选项并关闭菜单
- **THEN** 用户 SHALL 能直接点击状态栏上的对应段重新打开菜单，无需触发额外重绘

#### Scenario: Esc 关闭
- **WHEN** 菜单打开且用户按下 Esc
- **THEN** 系统 SHALL 关闭菜单
- **THEN** 当前模型、effort、会话与工作目录 SHALL 保持不变

#### Scenario: 提交失败
- **WHEN** 提交选中项失败
- **THEN** 系统 SHALL 关闭菜单并保留原有选择
- **THEN** 系统 SHALL 通过既有本地提示通道报告错误

#### Scenario: 非导航按键透传
- **WHEN** 菜单打开且用户输入普通文本、斜杠命令或其它快捷键
- **THEN** 系统 SHALL 先关闭菜单
- **THEN** 该按键 SHALL 继续由下层消费者处理

