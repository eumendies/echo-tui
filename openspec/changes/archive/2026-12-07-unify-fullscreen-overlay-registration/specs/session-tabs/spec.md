## ADDED Requirements

### Requirement: 标签浮层保留既有键盘透传
标签列表和关闭确认处于打开状态时，应用外壳 SHALL 优先消费 `Esc` 并关闭该标签浮层；其它语义按键 SHALL 原样继续进入当前活动会话的既有输入链，SHALL NOT 被标签浮层吞掉或转换为标签操作。会话输入链 SHALL 继续按原有优先级处理这些事件，即使当前会话菜单被标签浮层遮住；本规则 SHALL NOT 改变命令、审批、提问或 composer 的行为。

#### Scenario: Esc 只关闭应用级浮层
- **WHEN** 标签列表或关闭确认打开且当前会话还存在活跃输入状态，用户按下 `Esc`
- **THEN** 系统 SHALL 关闭标签浮层并消费该事件
- **THEN** 会话 SHALL NOT 因同一事件关闭下层面板或中断 assistant turn

#### Scenario: 其它键继续交给会话
- **WHEN** 标签浮层打开，用户输入普通字符或按下非 Esc 的语义按键
- **THEN** 该事件 SHALL 继续交给当前会话的输入链
- **THEN** 系统 SHALL NOT 把该按键解释为标签切换或标签关闭确认

#### Scenario: 标签浮层遮住会话菜单
- **WHEN** 标签浮层遮住仍处于打开状态的会话菜单，且用户按下非 Esc 的按键
- **THEN** 该按键 SHALL 仍按原有会话输入优先级处理
- **THEN** 系统 SHALL NOT 因视觉遮挡自动关闭或重新定义该会话菜单的键盘语义
