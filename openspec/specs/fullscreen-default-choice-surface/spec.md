# fullscreen-default-choice-surface Specification

## Purpose
定义 fullscreen 后端默认 choice 的全宽贴底呈现：字段投影、选项与焦点、正文保底与紧凑布局、高度预算与裁剪，以及 inline 后端的隔离边界。
## Requirements
### Requirement: fullscreen 默认 choice 使用全宽贴底 surface
fullscreen 后端 SHALL 将未声明 `question-surface` 或 `permission-surface` 变体的 choice surface 投影为全宽贴底 footer surface，而不是圆角 choice card。surface SHALL 保留上方 transcript，SHALL NOT 占满整屏，SHALL NOT 渲染 composer、全局 status line 或 footer 首行「回到底部」槽位，SHALL NOT 绘制 choice card 的圆角边框与分区线。surface SHALL 使用安全渲染宽度，高度 SHALL 不超过当前 footer 预算，且 surface 活跃期间 transcript 可见行数 SHALL 至少保留 `MIN_TRANSCRIPT_ROWS`。终端宽度小于 28 列或 footer 预算不足以容纳最小面板时，surface SHALL 退化为单行尺寸提示并保持 Esc 可用。inline 后端渲染同一份 surface 时 SHALL 继续使用既有 choice card。

#### Scenario: fullscreen 显示启动更新提示
- **WHEN** fullscreen 后端渲染不带变体的启动更新提示 surface
- **THEN** TUI SHALL 渲染全宽贴底 surface
- **THEN** surface SHALL NOT 出现 choice card 的圆角边框和分区标题
- **THEN** surface SHALL NOT 占用 footer 首行「回到底部」槽位
- **THEN** surface 上方 SHALL 继续显示会话窗口

#### Scenario: fullscreen 显示 MCP 参数收集
- **WHEN** fullscreen 后端的 MCP prompt 命令打开参数收集 choice surface
- **THEN** TUI SHALL 使用同一套全宽贴底 surface 呈现参数名、说明、行内输入与键位提示
- **THEN** 选项顺序与默认焦点 SHALL 与调用方提供的 surface 一致

#### Scenario: inline 保持既有 choice card
- **WHEN** inline 后端渲染同一份不带变体的 choice surface
- **THEN** TUI SHALL 继续使用既有圆角 choice card
- **THEN** 可见输出与键盘语义 SHALL NOT 因 fullscreen 新增默认 surface 而改变

#### Scenario: 决策关闭后恢复普通 footer
- **WHEN** 用户确认、稍后提醒或忽略当前 choice surface
- **THEN** 系统 SHALL 关闭 surface
- **THEN** 下一次绘制 SHALL 恢复普通 composer 与 status line

#### Scenario: 极小终端
- **WHEN** 终端宽度小于 28 列或 footer 预算小于最小面板高度
- **THEN** surface SHALL 只显示一行尺寸提示与 Esc 说明
- **THEN** 整帧行数 SHALL 仍恰好等于终端行数

### Requirement: 默认 surface 的字段投影
默认 surface SHALL 呈现 choice surface 的可见字段：标题（MAY 由调用方提供来源标签）、可选 tab 条、可选正文分区（分区标签、正文文本、普通文本或 shell 语法排版、右对齐的次要信息）、可选选项分区标题、选项列表与底部键位提示。标题 SHALL 以加粗主标题呈现，来源标签 SHALL 以弱化样式紧随标题；正文 SHALL 按内区宽度折行，`messageSyntax` 为 `shell` 时首行 SHALL 以 `$ ` 开头且续行 SHALL 使用等宽悬挂缩进；`messageMeta` SHALL 在宽度允许时右对齐呈现。选项分区标题 SHALL 在完整布局中以弱化文本、无分隔线的形式呈现，紧凑布局 MAY 省略。选项 SHALL 以 label 一行、description 下一行弱化样式呈现，SHALL NOT 把 description 与 label 拼在同一行；description 的行数 SHALL 由实际预算决定，SHALL NOT 使用与预算无关的固定行数上限。任一渲染行 SHALL NOT 超出安全渲染宽度。

#### Scenario: 带正文与分区标签
- **WHEN** choice surface 同时提供 `message` 与 `messageTitle`
- **THEN** surface SHALL 显示弱化分区标签与折行后的正文
- **THEN** 正文 SHALL 使用安全宽度并保留调用方换行

#### Scenario: 带来源标签
- **WHEN** 调用方显式提供 `source`
- **THEN** 标题行 SHALL 显示主标题与弱化来源标签
- **THEN** 渲染层 SHALL NOT 解析标题字符串推导来源

#### Scenario: 选项带描述
- **WHEN** 某个 option 同时包含 label 与 description
- **THEN** surface SHALL 在 label 的下一行显示该 description
- **THEN** description SHALL 使用弱化样式并受内区宽度约束

#### Scenario: 选项不带描述
- **WHEN** 某个 option 没有 description
- **THEN** surface SHALL 只显示该 option 的 label
- **THEN** surface SHALL NOT 生成空的 description 行

#### Scenario: 带 tab 条
- **WHEN** choice surface 提供两个或以上 tab
- **THEN** surface SHALL 显示 tab 条并强调当前激活 tab
- **THEN** 宽度允许时每个 tab SHALL 发布独立的点击区域；tab 条溢出时 MAY 退化为不发布点击区域的纯文本行

#### Scenario: 带选项分区标题
- **WHEN** 调用方提供 `optionsTitle`
- **THEN** 完整布局 SHALL 在选项前显示弱化的分区标题
- **THEN** surface SHALL NOT 为分区标题绘制分隔线

#### Scenario: 紧凑布局省略分区标题
- **WHEN** 预算不足以同时容纳正文分区标签、选项分区标题、正文与全部选项
- **THEN** surface SHALL 省略选项分区标题与正文分区标签
- **THEN** surface SHALL 把正文标题并入正文首行，优先保留正文与选项

### Requirement: 默认 surface 的选项与焦点
默认 surface SHALL 使用 `▌` 焦点条与 selectionBackground 表达当前键盘焦点，SHALL 使用 `●/○` 表达单选选中状态、使用 `[x]/[ ]` 或等价 marker 表达多选 checked 状态。调用方提供显式 `selected` 时，单选 marker SHALL 表达 selected 状态并独立于键盘焦点；未提供时 SHALL 保持焦点项为当前答案。选项顺序 SHALL 与调用方提供的一致，渲染层 SHALL NOT 依据 label、description 或输入类型重排。带行内输入的选项 SHALL 在宽度允许时与 label 同行，宽度不足时 SHALL 换到下一行并显示 `› ` 前缀；该选项获得焦点时 footer 光标 SHALL 指向输入文本当前位置。

#### Scenario: 更新提示默认焦点
- **WHEN** 启动更新提示在 fullscreen 下呈现
- **THEN** 默认焦点 SHALL 位于第二个选项「稍后提醒」
- **THEN** ↑/↓ SHALL 在三个选项间移动焦点，Enter SHALL 确认，Esc SHALL 等同「稍后提醒」

#### Scenario: 行内输入光标可见
- **WHEN** MCP 参数收集的选项带行内输入且获得焦点
- **THEN** surface SHALL 显示输入文本与占位提示
- **THEN** footer layout SHALL 将 showCursor 设为 true，光标行列 SHALL 落在可见输入位置

#### Scenario: 窄屏把行内输入换到下一行
- **WHEN** 内区宽度不足以在选项同行展示输入区域
- **THEN** surface SHALL 在下一行以 `› ` 前缀显示输入区域
- **THEN** 光标列 SHALL 仍指向可见输入位置

#### Scenario: 选项顺序保持调用方语义
- **WHEN** 调用方按安全或流程语义排列选项
- **THEN** surface SHALL 按原顺序渲染
- **THEN** SHALL NOT 因窗口化改变可见选项的相对顺序

### Requirement: 默认 surface 的高度预算与裁剪
默认 surface 的行数 SHALL 不超过 footer 预算。存在正文时，surface SHALL 至少保留一行正文，SHALL NOT 因选项刚好占满预算而整段丢失正文。预算足以同时容纳分区标签、正文与全部选项时，surface SHALL 使用完整布局；预算不足时 SHALL 使用紧凑布局：省略正文分区标签与选项分区标题，并把正文标题并入正文首行。正文被裁剪时 SHALL 在末行标注剩余未显示的行数，且标注 SHALL 保留在安全渲染宽度内；标注宽度 SHALL 在裁剪正文末行之前结清。选项被裁剪时 SHALL 围绕焦点窗口化并保持原始顺序，SHALL NOT 使用与预算无关的描述行数上限。surface SHALL NOT 渲染滚动条，SHALL NOT 因裁剪产生写满终端最后一列的额外物理行。

#### Scenario: 长正文被裁剪
- **WHEN** 正文折行后超过当前预算可容纳的行数
- **THEN** surface SHALL 显示预算内的正文行并在末行标注剩余未显示行数
- **THEN** 标注 SHALL 完整落在安全渲染宽度内，SHALL NOT 被正文末行挤出可见区域
- **THEN** surface SHALL 继续显示选项与键位提示

#### Scenario: 终端增高不丢失正文
- **WHEN** 终端行数增加一行、footer 预算随之增加一行
- **THEN** 存在正文的 surface SHALL 继续显示至少一行正文
- **THEN** 选项 MAY 因紧凑布局省略分区标题而全部可见

#### Scenario: 紧凑布局合并正文标题
- **WHEN** 完整布局放不下分区标签、正文与全部选项
- **THEN** surface SHALL 把正文标题并入正文首行
- **THEN** surface SHALL 继续显示全部选项及其 label

#### Scenario: 选项过多时窗口化
- **WHEN** 选项单元总行数超过可用预算且焦点位于中间或末尾
- **THEN** surface SHALL 显示包含焦点项的选项窗口
- **THEN** 焦点项 label SHALL 可见；预算允许时其 description SHALL 完整可见
- **THEN** 可见选项 SHALL 保持原始相对顺序

#### Scenario: 矮终端保留焦点与提示
- **WHEN** 终端高度只比最小面板略高
- **THEN** surface SHALL 优先保留焦点项与键位提示
- **THEN** 正文 MAY 被裁剪，但存在正文时 SHALL 至少保留一行
- **THEN** 非焦点项 MAY 被裁剪
- **THEN** footer 光标 SHALL 位于可见行范围内

