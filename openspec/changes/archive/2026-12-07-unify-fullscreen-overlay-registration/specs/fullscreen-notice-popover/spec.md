## MODIFIED Requirements

### Requirement: 瞬时通知的指针透明与投影边界
`ui.mouseInteractionEnabled` 为 true 时，实际绘制的瞬时通知 SHALL 为整个可见卡片矩形发布可点击区域；用户无修饰键左键按下卡片任意位置 SHALL 关闭当前通知并触发重绘，且 SHALL NOT 同时开始底层文本选区或触发其它控件。设置为 false 时系统 SHALL NOT 发布通知点击区域，卡片覆盖区 SHALL 保持原有选区和滚轮语义。通知 SHALL NOT 发布遮罩、滚轮或 hover 业务区域，SHALL NOT 处理键盘或成为输入消费者。

通知打开时系统 SHALL 继续发布会话窗口的选区与视口滚轮区域，SHALL 继续绘制选区高亮，SHALL 保持输入光标可见，SHALL NOT 降低会话文字对比度。通知 SHALL NOT 改变行缓冲内容、窗口切片、视口偏移或 footer 光标位置。通知关闭或被替换后旧区域 SHALL NOT 操作旧通知；配置变化、活动标签切换或高优先级输入接管时 SHALL 按当前帧与当前有效状态校验指针，SHALL NOT 让旧区域触发失效动作或穿透到下层控件。

#### Scenario: 启用鼠标后点击卡片任意位置关闭
- **WHEN** `ui.mouseInteractionEnabled` 为 true，通知卡片已绘制，用户在卡片正文、说明或内边距上无修饰键左键按下
- **THEN** 当前通知 SHALL 关闭并触发重绘
- **THEN** 同一次按下 SHALL NOT 启动文本拖选、提交 composer 或触发卡片下的其它控件

#### Scenario: 关闭鼠标设置时卡片覆盖区仍可拖选
- **WHEN** `ui.mouseInteractionEnabled` 为 false，通知显示且用户在卡片覆盖区域按下并拖动
- **THEN** 系统 SHALL 按会话窗口选区处理该手势
- **THEN** 系统 SHALL NOT 把该手势交给通知本身

#### Scenario: 从卡片外开始的拖选可以穿过卡片
- **WHEN** 鼠标交互开启且用户从通知卡片外开始会话文本拖选，随后拖过卡片并释放
- **THEN** 系统 SHALL 按原有选区规则继续处理该拖拽及复制
- **THEN** 通知 SHALL NOT 因经过或释放而执行点击关闭

#### Scenario: 滚轮与移动不关闭通知
- **WHEN** 通知显示且用户在卡片上滚动滚轮或移动鼠标
- **THEN** 通知 SHALL NOT 因该操作关闭
- **THEN** 滚轮 SHALL 继续按会话窗口的既有滚动语义处理

#### Scenario: 不降焦不隐藏光标
- **WHEN** 瞬时通知显示
- **THEN** 会话文字 SHALL 保持原对比度与底色
- **THEN** 输入光标 SHALL 保持可见并按原位置闪烁

#### Scenario: 不改变几何
- **WHEN** 瞬时通知出现或消失
- **THEN** footer 行数、会话窗口高度与视口偏移 SHALL 保持不变
- **THEN** 已提交的会话行 SHALL NOT 被重写或移动

#### Scenario: 配置关闭后不执行旧区域
- **WHEN** 通知显示且 `ui.mouseInteractionEnabled` 由 true 改为 false
- **THEN** 新帧 SHALL NOT 包含通知点击区域
- **THEN** 设置已关闭后，旧区域 SHALL NOT 再执行通知关闭动作

### Requirement: 瞬时通知与其它浮层和模态的优先级
一帧内系统 SHALL 至多投影一个浮层。应用级标签列表和关闭确认 SHALL 优先于会话浮层；模型、推理强度、context 用量卡与会话选择器等会话浮层 SHALL 优先于瞬时通知。任何接管输入的消费者（modal 提示、命令会话、文件选择器、只读子 Agent 视图、模型调节面板、本地提示 surface、斜杠补全等）活跃时 SHALL NOT 投影瞬时通知。瞬时通知只有实际呈现在活动标签屏幕上时 SHALL 消耗驻留时间；被其它浮层遮住、输入接管或无可用空间而未绘制时 SHALL 暂停，恢复后继续。遮挡型菜单 SHALL 保持既有语义：整行覆盖、降低会话对比度、隐藏光标、拦截指针。瞬时通知 SHALL NOT 获得这些独占语义。

#### Scenario: 菜单压过通知
- **WHEN** 瞬时通知存在期间打开模型或推理强度菜单
- **THEN** 该帧 SHALL 只绘制菜单，通知计时 SHALL 暂停
- **THEN** 关闭菜单后系统 SHALL 继续显示剩余时长的通知

#### Scenario: 标签浮层遮住通知时暂停
- **WHEN** 瞬时通知正在显示，用户打开标签列表或关闭标签确认
- **THEN** 系统 SHALL 只绘制标签浮层且暂停通知驻留计时
- **THEN** 标签浮层关闭后，若通知未被替换或关闭，系统 SHALL 恢复显示其剩余时长

#### Scenario: 审批接管时不绘制通知
- **WHEN** 工具审批或用户问题提示接管输入
- **THEN** 系统 SHALL NOT 绘制瞬时通知，并 SHALL 暂停通知计时
- **THEN** 系统 SHALL NOT 因该状态清除通知内容

#### Scenario: 没有绘制空间时暂停
- **WHEN** 瞬时通知存在但当前终端宽度或会话窗口高度不足以实际绘制卡片
- **THEN** 系统 SHALL NOT 消耗该通知的驻留时间
- **THEN** 空间恢复且通知未被替换时 SHALL 继续显示剩余时长

#### Scenario: 遮挡型浮层语义不变
- **WHEN** 模型或推理强度菜单打开
- **THEN** 菜单 SHALL 继续整行覆盖、降低会话对比度、隐藏输入光标并拦截指针
- **THEN** 瞬时通知的非独占点击语义 SHALL NOT 影响该菜单
