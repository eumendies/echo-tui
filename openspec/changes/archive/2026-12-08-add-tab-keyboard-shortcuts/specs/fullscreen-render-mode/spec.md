## MODIFIED Requirements

### Requirement: 模式专属交互沿用共享输入仲裁和帧发布
TUI SHALL 保持现有键盘输入优先级及指针帧发布路径。fullscreen 中接收会话键盘的浮层 SHALL 接入现有消费者仲裁；应用级标签输入边界 SHALL 保留在会话输入之前处理 `Esc` 与标签快捷键。瞬时通知 SHALL NOT 参与键盘输入仲裁，MAY 在鼠标交互开启时发布卡片点击区域。fullscreen 的指针交互 SHALL 复用现有指针注册、当前帧命中和按 owner 派发，SHALL NOT 要求所有指针浮层先成为键盘消费者。由视口滚动、拖选自动滚动或回到底部产生的新帧 SHALL 通过与普通重绘相同的发布路径更新指针命中区域。

#### Scenario: 高优先级提示接管后旧浮层不可操作
- **WHEN** fullscreen 状态栏或会话切换浮层打开时，审批或提问接管输入
- **THEN** 键盘 SHALL 交给当前有效消费者，命中旧浮层区域的指针事件 SHALL NOT 触发原浮层动作或穿透到底层控件
- **THEN** 瞬时通知 SHALL 在输入被接管期间隐藏并冻结驻留计时

#### Scenario: 标签快捷键先于会话输入链
- **WHEN** fullscreen 中活动标签正在等待工具审批，用户按下 `Ctrl+T`
- **THEN** 应用外壳 SHALL 在把该事件交给会话输入链之前消费它
- **THEN** 新标签 SHALL 成为活动标签，原审批 SHALL 保持挂起

#### Scenario: 滚动后按新帧命中
- **WHEN** fullscreen 中滚轮、拖选边缘自动滚动或回到底部改变了视口
- **THEN** 下一次指针事件 SHALL 使用最新成功绘制帧的命中区域
- **THEN** 若已达视口边界而没有生成新帧，系统 SHALL NOT 发布额外帧

#### Scenario: 无更高优先级消费者时 Esc 保持选区清除语义
- **WHEN** fullscreen 下存在选区，用户按下 `Esc`，且没有活跃消费者、待处理消息或会话引用优先消费该按键
- **THEN** 系统 SHALL 清除选区并停止拖选自动滚动，SHALL NOT 用同一次 `Esc` 中断 assistant turn 或 shell

#### Scenario: 通知支持点击但不接管键盘
- **WHEN** 鼠标交互开启且 fullscreen 正在显示瞬时通知
- **THEN** 点击通知卡片 SHALL 能关闭通知
- **THEN** 普通键盘输入 SHALL 继续按原有输入链处理，SHALL NOT 被通知消费
