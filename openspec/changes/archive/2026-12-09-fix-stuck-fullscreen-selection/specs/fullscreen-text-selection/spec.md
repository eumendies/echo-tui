## ADDED Requirements

### Requirement: 无按键移动结束悬空选区拖拽
fullscreen 会话选区正在捕获拖选时，若终端明确报告无按键移动，系统 SHALL 视为缺失释放的恢复信号，停止自动滚动并结束旧捕获。系统 SHALL 保留该信号到来前最后记录的选区范围，SHALL NOT 用无按键移动的位置扩展选区。记录范围非空时系统 SHALL 按既有释放语义复制并提示恰好一次；范围为空时 SHALL NOT 复制。系统 SHALL 消费触发恢复的报告而不激活其他控件，后续移动 SHALL 不再延伸旧选区。

#### Scenario: 丢失释放后鼠标移动
- **WHEN** 用户在会话窗口按下左键、拖出非空选区，释放报告没有到达应用
- **AND** 终端随后报告无按键移动到新的位置
- **THEN** 系统 SHALL 停止拖选及自动滚动，并释放旧捕获
- **THEN** 最终选区 SHALL 保持恢复信号之前最后记录的范围，不包含新的无按键移动位置
- **THEN** 系统 SHALL 按正常释放语义复制该非空范围并给出结果提示

#### Scenario: 后续移动与迟到释放不重复复制
- **WHEN** 悬空非空选区已因无按键移动完成恢复
- **AND** 后续到达更多无按键移动或迟到的释放报告
- **THEN** 旧选区 SHALL NOT 再延伸
- **THEN** 该旧手势 SHALL NOT 再次复制或重复提示

#### Scenario: 没有形成选区的悬空按下
- **WHEN** 左键按下建立锚点但未形成非空选区，释放报告没有到达应用
- **AND** 终端随后报告无按键移动
- **THEN** 系统 SHALL 结束旧捕获而不复制任何文本
- **THEN** 该无按键位置 SHALL NOT 形成新选区

#### Scenario: 结束使用已记录的边缘滚动范围
- **WHEN** 悬空拖选已经触发边缘自动滚动，终端随后报告无按键移动
- **THEN** 系统 SHALL 停止自动滚动
- **THEN** 系统 SHALL 只使用收到无按键信号前已记录的选区范围，不以该信号的坐标扩选

#### Scenario: 按住左键静止不应被超时取消
- **WHEN** 用户正常按住左键拖到会话窗口边缘并保持指针静止
- **AND** 系统没有收到释放、明确无按键或其他取消信号
- **THEN** 系统 SHALL NOT 仅凭输入静默或经过时间结束拖选
- **THEN** 自动滚动 SHALL 按既有边界和缓冲限制继续

#### Scenario: 按住左键的移动保持正常拖选
- **WHEN** 终端报告左键按下、按住左键移动及左键释放
- **THEN** 系统 SHALL 继续按原有规则更新选区并在正常释放时复制非空选区
- **THEN** 系统 SHALL NOT 把按住左键的移动当作悬空恢复

### Requirement: Esc 可取消未完成选区手势
当 Esc 按既有输入优先级到达会话选区取消层时，只要存在选区或尚未结束的选区拖选，系统 SHALL 清除该选区、取消其捕获并停止自动滚动。即使拖选只有锚点而尚无非空选区，Esc 也 SHALL 消费该手势取消；取消 SHALL NOT 复制，也 SHALL NOT 用同一次 Esc 中断 assistant turn 或 shell。更高优先级消费者对 Esc 的现有处理 SHALL 不受影响。

#### Scenario: Esc 取消非空悬空拖选
- **WHEN** 非空选区拖选尚未结束，且 Esc 到达会话选区取消层
- **THEN** 系统 SHALL 清除选区、取消捕获并停止自动滚动
- **THEN** 系统 SHALL NOT 复制该手势，也 SHALL NOT 用同一次 Esc 中断 assistant turn 或 shell
- **THEN** 后续鼠标移动 SHALL NOT 恢复旧拖选

#### Scenario: Esc 取消只有锚点的拖选
- **WHEN** 用户已在会话窗口按下左键，但尚未形成非空选区且释放报告没有到达应用
- **AND** Esc 到达会话选区取消层
- **THEN** 系统 SHALL 取消该在途手势并消费 Esc
- **THEN** 系统 SHALL NOT 复制文本、继续旧捕获或中断 assistant turn 或 shell

#### Scenario: 更高优先级消费者先处理 Esc
- **WHEN** 标签浮层、活动输入消费者、待处理消息或会话引用按现有输入顺序优先消费 Esc
- **THEN** 系统 SHALL 保持该消费者原有的 Esc 语义
- **THEN** 会话选区取消 SHALL NOT 抢占该次 Esc
