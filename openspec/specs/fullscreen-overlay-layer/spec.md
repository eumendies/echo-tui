# fullscreen-overlay-layer Specification

## Purpose
TBD - created by archiving change add-fullscreen-status-line-popover. Update Purpose after archive.
## Requirements
### Requirement: 浮层矩形与不透明边界
fullscreen 模式 SHALL 用矩形描述浮层：屏幕内的 0-based 起始行、可选的 1-based 起始列与逐行内容。浮层 SHALL 区分两种类型：遮挡型 SHALL 从第 1 列起占满终端安全渲染宽度；瞬态型 SHALL 只覆盖矩形列区间，其左侧列 SHALL 继续显示会话内容。浮层矩形覆盖的单元格 SHALL 只显示浮层内容，SHALL NOT 透出其下的会话文本；瞬态型左侧的会话片段 SHALL 保持原内容与样式。矩形上下方的会话行 SHALL 继续显示原有内容与样式。浮层 SHALL NOT 改变 footer 行数、会话窗口高度、footer 首行的屏幕位置或视口偏移。浮层关闭后，原覆盖区域 SHALL 恢复为打开前的会话内容。

#### Scenario: 矩形内不透明
- **WHEN** 浮层矩形覆盖会话窗口与 footer 之间的若干行
- **THEN** 该矩形内每个单元格 SHALL 显示浮层内容
- **THEN** 系统 SHALL NOT 让会话文本透过浮层可见

#### Scenario: 矩形之外仍是会话
- **WHEN** 浮层矩形只覆盖终端的一部分行
- **THEN** 矩形上下方的会话行 SHALL 显示该行原有的会话内容
- **THEN** 这些行 SHALL 保留原有底色与文字属性；处于退焦状态时仅降低前景对比度

#### Scenario: 瞬态型保留同一行的左侧会话
- **WHEN** 瞬态型浮层只覆盖某几行的右侧列区间
- **THEN** 这些行在矩形起始列之前的部分 SHALL 显示原本的会话内容
- **THEN** 该部分 SHALL 保留原有底色、文字属性与样式切换

#### Scenario: 打开与关闭不改变窗口几何
- **WHEN** 浮层打开或关闭
- **THEN** footer 行数、会话窗口高度与 footer 首行的屏幕位置 SHALL 保持不变
- **THEN** 视口偏移 SHALL NOT 改变

#### Scenario: 关闭后恢复会话
- **WHEN** 浮层关闭
- **THEN** 原覆盖区域 SHALL 重新显示与打开前一致的会话内容
- **THEN** 系统 SHALL NOT 丢失行缓冲中的任何已提交行

### Requirement: 整行覆盖与样式隔离
系统 SHALL 以整行替换的方式写入遮挡型浮层行：先复位样式，再写浮层内容，最后再复位一次；SHALL NOT 把遮挡型浮层内容与底层会话片段拼接。瞬态型浮层 SHALL 按显示列合成：先把底层会话行截断到浮层起始列之前并补齐到精确列宽，再在复位样式后写入浮层行；截断 SHALL NOT 切开宽字符，SHALL NOT 改变左侧片段的既有样式，SHALL NOT 把左侧片段的样式带入浮层行。浮层行宽 SHALL 收敛在终端安全渲染宽度之内，SHALL NOT 折行或越过终端宽度。

#### Scenario: 整行替换不留残余样式
- **WHEN** 被覆盖的会话行带有颜色或背景样式
- **THEN** 浮层行的每个单元格 SHALL 只呈现浮层自身的样式
- **THEN** 系统 SHALL NOT 让底层样式渗入浮层行

#### Scenario: 瞬态型按列拼接
- **WHEN** 瞬态型浮层的起始列落在某行的显示宽字符中间
- **THEN** 系统 SHALL 丢弃该宽字符并用空格补齐起始列之前的列
- **THEN** 浮层内容 SHALL 从起始列开始，SHALL NOT 左移或输出半个字符

#### Scenario: 行宽收敛
- **WHEN** 终端宽度不足以容纳面板的目标宽度
- **THEN** 浮层行 SHALL 缩减到安全渲染宽度之内
- **THEN** 系统 SHALL NOT 让内容越过终端宽度或触发换行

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

