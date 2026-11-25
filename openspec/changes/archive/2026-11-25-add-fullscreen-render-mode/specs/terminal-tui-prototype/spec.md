## MODIFIED Requirements

### Requirement: 当前终端执行
系统 SHALL 在默认 `inline` 模式下就地于当前终端运行，不切换到 alternate screen：应用在启动时追加到已有终端内容之后，只在列宽变化或行数压缩的 destructive recovery 中 MAY 清可见屏幕和 scrollback。当 `ui.renderMode` 为 `fullscreen` 时，系统 SHALL 在启动时进入 alternate screen 并遵守 `fullscreen-render-mode` 定义的整帧绘制、垂直预算与清理约定。两种模式 SHALL 共享同一 transcript 记录、命令语义、输入处理与持久化格式。

#### Scenario: 应用启动在已有输出之后
- **WHEN** inline 模式启动应用
- **THEN** 应用 SHALL 在已有 terminal scrollback 之后追加 banner 和 UI，而不是清空屏幕

#### Scenario: 默认模式不进入 alternate screen
- **WHEN** `ui.renderMode` 缺失、为 `inline` 或为非法值
- **THEN** 应用 SHALL NOT 输出进入或离开 alternate screen 的 ANSI 序列
- **THEN** 既有 inline 渲染行为 SHALL 保持不变

#### Scenario: fullscreen 模式进入 alternate screen
- **WHEN** `ui.renderMode` 为 `fullscreen` 且终端为 TTY
- **THEN** 应用 SHALL 在首帧绘制前进入 alternate screen
- **THEN** 应用 SHALL 在交还终端前退出 alternate screen 并恢复宿主屏幕

#### Scenario: 列宽变化时允许清 screen 和 scrollback
- **WHEN** inline 模式下 terminal columns 变化触发 destructive recovery
- **THEN** 应用 MAY 清当前 visible screen 和 scrollback，以保证后续完整重绘的布局稳定性

#### Scenario: 行数压缩时允许清 screen 和 scrollback
- **WHEN** inline 模式下 terminal rows 变小触发 destructive recovery
- **THEN** 应用 MAY 清当前 visible screen 和 scrollback，以避免旧 footer 或 pending preview 残留在 scrollback

### Requirement: destructive resize recovery
系统 SHALL 在终端列宽变化或终端行数压缩时允许 destructive recovery，并从当前状态完整重绘 app snapshot。inline 模式的 recovery 清可见屏幕、清 scrollback、回到左上角后重绘；fullscreen 模式 SHALL 按当前宽度与高度重建行缓冲并整帧重绘，且 SHALL NOT 输出清理 scrollback 的序列。主会话 snapshot 的稳定历史部分 SHALL 遵循历史重绘预算；“完整快照”不要求展开全部活跃历史，但 SHALL 包含所选历史、必要的瞬时提示和完整的当前实时/footer 状态。当 streaming 进行中触发 recovery 时，完整快照 SHALL 按当前 width/theme 重投影尚未成为 transcript record 的 选定 replay boundary 之前的 in-flight source 与其后的 pending 尾部，不得复用旧宽度下的 rendered line count。

#### Scenario: 列宽变化时触发 destructive recovery
- **WHEN** 最新 terminal columns 不等于上一次 render 时记录的 columns
- **THEN** 应用 SHALL 进入 destructive recovery，而不是继续依赖旧输出物理行数估算来局部擦除

#### Scenario: 行数压缩时触发 destructive recovery
- **WHEN** 最新 terminal rows 小于上一次 render 时记录的 rows
- **THEN** 应用 SHALL 进入 destructive recovery，而不是继续依赖 footer 局部擦除

#### Scenario: 仅行数增大时不触发 destructive recovery
- **WHEN** terminal columns 未变化
- **AND** 最新 terminal rows 大于上一次 render 时记录的 rows
- **THEN** 应用 SHALL NOT 仅因为 rows 增大而执行 destructive recovery
- **THEN** 应用 SHALL 记录新的 terminal rows 供后续 resize 判断使用

#### Scenario: inline 模式 destructive recovery 清 screen 与 scrollback
- **WHEN** inline 模式下 terminal columns 发生变化或 terminal rows 变小并触发 destructive recovery
- **THEN** 应用 SHALL 重置滚动区域与文本样式，清可见屏幕，清 scrollback，并把光标移动到左上角后再开始重绘

#### Scenario: fullscreen 模式 destructive recovery 重建行缓冲
- **WHEN** fullscreen 模式下 terminal columns 发生变化或 terminal rows 变小并触发 destructive recovery
- **THEN** 应用 SHALL 按新宽度重建行缓冲与帧
- **THEN** 应用 SHALL NOT 输出清理 scrollback 的序列
- **THEN** 会话窗口 SHALL 回到跟随尾部状态

#### Scenario: destructive recovery 重绘完整快照
- **WHEN** terminal columns 发生变化或 terminal rows 变小并触发 destructive recovery
- **THEN** 新的可见屏幕 SHALL 包含 banner、按当前 owner 规则选定的 transcript projection（主会话应用历史预算）、按当前宽度重投影至选定 boundary 的 in-flight source、从该 boundary 开始的 pending preview、transcript/composer spacer、composer 和 status line 的完整当前快照

#### Scenario: destructive recovery 后光标回到 composer 逻辑位置
- **WHEN** 用户在输入、thinking 或 streaming 期间触发 terminal columns 变化
- **THEN** destructive recovery 完成后可见光标 SHALL 回到 composer 当前逻辑光标位置

### Requirement: footer 临时区域高度受限
系统 SHALL 在每次生成 footer layout 时遵守全局高度上限。inline 模式下，当 terminal rows 已知时，footer layout 的总行数 SHALL 不超过 `rows - 2`，为屏幕顶部保留两行安全空间，避免 footer 内容进入 scrollback 后导致局部清理不完整。fullscreen 模式的 footer 高度 SHALL 由全屏垂直预算决定：会话窗口保留最小可见行数后，其余高度归 footer，fullscreen 后端 SHALL NOT 套用 `rows - 2` 规则。

#### Scenario: 长 footer 不超过终端高度预算
- **WHEN** inline 模式下 render state 包含长 pending preview、transcript/composer spacer 和 command surface
- **AND** terminal rows 为 12
- **THEN** footer layout SHALL 最多包含 10 行
- **THEN** footer renderer 后续 SHALL 能通过局部 clear 清理上一帧 footer 可见内容

#### Scenario: fullscreen 模式 footer 使用全屏预算
- **WHEN** fullscreen 模式在 `rows = 12` 的终端上渲染高 command surface
- **THEN** footer 高度 SHALL 为 `rows` 减去会话窗口保底行数
- **THEN** 会话窗口 SHALL 仍保留至少 3 行可用内容

#### Scenario: 未知 rows 使用稳定默认预算
- **WHEN** render state 未提供 terminal rows
- **THEN** footer layout SHALL 使用稳定默认终端行数计算高度预算
- **THEN** footer layout SHALL 仍避免因无界 pending 或 command surface 生成无限高度

#### Scenario: 极小 rows 不产生非法布局
- **WHEN** terminal rows 小于或等于 2
- **THEN** footer layout SHALL 至少返回一个可渲染行或等价安全布局
- **THEN** cursor row SHALL 位于返回的 layout lines 范围内
