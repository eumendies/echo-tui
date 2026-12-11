# fullscreen-copy-page Specification

## Purpose
TBD - created by archiving change add-fullscreen-copy-page. Update Purpose after archive.
## Requirements
### Requirement: 复制页面外壳与双栏布局
fullscreen 后端 SHALL 以整屏页面呈现 `copy` surface：页面行 SHALL 占满终端全部行数，SHALL NOT 在同屏保留会话窗口、composer、status line 或 footer 首行槽位。页面 SHALL 在固定行号上依次给出页面标题、上分隔线、汇总行、栏头、栏头下空行、主体、下分隔线与末行键位提示；页面首行 SHALL 是标题，SHALL NOT 渲染页眉、产品名行或标题之前的空行。安全渲染宽度足够时主体 SHALL 为左右两栏：左栏可复制消息列表、右栏当前消息原文预览；不足时 SHALL 只显示焦点栏。任一渲染行 SHALL NOT 超出安全渲染宽度。

#### Scenario: 宽终端同屏两栏
- **WHEN** copy 页面在安全宽度 ≥82 列的终端渲染
- **THEN** 主体 SHALL 同时显示消息列表与原文预览，并用一条竖线分隔
- **THEN** 左栏 SHALL 显示汇总行、栏头与可见消息行
- **THEN** 右栏 SHALL 依次显示预览标题、元信息与折行后的原文

#### Scenario: 窄终端只显示焦点栏
- **WHEN** copy 页面在安全宽度 <82 列的终端渲染
- **THEN** 页面 SHALL 只显示焦点栏及其栏头
- **THEN** 键位提示 SHALL NOT 列出换栏动作之外的其他栏内容

#### Scenario: 首行即标题
- **WHEN** 页面渲染第一行
- **THEN** 该行 SHALL 显示 `surface.title` 的文案
- **THEN** 页面 SHALL NOT 出现产品名行、命令面包屑或标题之前的空行

#### Scenario: 行宽不越界
- **WHEN** 页面在任意宽度下渲染，且消息含超长段落或宽字符
- **THEN** 任一渲染行 SHALL NOT 超出安全渲染宽度
- **THEN** 超宽内容 SHALL 按栏宽折行或截断，而不是越界写入

### Requirement: 列表窗口与预览折行投影同源
列表窗口 SHALL 以当前选中项居中开窗，溢出时首/末行 SHALL 换成未显示数量的提示行。预览 SHALL 使用源文本折行投影：SHALL NOT 解析 Markdown、SHALL NOT 应用语法高亮，也 SHALL NOT 在复制结果里插入视觉换行。页面主体高度与滚动上界 SHALL 由同一份页面行号推导：列表主体高为整屏行数减 7，预览正文高为整屏行数减 10。视图端口 SHALL 使用与页面渲染相同的预览列宽与同一条折行投影计算上界与一屏行数；command handler SHALL NOT 读取终端行列数或自行计算上界。

#### Scenario: 分页滚动不越过末行
- **WHEN** 用户在预览焦点连续按 `PageDown` 直到末屏
- **THEN** 最后一屏 SHALL 停在原文最后一行
- **THEN** 系统 SHALL NOT 出现空白屏或越界偏移

#### Scenario: 高度变化后重新钳制
- **WHEN** 终端行数变化导致预览正文高度改变
- **THEN** 视图端口 SHALL 按新的主体高度重新计算上界
- **THEN** 当前偏移 SHALL 被钳制到新上界内

#### Scenario: 预览保留原文
- **WHEN** 当前消息包含 Markdown 标记、缩进代码块或空行
- **THEN** 预览 SHALL 显示原始字符，只在屏幕宽度处折行
- **THEN** 复制结果 SHALL NOT 包含预览引入的换行

#### Scenario: 列表溢出
- **WHEN** 消息数量超过列表主体高度
- **THEN** 列表 SHALL 在窗口首行或末行显示未显示数量提示
- **THEN** 该提示行 SHALL NOT 成为可选中或可点击的消息

### Requirement: 勾选标记与焦点语言
页面 SHALL 复用共享 focus 语言与 `/copy` 的勾选语义：当前光标行 SHALL 用 `▌` 表达焦点，焦点在列表时 SHALL 叠加 `selectionBackground` 与高亮文本；`●/○` SHALL 表达消息是否被勾选，勾选状态 SHALL 独立于光标位置。汇总行 SHALL 显示已选择数量与可复制消息总数。角色前缀配色 SHALL 与 inline 面板一致。

#### Scenario: 勾选切换
- **WHEN** 用户在列表焦点按下 `Space`
- **THEN** 当前消息的 `●/○` 标记 SHALL 切换
- **THEN** 光标位置 SHALL 保持不变

#### Scenario: 移动光标只改焦点
- **WHEN** 用户按 `↑` / `↓` 移动当前消息
- **THEN** 焦点行与预览 SHALL 更新为新的当前消息
- **THEN** 已有勾选状态 SHALL NOT 改变

#### Scenario: 焦点离开列表
- **WHEN** 焦点切到预览
- **THEN** 当前行 SHALL 保留焦点竖条，SHALL NOT 叠加焦点背景
- **THEN** 勾选标记 SHALL 保持不变

### Requirement: 页面键位与分页
页面 SHALL 支持 `↑`/`↓` 移动或滚动、`Space` 勾选、`Tab`/`→` 切换到预览、`←` 回到列表、`Enter` 复制与 `Esc` 关闭；`Esc` SHALL 在任何焦点与任何宽度下关闭页面。`PageUp`/`PageDown` 与 `Home`/`End` SHALL 作用于当前焦点区域：预览焦点按一屏或首尾滚动原文，列表焦点按固定步长移动当前消息或跳到首/末条。键位提示 SHALL 由渲染层根据 surface 状态派生，并按可用宽度逐级收起次要动作。

#### Scenario: 预览翻页
- **WHEN** 焦点在预览且用户按下 `PageDown`
- **THEN** 预览偏移 SHALL 增加一屏
- **THEN** 当前消息、勾选状态与列表窗口 SHALL NOT 改变

#### Scenario: 列表翻页
- **WHEN** 焦点在列表且用户按下 `PageDown` 或 `End`
- **THEN** 当前消息 SHALL 按步长移动或跳到末条
- **THEN** 预览 SHALL 回到新的当前消息并在起始位置显示

#### Scenario: 窄屏退出
- **WHEN** 页面处于窄屏单栏预览状态且用户按下 `Esc`
- **THEN** 系统 SHALL 关闭 copy surface
- **THEN** 用户 SHALL 可以用 `←` 或 `Tab` 先回到列表

#### Scenario: 提示随宽度降级
- **WHEN** 终端宽度变窄导致完整提示放不下
- **THEN** 系统 SHALL 依次收起次要动作，只保留主操作与退出提示
- **THEN** 提示 SHALL NOT 超出安全渲染宽度

### Requirement: 页面指针与滚轮
页面 SHALL 按 footer 相对行坐标发布指针区域：每个可见消息行 SHALL 发布一个以消息 id 为标识的点击目标，并声明 hover 高亮语义——hover SHALL 只改变该行的视觉表现，SHALL NOT 改变当前消息、勾选集合、预览内容或滚动偏移。点击 SHALL 分两级：点击未选中消息 SHALL 把焦点移回列表、选中该消息并重置预览偏移（与键盘移动当前项同口径），SHALL NOT 改变勾选状态；点击当前已选中消息 SHALL 执行与 `Space` 相同的勾选切换。溢出提示行与空态说明 SHALL NOT 发布点击目标，失效标识 SHALL NOT 改变选择。列表列 SHALL 发布滚轮区域并逐项移动当前消息（重置预览偏移但不改勾选）。预览可见时 SHALL 发布该栏列区间内的滚轮区域，滚轮 SHALL 滚动原文并把焦点交给预览，SHALL NOT 改变当前消息或勾选；窄屏只显示列表时 SHALL NOT 发布该区域。

#### Scenario: hover 不改变当前消息与勾选
- **WHEN** 用户在消息列表中划过若干可见消息行
- **THEN** 系统 SHALL 只高亮被悬停行并重绘
- **THEN** 当前消息、勾选集合与预览内容 SHALL 保持不变

#### Scenario: 首次点击选中消息
- **WHEN** 用户点击某个当前未选中的可见消息行
- **THEN** 系统 SHALL 选中该消息、把焦点移到列表并重置预览偏移
- **THEN** 该消息的勾选状态 SHALL 保持不变
- **THEN** 系统 SHALL NOT 命中栏头、汇总行、提示行或未显示的消息

#### Scenario: 再次点击切换勾选
- **WHEN** 用户点击当前已选中的可见消息行
- **THEN** 系统 SHALL 执行与 `Space` 相同的勾选切换
- **THEN** 页面 SHALL 保持打开，且 SHALL NOT 写入剪贴板

#### Scenario: 列表滚轮移动当前消息
- **WHEN** 用户在消息列表列区间滚动
- **THEN** 系统 SHALL 逐项移动当前消息并重置预览偏移
- **THEN** 勾选集合与剪贴板 SHALL 保持不变

#### Scenario: 滚轮只作用于预览
- **WHEN** 用户在预览列区间使用滚轮
- **THEN** 系统 SHALL 滚动原文并聚焦预览
- **THEN** 当前消息与勾选状态 SHALL 保持不变
- **THEN** 系统 SHALL NOT 写入剪贴板或关闭页面

### Requirement: notice 让行
页面 SHALL 在 `surface.notice` 非空时把它显示在下分隔线之上，并让主体各减一行；提示 SHALL NOT 覆盖键位行或下分隔线。视图端口 SHALL 使用同一份主体高度推导重新钳制偏移。

#### Scenario: 空选择提示
- **WHEN** 用户未勾选任何消息就按下 `Enter`
- **THEN** 页面 SHALL 保持打开并显示「请先选择至少一条消息」
- **THEN** 系统 SHALL NOT 写入剪贴板

#### Scenario: 复制失败提示
- **WHEN** 剪贴板写入失败
- **THEN** 页面 SHALL 保持打开并显示失败原因
- **THEN** 已有勾选状态 SHALL 保持不变

### Requirement: 极小终端降级
当终端列数或行数不足以容纳页面外壳与至少一行主体时，页面 SHALL 退化为单行提示（包含调整终端尺寸的建议与退出键），SHALL NOT 输出越界内容或半截布局。该降级 SHALL 保持 `Esc` 可退出。

#### Scenario: 终端过小
- **WHEN** 页面渲染时终端列数小于 30 或行数小于 14
- **THEN** 页面 SHALL 只显示一行尺寸提示
- **THEN** 用户按 `Esc` SHALL 仍能关闭该 surface

### Requirement: inline 面板与 surface 协议保持不变
inline 后端 SHALL 继续以既有 boxed 双栏面板呈现 `copy` surface；除底部提示行外，其逐行输出、点击区域与滚轮区域 SHALL 与本变更前一致。提示行 SHALL 在内容溢出时列出分页键，并 SHALL 按面板可用列宽逐级收起次要动作，最窄一档 SHALL 仍保留退出键。`CopyCommandSurface` SHALL NOT 新增字段，command handler SHALL NOT 感知渲染后端。共用 handler 的变更 SHALL 只表现为新增分页与首尾键位，以及键盘移动当前项时重置预览偏移。

#### Scenario: inline 输出只在提示行变化
- **WHEN** inline 后端渲染 copy surface
- **THEN** 除提示行外，输出 SHALL 与变更前的面板渲染逐字节一致
- **THEN** 面板预算、框线与提示行 SHALL 保持不变
- **THEN** 提示行 SHALL 只在内容溢出时补出分页键，宽终端 SHALL NOT 因新增键位而丢字

#### Scenario: 窄终端提示降级
- **WHEN** 面板可用列宽不足以容纳完整提示
- **THEN** 提示 SHALL 依次收起换栏与次要动作
- **THEN** 退出键 SHALL 仍出现在提示中

#### Scenario: 协议与装配不变
- **WHEN** 组合根装配 inline 或 fullscreen 后端
- **THEN** 两者 SHALL 使用同一个 `CopyCommandHandler` 与同一份 surface 协议
- **THEN** 系统 SHALL NOT 新增 fullscreen 专属 copy handler

