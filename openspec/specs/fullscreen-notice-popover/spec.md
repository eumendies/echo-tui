# fullscreen-notice-popover Specification

## Purpose
TBD - created by archiving change add-fullscreen-notice-popover. Update Purpose after archive.
## Requirements
### Requirement: 瞬时通知浮层的几何
fullscreen 模式 SHALL 把瞬时通知投影为贴住会话窗口右下角的卡片。卡片底边 SHALL 对齐会话窗口底部，右边界 SHALL 对齐安全渲染宽度；卡片宽度 SHALL 取固定上限与当前可用宽度的较小值，窄终端 SHALL 缩减到可用宽度之内。卡片高度 SHALL NOT 超过会话窗口行数；空间不足时系统 SHALL 先丢弃内边距、再丢弃说明行、最后按行截断正文，SHALL NOT 删除主行文本或越出安全渲染宽度。会话窗口没有可用行时系统 SHALL NOT 绘制通知。绘制通知 SHALL NOT 改变 footer 行数、会话窗口高度、输入光标位置或视口偏移。

#### Scenario: 右下角卡片
- **WHEN** 会话窗口高度充足且产生一条瞬时通知
- **THEN** 卡片 SHALL 贴住会话窗口底边并右对齐安全渲染宽度
- **THEN** 卡片 SHALL 保留上下内边距把正文与卡片边界分开

#### Scenario: 矮窗口先丢内边距
- **WHEN** 会话窗口行数不足以容纳内边距加正文
- **THEN** 系统 SHALL 丢弃内边距并保留主行文本
- **THEN** 卡片 SHALL NOT 越过会话窗口底边或覆盖 footer

#### Scenario: 窄终端充满可用宽度
- **WHEN** 终端宽度小于卡片宽度上限
- **THEN** 卡片 SHALL 缩减到安全渲染宽度之内
- **THEN** 正文 SHALL 折行显示，SHALL NOT 越过终端宽度

#### Scenario: 没有会话窗口时不绘制
- **WHEN** 会话窗口可用行数为 0
- **THEN** 系统 SHALL NOT 绘制瞬时通知
- **THEN** 帧 SHALL 仍恰好为终端总行数

### Requirement: 瞬时通知浮层的合成与样式
瞬时通知 SHALL 只覆盖卡片的列区间，其左侧列 SHALL 继续显示会话内容。合成时系统 SHALL 把底层会话行截断到卡片起始列之前并补齐到精确列宽，宽字符跨界时 SHALL 整字丢弃并用空格补齐，SHALL NOT 输出半个字；再在复位样式后写入卡片行，使左侧片段的样式不渗入卡片。卡片 SHALL 使用 footer 主题的局部底色，SHALL 用等级对应的强调色绘制左侧竖条，SHALL NOT 绘制等级图标或保留图标列，标题与说明行 SHALL 使用主题文字色并从竖条后同一列开始。进入渲染前文本 SHALL 去除终端控制字符。

#### Scenario: 左侧会话片段保留
- **WHEN** 瞬时通知覆盖会话窗口的右下角
- **THEN** 卡片左侧同一屏幕行 SHALL 显示原本的会话内容
- **THEN** 该片段的颜色与背景 SHALL 与通知未出现时一致

#### Scenario: 宽字符跨界
- **WHEN** 卡片起始列落在某个宽字符的中间
- **THEN** 系统 SHALL 丢弃该宽字符并用空格补齐卡片起始列之前的列
- **THEN** 系统 SHALL NOT 输出半个字符或让卡片左移一列

#### Scenario: 等级决定竖条强调色
- **WHEN** 瞬时通知等级为成功、信息、警告或错误
- **THEN** 卡片竖条 SHALL 使用该等级对应的主题颜色，标题和说明 SHALL 对齐且不含额外的图标列
- **THEN** 卡片底色与标题文字色 SHALL 保持一致，不随等级变化

#### Scenario: 控制字符不进入渲染
- **WHEN** 通知文本包含 ANSI 转义或其它控制字符
- **THEN** 系统 SHALL 在渲染前移除它们
- **THEN** 卡片样式 SHALL NOT 被通知文本改写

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

