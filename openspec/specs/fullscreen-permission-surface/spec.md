# fullscreen-permission-surface Specification

## Purpose
TBD - created by archiving change add-fullscreen-permission-surface. Update Purpose after archive.
## Requirements
### Requirement: fullscreen 工具审批使用全宽贴底 permission surface
fullscreen 后端 SHALL 将声明 `permission-surface` 变体的工具审批 choice surface 投影为全宽贴底 footer surface，而不是圆角 choice card。surface SHALL 保留上方 transcript，SHALL NOT 占满整屏，SHALL NOT 渲染 composer、全局 status line 或 footer 首行「回到底部」槽位，SHALL NOT 绘制 choice card 的圆角边框与分区线。surface SHALL 使用安全渲染宽度，高度 SHALL 不超过当前 footer 预算，且 surface 活跃期间 transcript 可见行数 SHALL 至少保留 `MIN_TRANSCRIPT_ROWS`。终端宽度小于 28 列或 footer 预算不足以容纳最小面板时，surface SHALL 退化为单行尺寸提示，并保持 Esc 拒绝可用。

#### Scenario: fullscreen 打开工具审批
- **WHEN** fullscreen 后端渲染带 `permission-surface` 变体的工具审批 surface
- **THEN** TUI SHALL 渲染全宽贴底 permission surface
- **THEN** surface SHALL NOT 出现 choice card 的圆角边框和 `── command` / `── action` 分区标题
- **THEN** surface 上方 SHALL 继续显示会话窗口

#### Scenario: 关闭后恢复普通 footer
- **WHEN** 用户确认或拒绝当前审批请求
- **THEN** 系统 SHALL 关闭 permission surface
- **THEN** 下一次绘制 SHALL 恢复普通 composer 与 status line

#### Scenario: 极小终端
- **WHEN** 终端宽度小于 28 列或 footer 预算小于最小面板高度
- **THEN** surface SHALL 只显示一行尺寸提示与 Esc 说明
- **THEN** 整帧行数 SHALL 仍恰好等于终端行数

### Requirement: permission 面板的视觉投影
permission surface SHALL 使用主题 `codeBackground` 铺满整行并保留左右 gutter，焦点选项行 SHALL 使用 `selectionBackground` 铺满整行。标题行 SHALL 以加粗主标题与弱化来源呈现 `PERMISSION · <来源>`。存在正文时，分区头 SHALL 左侧显示 `命令`，宽度允许时右侧右对齐显示当前工作目录。正文 SHALL 按内区宽度折行；`messageSyntax` 为 `shell` 时首行 SHALL 以 `$ ` 开头、续行 SHALL 使用与提示符等宽的悬挂缩进，其他语法 SHALL 按普通文本折行。正文可见行数 SHALL 由「预算减去标题、命令分区头、选项窗口、间距与提示行后的剩余行数」决定，SHALL NOT 使用固定行数上限；只有剩余预算不足以容纳全部正文时，末行 SHALL 标注剩余未显示的行数。面板本身 SHALL NOT 渲染滚动条或滚动区间指示。选项行 SHALL 使用 `▌` 焦点条与 `●/○` marker；选项窗口化时焦点行右侧 SHALL 显示 `焦点序号/总数`。带内联输入的选项在内区足够宽时 SHALL 把输入区域排在 label 同一行，宽度不足时 SHALL 换到下一行并显示 `› ` 前缀；焦点位于该选项时 footer 光标 SHALL 指向输入文本当前位置。末行 SHALL 显示由 render 层生成的共享键位提示，并在正文可能超出预算时包含打开全文阅读模式的按键说明。任一渲染行 SHALL NOT 超出安全渲染宽度。

#### Scenario: 宽屏显示命令分区与同行反馈输入
- **WHEN** permission surface 在足够宽的终端中渲染带 shell 命令与反馈输入的审批
- **THEN** 标题行 SHALL 显示 `PERMISSION` 与来源
- **THEN** 分区头 SHALL 显示 `命令` 与右对齐的工作目录
- **THEN** 正文首行 SHALL 以 `$ ` 开头，续行 SHALL 保持悬挂缩进
- **THEN** 反馈输入 SHALL 与该选项 label 同行显示，并显示中文占位提示

#### Scenario: 窄屏把反馈输入换到下一行
- **WHEN** 内区宽度不足以在反馈选项同行展示输入区域
- **THEN** 该选项 SHALL 在下一行以 `› ` 前缀显示输入区域
- **THEN** 焦点行剩余宽度 SHALL 仍显示 `n/total` 计数

#### Scenario: 长命令按预算截断
- **WHEN** 命令换行后超过当前尺寸下的正文剩余预算
- **THEN** surface SHALL 显示预算内的完整行，并在末行标注剩余未显示行数
- **THEN** surface SHALL NOT 在面板内显示滚动条或滚动区间
- **THEN** 提示行 SHALL 给出进入全文阅读模式的按键说明

#### Scenario: 预算充足时显示完整命令
- **WHEN** 终端尺寸足以容纳标题、命令分区头、全部选项与提示行，且剩余行数不少于命令折行后的行数
- **THEN** surface SHALL 完整显示命令正文
- **THEN** surface SHALL NOT 出现截断标记

#### Scenario: 非 shell 预览按普通文本折行
- **WHEN** 审批正文来自 apply_patch 或 MCP 工具且未声明 shell 语法
- **THEN** 正文 SHALL 按普通文本折行
- **THEN** surface SHALL NOT 为该正文渲染 `$ ` 提示符

#### Scenario: 无正文的审批
- **WHEN** 审批请求没有受信任的动作预览
- **THEN** surface SHALL 跳过正文分区头与正文行
- **THEN** 标题、选项与提示行 SHALL 继续渲染

### Requirement: permission 面板不改变审批交互语义
permission surface SHALL 只改变呈现，SHALL NOT 改变工具审批的选项集合、选项顺序、默认焦点、键位语义、鼠标单击语义、反馈输入语义、会话授权缓存或 tool result 生成。surface SHALL 继续显示 Allow once、会话级 allow、Allow all for this session、Deny 与 Tell model what to do 五项（按 `ToolApprovalPrompt` 的现有规则生成），默认焦点 SHALL 继续为 Allow once。↑/↓ SHALL 移动焦点，Enter SHALL 确认当前焦点项，Esc SHALL 拒绝当前请求，鼠标单击非内联输入选项 SHALL 继续直接执行与 Enter 相同的决议。surface SHALL NOT 提供 demo 的「已决议回执」态、Tab 重开审批、默认拒绝焦点、命令滚动或独立的二次确认步骤。

#### Scenario: 选项集合与默认焦点不变
- **WHEN** fullscreen 打开一个仍需人工审批的高风险 bash 调用
- **THEN** surface SHALL 显示与 inline 相同顺序的五个选项
- **THEN** 默认焦点 SHALL 位于 Allow once

#### Scenario: 键位与单击语义不变
- **WHEN** permission surface 活跃且用户按 ↑/↓、Enter 或 Esc，或单击某个非内联输入选项
- **THEN** 系统 SHALL 执行与改动前完全相同的审批决议
- **THEN** 系统 SHALL NOT 因变体而新增确认步骤或重开路径

#### Scenario: 反馈输入仍只聚焦不决议
- **WHEN** 用户单击或选中 Tell model what to do 选项
- **THEN** 系统 SHALL 只把焦点移到该选项并保留 surface
- **THEN** 只有 Enter 且反馈文本非空时才 SHALL 提交拒绝并携带反馈

#### Scenario: inline 与其他 choice 调用方不受影响
- **WHEN** inline 后端渲染同一份审批 surface，或任一后端渲染 `question-surface`、auto update、MCP prompt-input
- **THEN** TUI SHALL 保持原有 choice card 或既有专属 surface 的可见输出
- **THEN** permission 变体的新增展示字段 SHALL 被忽略

### Requirement: 审批全文阅读模式
permission surface SHALL 提供只读的全文阅读模式。审批面板活跃且焦点不位于带内联输入的选项时，`i` SHALL 打开阅读模式；阅读模式中 `i` 或 Esc SHALL 返回审批面板且 SHALL NOT 决议，↑/↓ 与 PgUp/PgDn SHALL 滚动正文，滚轮 SHALL 滚动正文，滚动偏移 SHALL 在首行与末行停住，Enter 与其他决议键 SHALL 被消费但不产生任何审批决议。打开阅读模式 SHALL 从正文首行开始；请求被决议、取消或中断时 SHALL 丢弃阅读状态。fullscreen 后端 SHALL 以整屏阅读页呈现：标题行、上分隔线、正文窗口、下分隔线与键位/位置行，正文窗口行数 SHALL 等于终端行数减固定外壳行数，位置指示 SHALL 显示当前可见区间与正文总行数，且 SHALL NOT 发布审批选项的点击区域。inline 后端 SHALL 以受 footer 预算约束的卡片呈现同一份正文（内容不足时按内容高度），保留圆角边框与 `── command` 分区语言，正文窗口容量 SHALL 为 footer surface 预算减同一固定外壳行数。两种呈现的折行投影与滚动上界 SHALL 同源，SHALL NOT 出现末行滚不到或越界。

#### Scenario: 打开与返回阅读模式
- **WHEN** 审批面板活跃、焦点位于普通选项，用户按 `i`
- **THEN** 系统 SHALL 显示全文阅读模式并从正文首行开始
- **WHEN** 用户在阅读模式按 `i` 或 Esc
- **THEN** 系统 SHALL 返回审批面板
- **THEN** 审批请求 SHALL 保持未决，SHALL NOT 因返回而产生允许或拒绝

#### Scenario: 阅读模式只读
- **WHEN** 阅读模式活跃且用户按 Enter
- **THEN** 系统 SHALL NOT 产生审批决议
- **THEN** 只有返回审批面板后按 Enter 或点击选项才 SHALL 决议

#### Scenario: 滚动范围与位置指示
- **WHEN** 阅读模式中用户连续按 PgDn 直到正文末行
- **THEN** 可视窗口首行 SHALL 停在「正文总行数 - 正文窗口行数」
- **THEN** 位置指示 SHALL 与可见区间一致
- **WHEN** 用户按 PgUp 或 ↑
- **THEN** 系统 SHALL 反向滚动且 SHALL NOT 越过首行

#### Scenario: 反馈输入焦点下不触发
- **WHEN** 审批面板焦点位于带内联输入的选项且用户输入字符 `i`
- **THEN** 系统 SHALL 把 `i` 作为反馈文本插入
- **THEN** 系统 SHALL NOT 打开阅读模式

#### Scenario: inline 阅读卡片
- **WHEN** inline 后端打开同一份审批的阅读模式
- **THEN** 系统 SHALL 渲染受 footer 预算约束的圆角卡片，并保留 `── command` 分区
- **THEN** 卡片正文窗口容量 SHALL 为 footer surface 预算减固定外壳行数

#### Scenario: 极小终端的阅读模式
- **WHEN** 终端尺寸不足以容纳阅读页外壳与一行正文
- **THEN** 系统 SHALL 退化为单行尺寸提示并保持返回面板的按键可用

### Requirement: 审批展示实际执行目录
审批 surface 展示的工作目录 SHALL 反映该工具调用实际执行目录。主 Agent 调用 SHALL 使用当前会话工作目录；受管子 Agent 调用 SHALL 使用该运行的执行目录，并由审批请求携带。审批请求未携带执行目录的受管子运行 SHALL 省略工作目录展示，SHALL NOT 回退显示父会话目录。工作目录的缺失或不同 SHALL NOT 影响选项集合、默认焦点、键位或决议结果。

#### Scenario: worktree Worker 的执行目录
- **WHEN** 受管 worktree Worker 在 worktree 内的执行子目录发起需要审批的 bash 调用
- **THEN** 审批 surface 展示的工作目录 SHALL 是该 Worker 的实际执行目录
- **THEN** surface SHALL NOT 展示父会话目录

#### Scenario: 共享目录 Worker
- **WHEN** 未使用受管 worktree 的子运行在父项目目录中发起审批
- **THEN** 审批 surface 展示的工作目录 SHALL 与父会话目录一致

#### Scenario: 主 Agent 审批
- **WHEN** 主 Agent 发起需要审批的调用
- **THEN** 审批 surface 展示的工作目录 SHALL 是当前会话工作目录

#### Scenario: 请求未携带执行目录
- **WHEN** 审批请求包含子运行来源但没有执行目录
- **THEN** surface SHALL 省略工作目录分区信息
- **THEN** 标题、正文、选项与提示行 SHALL 继续正常渲染

