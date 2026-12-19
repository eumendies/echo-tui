# fullscreen-text-selection Specification

## Purpose
定义全屏会话窗口的文本选区：坐标模型与滚动跟随、拖拽手势与点击互斥、选区渲染与样式隔离、
复制出口与生命周期清理，以及拖到窗口边界时的自动滚动。
## Requirements
### Requirement: 选区绑定行缓冲并跟随滚动
fullscreen 主会话、BTW 和子 Agent 独立视图的选区 SHALL 以当前来源的内容位置及终端显示列定位，SHALL NOT 以屏幕行号或行缓冲下标作为身份。viewport 滚动、回看、流式追加与缓存变化后，仍可验证的选区 SHALL 继续指向同一段文本；滚动只在渲染时重新计算屏幕位置。

#### Scenario: 回看后选区仍覆盖原文本
- **WHEN** 用户在跟随态选中若干行，然后向上滚动若干行
- **THEN** 选区 SHALL 仍覆盖原先选中的内容
- **THEN** 高亮 SHALL 按当前窗口内的内容位置重新绘制在对应屏幕行

#### Scenario: 流式追加不移动选区
- **WHEN** 选区存在且新的已提交行追加到会话末尾
- **THEN** 选区 SHALL 保持原内容身份
- **THEN** 视图滚动后选区 SHALL 仍覆盖原来的文本

#### Scenario: 独立视图跨屏选择与失效
- **WHEN** 用户在独立视图跨屏拖选，期间发生追加、窗口高度变化或缓存收缩
- **THEN** 系统 SHALL 保持可验证的原选区，按显示顺序复制原文本，不按裁剪行数平移
- **THEN** 切换视图或运行、选中内容被释放或不能再核验时 SHALL 清除失效选区

#### Scenario: 选区中间内容失效
- **WHEN** 原选区两端仍可定位，但中间的正文、临时提示或折叠控件被替换、隐藏或不再能验证
- **THEN** 系统 SHALL 清除失效选区，不得复制替代文本或隐藏内容；只有整个区间仍连续且对应同一文本时才保留选区

### Requirement: 拖拽手势与点击互斥
在会话窗口内未被更高层可点击区域拦截的位置按下左键 SHALL 开始选区；按住拖动 SHALL 更新选区终点并重绘；释放 SHALL 结束选区。起点与终点相同的单击 SHALL NOT 产生选区或复制，SHALL NOT 影响会话内容。拖拽期间 SHALL NOT 触发其它区域的 hover 或点击动作。鼠标交互开启且瞬时通知卡片可见时，卡片内左键按下 SHALL 优先关闭通知而不是开始选区；鼠标交互关闭时卡片不发布点击区域，其覆盖处 SHALL 保留原有选区行为。

#### Scenario: 拖动形成选区
- **WHEN** 用户在会话窗口内未被浮层点击区域拦截的位置按下左键并拖动到另一位置后释放
- **THEN** 系统 SHALL 形成从起点到终点的选区
- **THEN** 拖动过程中会话窗口 SHALL 持续显示选区高亮

#### Scenario: 单击不产生选区
- **WHEN** 用户在会话窗口空白处按下并原地释放左键
- **THEN** 系统 SHALL NOT 复制任何文本
- **THEN** 既有选区 SHALL 被清除

#### Scenario: 拖拽不影响其它区域
- **WHEN** 用户在会话窗口内拖动
- **THEN** footer、浮层与滚动控件 SHALL NOT 收到 hover 或点击动作

#### Scenario: 点击通知不启动选区
- **WHEN** `ui.mouseInteractionEnabled` 为 true 且用户在可见通知卡片范围内按下左键
- **THEN** 系统 SHALL 关闭通知，SHALL NOT 因这次按下建立选区锚点
- **THEN** 既有选区状态 SHALL NOT 因关闭通知而被清除

#### Scenario: 拖过通知不触发通知点击
- **WHEN** 用户在通知卡片之外开始拖选，随后拖过通知卡片并释放
- **THEN** 系统 SHALL 继续把移动和释放交给该次选区拖拽
- **THEN** 通知 SHALL NOT 因拖拽经过或释放而被点击关闭

#### Scenario: 关闭鼠标设置后覆盖区可拖选
- **WHEN** `ui.mouseInteractionEnabled` 为 false 且用户在通知卡片覆盖的会话窗口区域按下并拖动
- **THEN** 系统 SHALL 按既有选区语义处理该手势
- **THEN** 通知 SHALL NOT 消费该次按下

### Requirement: 选区渲染与样式隔离
选区覆盖的可见单元格 SHALL 显示与普通文本可区分的效果。选区 SHALL NOT 破坏行内既有背景与文字属性；离开选区后 SHALL 恢复进入选区前的背景。遮挡型浮层打开时 SHALL NOT 绘制窗口选区高亮；瞬态通知浮层打开时 SHALL 继续绘制窗口选区高亮。超出当前窗口的选区部分 SHALL NOT 绘制。

#### Scenario: 带底色的行保持原背景
- **WHEN** 选区内包含 diff 增删行或代码块文本
- **THEN** 选区块 SHALL 使用选中的可区分效果
- **THEN** 选区块之外的同一行 SHALL 恢复原背景

#### Scenario: 遮挡型浮层打开不显示选区
- **WHEN** 选区存在且模型或推理强度菜单打开
- **THEN** 会话窗口 SHALL NOT 显示选区高亮
- **THEN** 关闭浮层后选区高亮 SHALL 恢复

#### Scenario: 瞬态通知不抑制选区
- **WHEN** 选区存在且瞬时通知正在显示
- **THEN** 会话窗口 SHALL 继续绘制选区高亮
- **THEN** 通知卡片 SHALL NOT 清除选区状态，卡片覆盖之外的选区高亮 SHALL 继续可见

#### Scenario: 滚出窗口的部分不绘制
- **WHEN** 选区起点滚动到窗口上方
- **THEN** 窗口内 SHALL 只绘制仍可见的选区部分
- **THEN** 复制内容 SHALL 仍包含完整选区

### Requirement: 选区复制到系统剪贴板
释放左键且选区非空时，系统 SHALL 把选区纯文本写入系统剪贴板。选中文本 SHALL 按显示列切片，SHALL NOT 输出 ANSI 序列，SHALL NOT 切出半个宽字符；多行选区 SHALL 以 LF 连接并裁掉行尾空白。复制成功 SHALL 以不写入 transcript 的瞬时通知给出可见确认；输出后端不支持瞬时通知时 SHALL 回退为本地 notice 记录。复制失败 SHALL 以瞬时通知报告原因，SHALL NOT 中断会话。

#### Scenario: 多行复制保留文本结构
- **WHEN** 选区跨越多行并包含宽字符与 ANSI 着色
- **THEN** 剪贴板 SHALL 收到按行连接、无 ANSI、无半个宽字符的纯文本
- **THEN** 每行尾部空白 SHALL 被裁掉

#### Scenario: 复制成功有确认
- **WHEN** 选区纯文本成功写入系统剪贴板
- **THEN** 系统 SHALL 以瞬时通知确认复制
- **THEN** 系统 SHALL NOT 追加本地 notice transcript 记录

#### Scenario: 复制失败有提示
- **WHEN** 系统剪贴板命令全部不可用
- **THEN** 系统 SHALL 以瞬时通知显示失败原因
- **THEN** 会话与选区 SHALL 保持可用

#### Scenario: 后端不支持瞬时通知
- **WHEN** 复制成功或失败且当前输出后端不提供瞬时通知投影
- **THEN** 系统 SHALL 以本地 notice 或 error 记录呈现结果
- **THEN** 结果 SHALL 与会话一起持久化

### Requirement: 选区生命周期清理
当 Esc 按既有输入优先级到达会话选区取消层时，系统 SHALL 清除当前选区；破坏性重建（启动、resize 恢复、投影重建）SHALL 清空选区；未提交的流式尾部 SHALL NOT 参与选区。清除选区 SHALL NOT 改变会话内容、视口偏移或滚动位置。

#### Scenario: Esc 清除选区
- **WHEN** 选区存在，且 Esc 按既有输入优先级到达会话选区取消层
- **THEN** 选区 SHALL 被清除
- **THEN** assistant turn 与 composer SHALL NOT 因该 Esc 被中断

#### Scenario: resize 后不残留旧选区
- **WHEN** 终端尺寸变化触发破坏性重建
- **THEN** 旧选区 SHALL 被清空
- **THEN** 新帧 SHALL NOT 显示按旧宽度计算的选区

#### Scenario: 流式尾部不可选
- **WHEN** 用户从已提交文本拖向流式 pending 区域
- **THEN** 选区终点 SHALL 截止在最后一个已提交行
- **THEN** 复制内容 SHALL NOT 包含 pending 文本

### Requirement: 拖到窗口边界时自动滚动
拖拽指针到达会话窗口边界时，视口 SHALL 按固定节奏自动滚动，使选区可以延伸到窗口外的历史内容；指针静止在边界 SHALL 持续滚动。会话窗口首行位于可见标签栏之后；上边界 SHALL 由「停在窗口首行且本次拖拽到过更下方」识别，下边界 SHALL 由「指针离开窗口进入 footer」识别。滚动到当前连续已加载内容的边界、指针回到窗口内部、释放左键、无按键恢复、选区层消费 Esc、其他拖选取消或退出 SHALL 停止滚动。每次滚动后选区头 SHALL 重新贴合当前窗口边界，选区 SHALL 覆盖从锚点到窗口边界的完整区间。

#### Scenario: 按住拖到窗口首行
- **WHEN** 用户按住左键从窗口下方的行拖到窗口首行并保持不动
- **THEN** 视口 SHALL 持续向上滚动
- **THEN** 选区 SHALL 从原锚点一直延伸到当前窗口首行
- **THEN** 越界期间鼠标所在的列 SHALL 不再生效，窗口首行 SHALL 整行选中

#### Scenario: 只在窗口首行内拖动不滚动
- **WHEN** 用户从窗口首行按下并在同一行内横向拖动
- **THEN** 视口 SHALL NOT 自动滚动
- **THEN** 选区 SHALL 按鼠标列精确落在首行内

#### Scenario: 指针回到窗口内停止滚动
- **WHEN** 自动滚动期间用户把指针移回窗口内部
- **THEN** 视口 SHALL 停止自动滚动
- **THEN** 选区 SHALL 保持当前范围

#### Scenario: 滚到已加载边界停止
- **WHEN** 自动滚动到达当前已加载区间的最早一屏，区间外可能仍有可读历史
- **THEN** 视口 SHALL 停止滚动且不再产生写入，不为延长选区发起历史读取

#### Scenario: 释放与 Esc 都停止滚动
- **WHEN** 自动滚动期间用户释放左键，或 Esc 按既有输入优先级到达会话选区取消层
- **THEN** 自动滚动 SHALL 立即停止
- **THEN** 释放 SHALL 复制完整选区，Esc SHALL 只清除选区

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
