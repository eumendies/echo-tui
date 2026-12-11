# fullscreen-status-surface Specification

## Purpose
定义 fullscreen 后端 `/status` 的全宽贴底 footer surface：概览宽窄布局、三页正文与独立滚动、Tab/指针/滚轮交互、滚动 metrics 同源和极小终端降级。

## Requirements
### Requirement: Fullscreen status 全宽贴底 surface
fullscreen 后端 SHALL 将 `status` surface 投影为全宽贴底 footer surface，而不是默认 choice card。surface SHALL 保留上方 transcript，SHALL NOT 占满整屏，SHALL NOT 渲染 composer、status line 或 footer 首行槽位。surface SHALL 使用安全渲染宽度；顶部 MAY 保留一行空白 padding，随后 SHALL 显示 `/status` 标题与无方括号页签；surface SHALL NOT 绘制 choice card 的圆角边框。surface 活跃时 transcript 可见行数 SHALL 至少保留 `MIN_TRANSCRIPT_ROWS`。

#### Scenario: status 使用 surface 而不是卡片
- **WHEN** fullscreen 后端显示 `status` surface
- **THEN** TUI SHALL 渲染全宽贴底 status surface
- **THEN** surface SHALL NOT 出现 choice card 的圆角边框和分区标题
- **THEN** transcript SHALL 继续显示在 surface 上方

#### Scenario: surface 不接管普通输入区
- **WHEN** fullscreen status surface 活跃
- **THEN** surface SHALL 替换普通 composer 与 status line 区域
- **THEN** surface SHALL NOT 成为遮挡 transcript 的 overlay
- **THEN** 任一渲染行 SHALL NOT 超出安全渲染宽度

#### Scenario: 极小终端
- **WHEN** 终端宽度或高度不足以容纳 surface 外壳与至少一行 transcript
- **THEN** TUI SHALL 退化为包含尺寸提示和 Esc 退出的单行提示
- **THEN** 系统 SHALL NOT 输出越界 surface 或使光标落到屏幕外

### Requirement: 概览页宽窄布局与账户状态
概览页 SHALL 从现有 `StatusCommandSurface.snapshot`、`usage`、`deepseekBalance` 和 `opencodeUsage` 派生内容，SHALL NOT 发起新的账户查询或改变既有异步结果隔离。安全宽度足够时，概览 SHALL 将运行信息与适用账户用量并排；宽度不足时 SHALL 按运行信息、账户用量的顺序上下堆叠。运行信息 SHALL 保持目录、模型、Provider、Session、Instructions、Memory、沙箱、压缩摘要、Todo 的顺序。账户区块 SHALL 只展示 `not_applicable` 以外的状态，并 SHALL 为查询中、不可用和空数据提供稳定文案。

#### Scenario: 宽终端并排展示
- **WHEN** 概览页在安全宽度达到 surface 设定的双列阈值
- **THEN** 运行信息与账户用量 SHALL 分左右两栏展示
- **THEN** 两栏内容 SHALL 使用同一份安全宽度约束

#### Scenario: 窄终端堆叠展示
- **WHEN** 概览页在安全宽度不足双列阈值
- **THEN** 账户用量 SHALL 显示在运行信息之后
- **THEN** 页面 SHALL NOT 因横向挤压隐藏字段或写满终端末列

#### Scenario: 账户状态降级
- **WHEN** Codex、DeepSeek 或 OpenCode Go 用量处于查询中、不可用或空数据状态
- **THEN** 对应账户区块 SHALL 显示既有状态文案
- **THEN** 系统 SHALL NOT 因单个账户状态丢弃其他运行信息或账户区块

### Requirement: 三页正文与滚动同源
status surface SHALL 支持概览、压缩摘要和 Todo 三个页面。压缩摘要页 SHALL 保留 Markdown 结构展示 `snapshot.compaction.summaryText`；Todo 页 SHALL 按原有顺序展示 `snapshot.todoState.items` 的文本与状态；概览页 SHALL 展示运行信息和账户用量摘要。surface 正文 SHALL 支持 `↑`、`↓`、`Page Up`、`Page Down`、`Home` 和 `End` 滚动；每个页面的阅读位置 SHALL 独立保存。正文可见高度和滚动上界 SHALL 与实际 surface 投影使用同一份推导，command handler SHALL NOT 读取终端行列数或自行计算上界。

#### Scenario: 概览页可滚动
- **WHEN** 概览页内容超过 surface 正文可用行数
- **THEN** 用户 SHALL 能滚动阅读被折叠的运行信息和账户区块
- **THEN** 页签与页签上方的 transcript SHALL 保持可见

#### Scenario: 长摘要和长 Todo
- **WHEN** 压缩摘要或 Todo 正文超过正文窗口
- **THEN** surface SHALL 在固定页签和提示之间显示可见正文窗口
- **THEN** 所有正文视觉行 SHALL 可通过滚动到达
- **THEN** surface SHALL 显示当前可见范围的位置提示

#### Scenario: 切页保留阅读位置
- **WHEN** 用户在一个页面滚动后切换到另一页
- **THEN** 系统 SHALL 保留原页面的滚动位置
- **THEN** 返回原页面时 SHALL 恢复该位置

#### Scenario: 终端缩高后钳制
- **WHEN** 终端行数变化导致 status surface 正文可用高度改变
- **THEN** 各页面滚动位置 SHALL 被钳制到新的有效范围
- **THEN** 系统 SHALL NOT 出现越界偏移或空白正文

### Requirement: Status surface 键盘与键位提示
status surface SHALL 只使用 `Tab` 与 `Shift+Tab` 循环切换概览、压缩摘要和 Todo 页面；`←` 与 `→` SHALL NOT 切换页面。`↑`、`↓`、`Page Up`、`Page Down`、`Home` 和 `End` SHALL 只滚动当前页面正文；`r` SHALL 刷新本地 snapshot；`Esc`、`Enter` 和 `q` SHALL 关闭 surface 并返回普通 composer。surface 键位提示 SHALL 只列出当前状态实际可用的动作，并按宽度降级。

#### Scenario: Tab 切页
- **WHEN** status surface 活跃且用户按下 `Tab` 或 `Shift+Tab`
- **THEN** surface SHALL 在三个页面间循环切换
- **THEN** 系统 SHALL NOT 提交 user message、调用 agent 或追加 transcript record

#### Scenario: 左右键不切页
- **WHEN** status surface 活跃且用户按下 `←` 或 `→`
- **THEN** 当前 page SHALL 保持不变
- **THEN** 系统 SHALL NOT 修改 transcript records 或会话状态

#### Scenario: 刷新与关闭
- **WHEN** status surface 活跃且用户按下 `r`
- **THEN** 系统 SHALL 重新读取本地 snapshot 并保留当前页面
- **WHEN** 用户按下 `Esc`、`Enter` 或 `q`
- **THEN** 系统 SHALL 关闭 surface 并返回普通 composer

### Requirement: Status surface 指针与滚轮
status surface SHALL 为每个可见页签发布页签点击目标，点击 SHALL 切换到对应页面；页签命中范围 SHALL 只覆盖可见文本。surface 正文 SHALL 发布滚轮区域，滚轮 SHALL 只滚动当前页面并保留当前 page；落在 transcript 的滚轮 SHALL 继续由 fullscreen 视口处理。surface 页签点击和正文滚轮 SHALL 遵守 `ui.mouseInteractionEnabled`，transcript 的视口滚轮 SHALL NOT 因该设置关闭而失效；系统 SHALL NOT 把滚轮解释为关闭、确认或切页。

#### Scenario: 点击页签
- **WHEN** 用户点击 status surface 的可见页签
- **THEN** surface SHALL 切换到该页签对应的页面
- **THEN** 系统 SHALL NOT 命中标题、分隔线、提示行或未显示的页签

#### Scenario: surface 正文滚轮
- **WHEN** 滚轮落在 status surface 正文区域
- **THEN** 系统 SHALL 滚动当前页面正文
- **THEN** 当前 page、页签和 transcript 视口 SHALL 保持不变

#### Scenario: transcript 滚轮
- **WHEN** status surface 活跃且滚轮落在 surface 上方的 transcript 区域
- **THEN** 系统 SHALL 按 fullscreen 视口语义滚动已提交会话
- **THEN** status surface 和当前页 SHALL 保持打开且不变

### Requirement: Inline status 保持卡片
inline 后端的 `/status` SHALL 继续使用现有 status card 呈现，SHALL NOT 使用 full-width status surface。inline 只同步 `Tab` / `Shift+Tab` 换页语义；其余卡片布局、账户区块、详情滚动和关闭行为 SHALL 保持不变。

#### Scenario: inline 不出现全宽 surface
- **WHEN** inline 后端渲染 status surface
- **THEN** TUI SHALL 继续渲染现有带边框的 status card
- **THEN** 系统 SHALL NOT 将 transcript 窗口替换为 fullscreen surface

#### Scenario: inline Tab 换页
- **WHEN** inline status card 活跃且用户按下 `Tab` 或 `Shift+Tab`
- **THEN** 系统 SHALL 切换页面
- **THEN** 卡片视觉布局 SHALL 保持既有样式
