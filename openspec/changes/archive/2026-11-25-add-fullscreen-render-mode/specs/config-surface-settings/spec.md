## ADDED Requirements

### Requirement: 渲染模式设置
“常规”Tab SHALL 提供可见、可编辑和可持久化的“渲染模式”设置行，持久化字段 SHALL 为 `ui.renderMode`，可选值 SHALL 为 `inline` 与 `fullscreen`，默认值 SHALL 为 `inline`。界面 SHALL 以中文展示两种模式（就地渲染 / 全屏渲染）并说明全屏模式使用 alternate screen、需要重启后生效。该设置 SHALL NOT 在保存时切换当前进程的后端，也 SHALL NOT 追加 transcript record、触发 agent run 或改动会话状态。

#### Scenario: 常规页面展示渲染模式
- **WHEN** 用户打开 `/config` 的“常规”Tab
- **THEN** 页面 SHALL 显示“渲染模式”行
- **THEN** 该行 SHALL 展示当前归一化值对应的中文标签
- **THEN** 该行处于焦点时 SHALL 显示说明：全屏模式使用 alternate screen，切换后需要重启生效

#### Scenario: 调节渲染模式只修改草稿
- **WHEN** 用户选中“渲染模式”并按 Enter、Left 或 Right
- **THEN** 常规设置草稿 SHALL 在 `inline` 与 `fullscreen` 之间切换，三个键均为双向切换且不受方向限制
- **THEN** 系统 SHALL NOT 在显式保存前修改配置文件、切换后端或进入 alternate screen

#### Scenario: 保存渲染模式
- **WHEN** 用户调整渲染模式并激活“保存常规设置”
- **THEN** 系统 SHALL 把值写入 `ui.renderMode`
- **THEN** 系统 SHALL 保留 `ui` 节点的其他字段、其他已知配置节点和未知根节点
- **THEN** 系统 SHALL 提示该设置需要重启后生效

#### Scenario: 从状态栏显示项子面板保存
- **WHEN** 用户在常规页修改渲染模式但未保存，随后进入“状态栏显示项”子面板并保存
- **THEN** 系统 SHALL 写入整份常规草稿（含渲染模式）
- **THEN** 保存反馈 SHALL 与常规页保存一致，包含“渲染模式需重启生效”的提示

#### Scenario: 非法配置回退默认
- **WHEN** `ui.renderMode` 缺失、不是字符串或不属于枚举
- **THEN** 系统 SHALL 只把该字段归一化为 `inline`
- **THEN** 其他有效常规设置与 TUI 启动 SHALL 不受影响

## MODIFIED Requirements

### Requirement: 常规设置草稿与持久化
“常规”Tab SHALL 管理自动压缩阈值、技能列表上下文占比上限、slash suggestion 最大同时可见条目数、reasoning summary 显示开关、状态栏显示项（6 个 status line segment 开关）、渲染模式和启动更新检查开关。系统 SHALL 使用默认值 0.8、0.02、8、true（reasoning summary）、6 项全部显示（状态栏显示项）、`inline`（渲染模式）和 true（启动更新检查）；压缩阈值有效范围 SHALL 为 0.5 至 0.95，技能列表上下文占比上限有效范围 SHALL 为 0.01 至 0.10，slash suggestion 上限有效范围 SHALL 为 1 至 20。运行时读取缺失、类型错误、非有限或越界字段时 SHALL 回退对应默认值；状态栏显示项的每个 segment 字段 SHALL 独立回退为 `true`。

#### Scenario: 读取有效常规设置
- **WHEN** `~/.echo/config.json` 包含有效的 `compaction.thresholdRatio`、`skills.catalogContextRatio`、`ui.slashSuggestionMaxVisible`、`ui.showReasoningSummary`、`ui.statusLine`、`ui.renderMode` 和 `updates.checkOnStartup`
- **THEN** “常规”Tab SHALL 以百分比、百分比、条目数、开关状态、状态栏显示项摘要、渲染模式标签和开关状态展示这些值
- **THEN** TUI 与 headless runtime SHALL 使用相同的归一化设置

#### Scenario: 缺失常规设置使用默认值
- **WHEN** `compaction`、`skills`、`ui` 或 `updates` 节点或其字段缺失
- **THEN** 系统 SHALL 使用 0.8 的自动压缩阈值、0.02 的技能列表上下文占比上限、8 条 slash suggestion 上限、开启的 reasoning summary 显示、6 项全部显示的状态栏显示项、`inline` 渲染模式和开启的启动更新检查
- **THEN** 系统 SHALL NOT 因可选设置缺失阻断 TUI 或 headless assistant run

#### Scenario: 无效运行时设置回退默认值
- **WHEN** 任一常规设置字段类型错误、不是有限数值或超出有效范围
- **THEN** 系统 SHALL 对该字段单独使用默认值
- **THEN** 其他有效常规设置 SHALL 继续生效

#### Scenario: 调节技能列表上下文占比上限
- **WHEN** 用户在“常规”Tab 选中技能列表上下文占比上限并按 Left 或 Right
- **THEN** 草稿 SHALL 在 1% 至 10% 范围内按 1% 调整
- **THEN** 配置中心 SHALL 以百分比显示调整后的值
- **THEN** 系统 SHALL NOT 在显式保存前修改运行时设置或配置文件

#### Scenario: 切换启动更新检查开关
- **WHEN** 用户在“常规”Tab 选中启动更新检查行并按 Enter 或 Left/Right
- **THEN** 草稿 SHALL 在“开”与“关”之间切换
- **THEN** 系统 SHALL NOT 在显式保存前修改运行时设置或配置文件

#### Scenario: 保存常规设置
- **WHEN** 用户在“常规”Tab 调整设置并激活显式保存动作
- **THEN** 系统 SHALL 校验草稿并原子更新 `~/.echo/config.json`
- **THEN** 系统 SHALL 将压缩阈值写入 `compaction.thresholdRatio`
- **THEN** 系统 SHALL 将技能列表上下文占比上限写入 `skills.catalogContextRatio`
- **THEN** 系统 SHALL 将 slash suggestion 上限和 reasoning summary 开关写入 `ui` 节点
- **THEN** 系统 SHALL 将 6 个状态栏 segment 开关写入 `ui.statusLine` 节点
- **THEN** 系统 SHALL 将渲染模式写入 `ui.renderMode`
- **THEN** 系统 SHALL 将启动更新检查开关写入 `updates.checkOnStartup`

#### Scenario: 保存保留其他配置节点
- **WHEN** `~/.echo/config.json` 已包含 `llm`、`tools`、`mcp`、`hooks` 或未知根节点
- **AND** 用户保存常规设置
- **THEN** 系统 SHALL 保留所有非本 Tab 所有的配置节点和值
- **THEN** 系统 SHALL 使用同目录临时文件加 rename 替换目标文件

#### Scenario: 保存无效草稿
- **WHEN** 常规设置草稿包含越界压缩阈值、越界技能列表上下文占比上限、越界 slash suggestion 上限、非法渲染模式或非布尔的状态栏 segment 开关
- **THEN** 配置中心 SHALL 显示可理解错误
- **THEN** 系统 SHALL NOT 写入 `~/.echo/config.json`

### Requirement: 历史重绘预算配置
系统 SHALL 在 `/config` 的“常规”Tab 提供“历史重绘预算”设置，持久化字段 SHALL 为 `ui.historyRenderLineLimit`，默认值 SHALL 为 `1000`。有效值 SHALL 仅为 `500`、`1000`、`2000`、`5000`、`10000` 和 `0`，其中 `0` SHALL 显示为“不限”；缺失、非数值、非整数或不在档位集合内的值 SHALL 独立回退默认值。该设置 SHALL 只影响主会话历史重绘，不影响模型上下文。inline 模式下实际可回看范围 SHALL 由宿主终端 scrollback 上限决定；fullscreen 模式下 SHALL 由行缓冲上限决定。

#### Scenario: 显示与调节预算档位
- **WHEN** 用户在常规页选中历史重绘预算并按 Left 或 Right
- **THEN** 草稿 SHALL 在 500、1,000、2,000、5,000、10,000 行和不限的有序档位间移动，到两端时保持当前值
- **THEN** 页面 SHALL 展示当前行数或“不限”，并用单行 hint 说明控制恢复会话时渲染的消息行数、不影响模型上下文，实际回看范围仍受当前渲染模式的上限限制
- **THEN** hint SHALL NOT 展开软预算、完整块或超限等实现细节

#### Scenario: 可回看上限与渲染预算独立
- **WHEN** 应用输出的历史超过当前渲染模式的可回看上限，包括用户选择不限预算的情况
- **THEN** inline 模式下实际可回看的范围 SHALL 仍受终端滚动历史配置限制，应用 SHALL NOT 因预算设置而修改该配置
- **THEN** fullscreen 模式下实际可回看的范围 SHALL 受行缓冲上限限制
- **THEN** 该上限 SHALL NOT 与窗口高度混淆，窗口高度只决定一屏可见行数

#### Scenario: 草稿与运行时隔离
- **WHEN** 用户修改历史重绘预算但尚未保存，或确认放弃草稿
- **THEN** 系统 SHALL NOT 修改配置文件或已生效的预算
- **THEN** 切换 Tab SHALL 保留未保存草稿，关闭时 SHALL 沿用统一 dirty 保护

#### Scenario: 保存预算保留其他配置
- **WHEN** 用户激活“保存常规设置”且草稿有效
- **THEN** 系统 SHALL 原子写入 `ui.historyRenderLineLimit`，保留其他 UI 字段和未知配置
- **THEN** 常规页 SHALL 更新 dirty 基线、显示保存反馈并保持打开

#### Scenario: 无效配置独立回退
- **WHEN** 配置字段缺失或为 `"1000"`、`750`、负数、小数、null 等非法值
- **THEN** 系统 SHALL 只将该字段回退为 1,000 行，不影响其他有效设置

#### Scenario: 零值明确表示不限
- **WHEN** 配置字段为数值 `0`
- **THEN** 系统 SHALL 使用不限，SHALL NOT 因 falsy 判断回退默认值

#### Scenario: 无效草稿不得写入
- **WHEN** 保存时历史预算草稿不属于有效档位集合
- **THEN** 配置中心 SHALL 显示可理解的校验错误且 SHALL NOT 写入配置文件
