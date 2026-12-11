## MODIFIED Requirements

### Requirement: 浮层区域层级与遮挡
遮挡型浮层内的可点击元素 SHALL 使用屏幕绝对坐标（`space: 'screen'`）表达行与列。遮挡型浮层打开时系统 SHALL 追加一个不参与绘制的遮挡区域，再追加其可提交元素区域，使倒序命中时元素区域优先于遮挡区域、遮挡区域优先于底层区域。遮挡型浮层 MAY 不含任何可提交元素（例如只读的 context 用量卡）：此时系统 SHALL 只发布遮挡区域，使点击浮层本体与点击浮层之外落到同一关闭语义上。点击遮挡区域 SHALL 只关闭浮层，SHALL NOT 触发底层控件的动作。瞬态型浮层 SHALL NOT 发布任何指针区域，SHALL NOT 抑制会话窗口的选区与视口滚轮区域，SHALL NOT 隐藏输入光标。

#### Scenario: 点击菜单项
- **WHEN** 鼠标左键落在浮层菜单项的可见区间内
- **THEN** 系统 SHALL 命中该菜单项
- **THEN** 系统 SHALL NOT 命中其下的会话或 footer 区域

#### Scenario: 点击矩形之外的会话区
- **WHEN** 浮层打开且鼠标左键落在浮层矩形之外的会话区
- **THEN** 系统 SHALL 关闭浮层
- **THEN** 系统 SHALL NOT 改变会话内容、视口偏移或选中项

#### Scenario: 点击 footer 也不穿透
- **WHEN** 浮层打开且鼠标左键落在 composer 或 status line 上
- **THEN** 系统 SHALL 关闭浮层
- **THEN** 系统 SHALL NOT 把该点击交给 composer、输入框或其它 footer 控件

#### Scenario: 无提交元素的遮挡浮层
- **WHEN** 只读的 context 用量卡打开且鼠标左键落在卡片矩形内
- **THEN** 系统 SHALL 命中遮挡区域并关闭该浮层
- **THEN** 系统 SHALL NOT 把该点击交给卡片下方的 footer 控件或会话选区

#### Scenario: 瞬态型不发布区域
- **WHEN** 只有瞬态型浮层打开
- **THEN** 系统 SHALL 继续发布会话窗口的选区与视口滚轮区域
- **THEN** 落在浮层矩形内的指针事件 SHALL 按底层区域的语义处理

#### Scenario: 高优先级提示接管输入
- **WHEN** 审批或提问等高优先级提示在浮层打开时接管输入
- **THEN** 系统 SHALL 在下一帧省略该浮层及其命中区域
- **THEN** 在帧刷新前，命中旧浮层区域的点击或滚轮 SHALL NOT 交给旧浮层，也 SHALL NOT 穿透到下层控件
