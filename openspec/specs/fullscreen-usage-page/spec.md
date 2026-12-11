# fullscreen-usage-page Specification

## Purpose
定义 fullscreen 后端 `/usage` 的整屏页面：双栏外壳与行号、两栏各自的窗口与滚动上界、
活动栏与键位语义、当日模型预取、页面指针与滚轮、极小终端降级，以及 fullscreen 交互实现
由组合根选择、inline 面板与共用 handler 不受影响。
## Requirements
### Requirement: 用量页面外壳与双栏布局
fullscreen 后端 SHALL 以整屏页面呈现 `usage` surface：页面行占满终端全部行数，SHALL NOT 在同屏保留会话窗口、composer、status line 或 footer 首行槽位。页面 SHALL 在固定行号上依次给出页面标题、上分隔线、全局汇总行、栏头、栏头下空行、主体、下分隔线与末行键位提示；页面首行 SHALL 是标题，SHALL NOT 渲染页眉、产品名行或标题之前的空行。安全渲染宽度足够时，主体 SHALL 为左右两栏：左栏日期列表、右栏选中日期的模型明细；不足时 SHALL 只显示焦点栏。每一行的显示宽度 SHALL NOT 超出安全渲染宽度。

#### Scenario: 宽终端同屏两栏
- **WHEN** usage 页面在安全宽度 ≥82 列的终端渲染
- **THEN** 主体 SHALL 同时显示日期列表与当日模型明细，并用一条竖线分隔
- **THEN** 左栏 SHALL 显示日期表表头与可见日期行
- **THEN** 右栏 SHALL 依次显示当日摘要行、模型表表头与可见模型行

#### Scenario: 窄终端只显示焦点栏
- **WHEN** usage 页面在安全宽度 <82 列的终端渲染
- **THEN** 页面 SHALL 只显示焦点栏及其栏头与表头
- **THEN** 键位提示 SHALL NOT 列出换栏动作

#### Scenario: 首行即标题
- **WHEN** 页面渲染第一行
- **THEN** 该行 SHALL 显示 `surface.title` 的文案
- **THEN** 页面 SHALL NOT 出现产品名行、命令面包屑或标题之前的空行

#### Scenario: 行宽不越界
- **WHEN** 页面在任意宽度下渲染，且模型标识或 token 数量级使表格列超出栏宽
- **THEN** 任一渲染行 SHALL NOT 超出安全渲染宽度
- **THEN** 超宽行 SHALL 按栏宽截断而不是折行

### Requirement: 两栏窗口与滚动上界同源
日期栏与模型栏 SHALL 各有独立的可见窗口与上界。页面主体高度 SHALL 由终端行数减去页面固定外壳行数得到；日期栏窗口 SHALL 为「主体行数减表头行」，模型栏窗口 SHALL 再减当日摘要行数。视图端口计算滚动上界与一屏行数时 SHALL 使用与页面渲染相同的窗口推导，并按栏位返回；command handler SHALL NOT 读取终端行列数或自行计算上界。

#### Scenario: 分页滚动不越过末行
- **WHEN** 用户连续按 `PageDown` 直到该栏末屏
- **THEN** 最后一屏 SHALL 停在最后一项
- **THEN** 系统 SHALL NOT 出现空白屏或越界偏移

#### Scenario: 摘要折行减少模型行数
- **WHEN** 当日摘要在一行内放不下而折成两行
- **THEN** 模型栏的可见行数 SHALL 相应减少一行
- **THEN** 该栏上界 SHALL 按同一份推导重新计算

#### Scenario: 高度变化后重新钳制
- **WHEN** 终端行数变化导致页面主体高度改变
- **THEN** 视图端口 SHALL 按新的主体高度重新推导两栏上界
- **THEN** 两栏偏移 SHALL 被钳制到新上界内

### Requirement: 活动栏与键位语义
`/usage` 页面 SHALL 以 `surface.view` 声明当前活动栏（`daily` 为日期栏、`dayModels` 为模型栏），并据此决定焦点样式与窄屏可见栏。`Tab`/`Shift+Tab` SHALL 换栏，`Enter` SHALL 从日期栏下钻到模型栏，`Esc`/`Backspace` SHALL 从模型栏回到日期栏，`Esc`/`q` 在日期栏 SHALL 关闭页面。方向键、`PageUp/PageDown` 与 `Home/End` SHALL 只作用于活动栏：日期栏移动选中日期并保持其可见，模型栏滚动窗口且不改变选中日期。日期变化时模型窗口 SHALL 归零，回到日期栏 SHALL 保留模型窗口的阅读位置。键位提示文案由渲染层派生，SHALL NOT 写在 surface 或 handler 中。

#### Scenario: 换栏与下钻
- **WHEN** 活动栏是日期栏且用户按下 `Tab` 或 `Enter`
- **THEN** `surface.view` SHALL 变为 `dayModels`
- **THEN** 系统 SHALL NOT 触发新的账本查询

#### Scenario: 从模型栏返回
- **WHEN** 活动栏是模型栏且用户按下 `Esc` 或 `Backspace`
- **THEN** `surface.view` SHALL 回到 `daily` 且选中日期不变
- **THEN** 模型窗口偏移 SHALL 保持不变

#### Scenario: 日期变化重置模型窗口
- **WHEN** 用户在日期栏把选中日期改到另一天
- **THEN** 模型窗口 SHALL 回到首行
- **THEN** 右栏 SHALL 显示新一天的摘要与模型行

#### Scenario: 关闭面板
- **WHEN** 活动栏是日期栏且用户按下 `Esc` 或 `q`
- **THEN** 系统 SHALL 关闭该 surface 并回到普通 composer footer

### Requirement: 当日模型随日期预取
打开 `usage` surface 时 SHALL 读取最新一天的模型聚合；选中日期变化时 SHALL 在同一次更新中刷新当日聚合。切换焦点、翻动窗口与滚动 SHALL NOT 触发新的账本查询。所有读取 SHALL 是只读的，SHALL NOT 追加 transcript record 或触发 provider request。

#### Scenario: 打开即拥有当日模型
- **WHEN** 用户提交 `/usage` 且本地存在 usage 记录
- **THEN** 系统 SHALL 已持有最新一天的模型聚合
- **THEN** surface 的模型列表 SHALL 与该日期对应

#### Scenario: 下钻不重复查询
- **WHEN** 用户在打开面板后仅切换焦点栏
- **THEN** 系统 SHALL NOT 追加账本查询
- **THEN** 右栏内容 SHALL 保持不变

### Requirement: 页面指针与滚轮
页面 SHALL 按 footer 相对行坐标发布指针区域：每个可见日期行 SHALL 发布一个以日期为标识的点击目标，并声明 hover 高亮语义——hover SHALL 只改变该行的视觉表现，SHALL NOT 改变选中日期、当日模型栏内容、活动栏或滚动偏移。点击 SHALL 分两级：点击未选中日期 SHALL 选中该日期、把焦点移回日期栏并刷新当日模型栏，视图 SHALL 回到日期视图；点击当前已选中日期 SHALL 在日期视图与当日模型视图之间切换，即下钻或收起。失效标识 SHALL NOT 改变选择。日期栏可见时 SHALL 发布该栏列区间内的滚轮区域，滚轮 SHALL 逐天移动选中日期、刷新当日模型栏并把视图带回日期视图，SHALL NOT 下钻。模型栏可见时 SHALL 发布该栏列区间内的滚轮区域，滚轮 SHALL 滚动模型窗口并把焦点交给模型栏，SHALL NOT 改变选中日期；只显示日期栏的窄屏布局 SHALL NOT 发布模型栏区域，反之亦然。

#### Scenario: hover 不改变选中日期
- **WHEN** 用户在日期列表中划过若干可见日期行
- **THEN** 系统 SHALL 只高亮被悬停行并重绘
- **THEN** 选中日期、模型栏内容与活动栏 SHALL 保持不变

#### Scenario: 首次点击选中日期
- **WHEN** 用户点击某个当前未选中的可见日期行
- **THEN** 系统 SHALL 选中该日期、把焦点移到日期栏并刷新当日模型栏
- **THEN** 视图 SHALL 回到日期视图
- **THEN** 系统 SHALL NOT 命中表头、摘要或未显示的日期

#### Scenario: 再次点击切换下钻
- **WHEN** 用户点击当前已选中的可见日期行
- **THEN** 系统 SHALL 在日期视图与当日模型视图之间切换
- **THEN** 选中日期与模型栏数据 SHALL 保持不变

#### Scenario: 日期栏滚轮移动选中日期
- **WHEN** 用户在日期栏列区间滚动
- **THEN** 系统 SHALL 选中相邻日期、刷新当日模型栏并把视图带回日期视图
- **THEN** 系统 SHALL NOT 下钻或关闭页面

#### Scenario: 滚轮只作用于模型栏
- **WHEN** 用户在模型栏列区间使用滚轮
- **THEN** 系统 SHALL 滚动模型窗口
- **THEN** 选中日期 SHALL 保持不变

### Requirement: 极小终端降级
当终端列数或行数不足以容纳页面外壳与至少一行主体时，页面 SHALL 退化为单行提示（包含调整终端尺寸的建议与退出键），SHALL NOT 输出越界内容或半截布局。该降级 SHALL 保持 `Esc` 可退出。

#### Scenario: 终端过小
- **WHEN** 页面渲染时终端列数小于外壳所需最小宽度或行数小于最小高度
- **THEN** 页面 SHALL 只显示一行尺寸提示
- **THEN** 用户按 `Esc` SHALL 仍能退出该 surface

### Requirement: fullscreen 交互实现由组合根选择
fullscreen 后端的 `/usage` 交互实现 SHALL 来自独立的 handler 集合，由组合根按渲染模式选择；handler 自身 SHALL NOT 读取渲染后端或终端能力。命令名、描述与 `allowDuringAssistantTurn` SHALL 与共用实现一致，因此帮助列表与 slash 建议不受影响。共用 `/usage` handler 的行为 SHALL NOT 因本变更改变。

#### Scenario: fullscreen 装配专用实现
- **WHEN** 组合根按 `ui.renderMode` 装配 fullscreen 后端
- **THEN** `/usage` SHALL 由 fullscreen 交互实现处理（双栏、活动栏、预取当日模型）
- **THEN** 其余命令 SHALL 继续使用各自的共用实现

#### Scenario: inline 装配不受影响
- **WHEN** 组合根装配 inline 后端或 `--once` 路径
- **THEN** `/usage` SHALL 继续使用共用实现
- **THEN** 其可见输出与交互 SHALL 与本变更前一致

### Requirement: inline 面板呈现保持不变
inline 后端的 `/usage` SHALL 继续以单栏 boxed 卡片呈现：按日视图显示日期列表卡片，当日模型视图显示选中日期的模型明细卡片，标题分别为 `<title> · 按日期` 与 `<title> · <localDay> · 各模型`。inline 面板 SHALL NOT 同屏显示两栏，也 SHALL NOT 引入 `Tab` 换栏或当日模型预取。

#### Scenario: 面板只画一张卡片
- **WHEN** inline 后端渲染 usage surface
- **THEN** 系统 SHALL 只输出一张卡片
- **THEN** 该卡片 SHALL 对应当前视图

#### Scenario: 面板标题文案稳定
- **WHEN** 面板处于按日视图或当日模型视图
- **THEN** 卡片标题 SHALL 分别以「按日期」或「各模型」结尾

