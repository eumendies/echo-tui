## ADDED Requirements

### Requirement: 有效渲染模式决定整套 UI 装配
TUI SHALL 在启动时按同一个有效渲染模式选择 renderer、surface 呈现与高度策略、命令表、模式专属交互和退出显示策略。两种模式 SHALL 使用各自的 UI 装配入口和同一个共享 app runtime；共享装配 SHALL NOT 创建 fullscreen 专属的状态栏浮层、会话切换浮层、瞬时通知浮层和选区自动滚动器。用于命令识别、执行和建议的命令表 SHALL 来自同一次模式选择；可滚动 surface 的呈现形态与可用高度 SHALL 与实际绘制一致。

#### Scenario: inline 只装配 inline 交互
- **WHEN** 有效模式为 `inline`
- **THEN** 系统 SHALL 使用 inline renderer、既有 panel 预算和默认命令表
- **THEN** 系统 SHALL NOT 创建 fullscreen 专属交互对象或注册其输入与指针处理
- **THEN** 需要展示的瞬时反馈 SHALL 沿用既有 transcript 通知回退

#### Scenario: 非 TTY 时整套退回 inline
- **WHEN** `ui.renderMode` 为 `fullscreen` 但 stdin 或 stdout 任一不是 TTY
- **THEN** 系统 SHALL 按 inline 装配整套 UI，而不是只更换 renderer
- **THEN** 系统 SHALL NOT 使用 fullscreen 命令覆盖、page 预算、浮层或视口交互，也 SHALL NOT 进入 alternate screen

#### Scenario: fullscreen 命令与 surface 预算跟随有效模式
- **WHEN** 有效模式为 `fullscreen` 且用户执行有专用实现的命令（例如 `/usage`）
- **THEN** 系统 SHALL 选择既有 fullscreen 命令实现，并保留命令目录、建议与执行之间的一致性

#### Scenario: surface 交互预算与绘制同源
- **WHEN** fullscreen 中的可滚动 page 或 footer panel 打开或随终端 resize 重绘
- **THEN** page 主体或 footer panel 的交互预算 SHALL 与该 surface 的实际呈现形态和可用高度一致，包括 resize 后的滚动上界

### Requirement: 模式专属交互沿用共享输入仲裁和帧发布
TUI SHALL 保持单一输入优先级及指针帧发布路径。fullscreen 的键盘与指针交互 SHALL 接入现有消费者仲裁；瞬时通知 SHALL 只参与绘制，不拥有输入。由视口滚动、拖选自动滚动或回到底部产生的新帧 SHALL 通过与普通重绘相同的发布路径更新指针命中区域。

#### Scenario: 高优先级提示接管后旧浮层不可操作
- **WHEN** fullscreen 状态栏或会话切换浮层打开时，审批或提问接管输入
- **THEN** 键盘 SHALL 交给当前有效消费者，命中旧浮层区域的指针事件 SHALL NOT 触发原浮层动作或穿透到底层控件
- **THEN** 瞬时通知 SHALL 在输入被接管期间隐藏并冻结驻留计时

#### Scenario: 滚动后按新帧命中
- **WHEN** fullscreen 中滚轮、拖选边缘自动滚动或回到底部改变了视口
- **THEN** 下一次指针事件 SHALL 使用最新成功绘制帧的命中区域
- **THEN** 若已达视口边界而没有生成新帧，系统 SHALL NOT 发布额外帧

#### Scenario: 无更高优先级消费者时 Esc 保持选区清除语义
- **WHEN** fullscreen 下存在选区，用户按下 `Esc`，且没有活跃消费者、待处理消息或会话引用优先消费该按键
- **THEN** 系统 SHALL 清除选区并停止拖选自动滚动，SHALL NOT 用同一次 `Esc` 中断 assistant turn 或 shell

### Requirement: 模式资源随共享终端交还路径释放
两种模式 SHALL 使用相同的应用关闭和终端清理路径。应用主动退出或交给前台更新时，模式专属资源 SHALL 在终端交还前停止；收尾显示 SHALL 遵循启动时选定的有效模式。

#### Scenario: fullscreen 退出或立即更新时停止绘制
- **WHEN** fullscreen 应用主动退出或因立即更新而关闭
- **THEN** 系统 SHALL 停止拖选自动滚动、摘除输入与 resize 监听，并禁止迟到应用回调重绘
- **THEN** 系统 SHALL 恢复宿主终端，且 SHALL NOT 在退出 alternate screen 后补空行
- **THEN** 如需启动前台更新进程，系统 SHALL 等终端交还完毕后再启动

#### Scenario: inline 收尾与 headless 不变
- **WHEN** 有效模式为 `inline` 的 TUI 正常关闭，或 CLI 以 `--once` 运行
- **THEN** inline TUI SHALL 保留既有终端恢复和收尾换行
- **THEN** `--once` SHALL NOT 创建 TUI 模式装配或终端监听
