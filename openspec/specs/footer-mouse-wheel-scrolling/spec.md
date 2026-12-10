# footer-mouse-wheel-scrolling Specification

## Purpose
TBD - created by archiving change add-footer-mouse-wheel-scrolling. Update Purpose after archive.
## Requirements
### Requirement: 仅双栏右侧预览或详情可由滚轮滚动
file picker、`/resume`、`/copy` 和 `/diff` SHALL 为实际可见的右侧预览/详情主体提供垂直滚轮区域，每个有效的无修饰符垂直滚轮报告 SHALL 只沿方向滚动当前选中项的右侧内容一个步长，偏移 SHALL 依据实际 viewport 可见高度钳制。滚轮在右栏产生有效滚动时 SHALL 将焦点切到 preview/detail，即使滚动前处于 list focus；无可滚动内容或到达边界时 SHALL 保持焦点、选择、偏移、预览请求和会话状态不变，且 SHALL 不产生多余重绘。整屏页面呈现时该区域 SHALL 限定在页面声明的列区间，面板呈现时 SHALL 限定在面板右栏。

#### Scenario: 从列表焦点直接滚动右栏
- **WHEN** file picker、`/resume`、`/copy` 或 `/diff` 处于左栏焦点，鼠标在右栏可见主体滚动
- **AND** 当前预览/详情可沿该方向滚动
- **THEN** 系统 SHALL 将右侧内容滚动一步，并切换右侧焦点
- **THEN** 系统 SHALL 不改变左栏选中项或执行确认、目录进入、会话恢复、复制等动作

#### Scenario: 右栏空白主体可滚动
- **WHEN** 预览/详情有可滚动内容且鼠标落在右栏已绘制的主体空白行
- **THEN** 系统 SHALL 按对应方向滚动当前右栏内容
- **THEN** 系统 SHALL NOT 为该行生成可点击的列表项

#### Scenario: 边界、空列表及加载中
- **WHEN** 当前预览/详情为空、正在加载、不可滚动或已到对应方向边界
- **THEN** 系统 SHALL 不改变焦点、选中项、滚动偏移、预览请求或会话状态
- **THEN** 系统 SHALL 不执行多余重绘

### Requirement: 滚轮沿用当前鼠标能力及终端原生滚动边界
系统 SHALL 仅在 `ui.mouseInteractionEnabled` 为 true、TTY 可用且当前 active consumer 声明对应栏位的滚轮能力时处理该区域的滚轮报告。启用 tracking 期间落在未发布滚轮区域的坐标（标题、边框、分隔线、不可选行或 surface 外）SHALL 被忽略，系统 SHALL NOT 尝试转交或回放宿主原生 scrollback。设置关闭、非 TTY/headless、unsupported surface（包括 `/effort`）及列表关闭时 SHALL 保持既有键盘和终端原生滚动路径。fullscreen 模式下，未命中任何 footer 滚轮区域的滚轮报告 SHALL 按 `fullscreen-transcript-viewport` 滚动会话窗口视口，而不是被忽略。

#### Scenario: 滚轮命中未发布区域的坐标
- **WHEN** 滚轮落在标题、边框、分隔线、不可选行或 surface 之外
- **THEN** 系统 SHALL 不改变列表、预览、composer 或 transcript
- **THEN** 系统 SHALL NOT 伪造宿主 scrollback 滚动

#### Scenario: fullscreen 模式 surface 外滚轮滚动会话
- **WHEN** fullscreen 模式开启鼠标交互且滚轮落在会话窗口而非任何 footer 滚轮区域
- **THEN** 系统 SHALL 按会话视口语义滚动已提交内容
- **THEN** 系统 SHALL NOT 改变当前 surface 的选中项、焦点或会话状态

#### Scenario: 关闭设置恢复原生路径
- **WHEN** 用户关闭 UI 鼠标交互或关闭支持的列表
- **THEN** 系统 SHALL 禁用对应鼠标 tracking 并清除滚轮区域与校准
- **THEN** 用户 SHALL 能按宿主终端既有方式使用原生 scrollback

### Requirement: question surface 活跃时的滚轮分工
fullscreen question-surface 活跃时，滚轮落在会话窗口区域 SHALL 由 fullscreen transcript viewport 处理；滚轮落在 surface 选项、tab、提示行或 surface 底色区域 SHALL NOT 改变问题 focus、选中、草稿、tab 或提交状态。该能力 SHALL NOT 依赖 `ui.mouseInteractionEnabled` 才允许 transcript 回看，因为 fullscreen 的会话滚轮是基础能力；surface 自身的点击/tab 交互仍遵守既有鼠标开关。系统 SHALL NOT 将滚轮解释为确认、提交或取消。

#### Scenario: 在 transcript 上滚轮
- **WHEN** fullscreen question surface 活跃且滚轮落在 surface 上方的 transcript 区域
- **THEN** 系统 SHALL 将滚轮交给 fullscreen 视口处理
- **THEN** question surface、当前 focus、草稿和 tab SHALL 保持不变

#### Scenario: 在 surface 上滚轮
- **WHEN** fullscreen question surface 活跃且滚轮落在选项、tab、提示行或 surface 底色
- **THEN** 系统 SHALL 忽略该滚轮
- **THEN** 系统 SHALL NOT 改变选择、草稿或提交状态

#### Scenario: 鼠标交互关闭
- **WHEN** `ui.mouseInteractionEnabled` 为 false 且 fullscreen question surface 活跃
- **THEN** transcript 垂直滚轮 SHALL 仍可用于回看
- **THEN** surface 内的可选交互 SHALL 遵守既有鼠标开关

### Requirement: 列表列滚轮逐项移动当前项
file picker、`/resume`、`/copy` 和 `/diff` SHALL 在左栏可选中列表列的可见列区间内发布一个垂直滚轮区域，且仅在该列表确实存在可移动候选时发布；列表为空、窄屏没有左栏或该项不可选时 SHALL NOT 发布。列表列没有独立的视觉偏移，因此滚轮 SHALL 与方向键走同一条路径逐项移动当前项：`/resume` SHALL 选中相邻会话、清除过期 notice、重置预览偏移并按既有防抖规则请求 preview；`/copy` SHALL 移动当前消息并重置预览偏移，SHALL NOT 改变勾选集合；`/diff` SHALL 移动当前文件并从详情顶部展示；file picker SHALL 移动当前条目、把焦点交回列表并重置预览偏移。滚轮 SHALL NOT 执行恢复会话、勾选切换、进入目录、剪贴板写入或任何页面提交动作；到达边界时 SHALL 保持选中项、焦点、偏移与预览请求不变。列表列区域与右侧预览/详情区域 SHALL NOT 重叠。

#### Scenario: 列表滚轮移动当前项
- **WHEN** 用户在左栏列表列区间滚动且存在相邻候选
- **THEN** 系统 SHALL 把当前项移动一格，并按该 surface 的规则刷新预览/详情与焦点
- **THEN** 系统 SHALL NOT 执行提交动作或改变勾选集合

#### Scenario: 边界上无副作用
- **WHEN** 列表已到该方向边界，用户继续朝该方向滚动
- **THEN** 系统 SHALL 保持选中项、焦点、偏移与预览请求不变
- **THEN** 列表滚轮区域 SHALL 继续发布，使用户可以往回滚

#### Scenario: 空列表与窄屏
- **WHEN** 列表为空、窄屏没有左栏，或该列表没有可选中候选
- **THEN** 系统 SHALL NOT 发布列表滚轮区域
- **THEN** 滚轮落在该列区间 SHALL NOT 改变任何状态

#### Scenario: 双栏滚动分工
- **WHEN** 同屏显示列表与预览
- **THEN** 落在列表列区间的滚轮 SHALL 由列表处理
- **THEN** 落在预览列区间的滚轮 SHALL 只滚动预览

