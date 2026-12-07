## MODIFIED Requirements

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
