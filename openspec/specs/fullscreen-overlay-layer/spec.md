# fullscreen-overlay-layer Specification

## Purpose
TBD - created by archiving change add-fullscreen-status-line-popover. Update Purpose after archive.
## Requirements
### Requirement: 浮层矩形与不透明边界
fullscreen 模式 SHALL 用矩形描述浮层：屏幕内的 0-based 起始行、可选的 1-based 起始列与逐行内容。浮层 MAY 从第 1 列起占满终端安全渲染宽度，也 MAY 只覆盖矩形列区间；是否局部覆盖 SHALL NOT 决定其键盘、遮罩或指针语义。浮层矩形覆盖的单元格 SHALL 只显示浮层内容，SHALL NOT 透出其下的会话文本；局部浮层的矩形外会话片段 SHALL 保持原内容与样式。矩形上下方的会话行 SHALL 继续显示原有内容与样式。浮层 MAY 压暗会话前景，SHALL NOT 被限定为整行覆盖的浮层才可压暗：不接管焦点的局部浮层同样 MAY 压暗。压暗 SHALL 只降低会话前景对比度，SHALL NOT 改变行内容、窗口几何、footer 行数、视口偏移或任何命中区域。浮层 SHALL NOT 改变 footer 行数、会话窗口高度、footer 首行的屏幕位置或视口偏移。浮层关闭后，原覆盖区域 SHALL 恢复为打开前的会话内容。

#### Scenario: 矩形内不透明
- **WHEN** 浮层矩形覆盖会话窗口与 footer 之间的若干行
- **THEN** 该矩形内每个单元格 SHALL 显示浮层内容
- **THEN** 系统 SHALL NOT 让会话文本透过浮层可见

#### Scenario: 矩形之外仍是会话
- **WHEN** 浮层矩形只覆盖终端的一部分行
- **THEN** 矩形上下方的会话行 SHALL 显示该行原有的会话内容
- **THEN** 这些行 SHALL 保留原有底色与文字属性；处于退焦状态时仅降低前景对比度

#### Scenario: 局部浮层保留同一行的会话
- **WHEN** 通知或标签列表只覆盖某几行的局部列区间
- **THEN** 这些行在矩形覆盖区间之外的部分 SHALL 显示原本的会话内容
- **THEN** 该部分 SHALL 保留原有底色、文字属性与样式切换

#### Scenario: 局部浮层压暗会话
- **WHEN** 一个不接管焦点的局部浮层（例如标签悬停预览）打开并声明压暗
- **THEN** 矩形之外的会话行 SHALL 只降低前景对比度
- **THEN** 标签栏与 footer SHALL 保持原有样式
- **THEN** 浮层关闭后 SHALL 恢复原有对比度，行内容与视口偏移 SHALL NOT 改变

#### Scenario: 打开与关闭不改变窗口几何
- **WHEN** 浮层打开或关闭
- **THEN** footer 行数、会话窗口高度与 footer 首行的屏幕位置 SHALL 保持不变
- **THEN** 视口偏移 SHALL NOT 改变

#### Scenario: 关闭后恢复会话
- **WHEN** 浮层关闭
- **THEN** 原覆盖区域 SHALL 重新显示与打开前一致的会话内容
- **THEN** 系统 SHALL NOT 丢失行缓冲中的任何已提交行

### Requirement: 整行覆盖与样式隔离
系统 SHALL 以整行替换的方式写入全宽浮层行：先复位样式，再写浮层内容，最后再复位一次；SHALL NOT 把全宽浮层内容与底层会话片段拼接。局部浮层 SHALL 按显示列合成：先把底层会话行截断到浮层起始列之前并补齐到精确列宽，再在复位样式后写入浮层行，并保留浮层右侧仍可见的会话片段；截断 SHALL NOT 切开宽字符，SHALL NOT 改变矩形外片段的既有样式，SHALL NOT 把片段的样式带入浮层行。浮层行宽 SHALL 收敛在终端安全渲染宽度之内，SHALL NOT 折行或越过终端宽度。

#### Scenario: 整行替换不留残余样式
- **WHEN** 被覆盖的会话行带有颜色或背景样式
- **THEN** 浮层行的每个单元格 SHALL 只呈现浮层自身的样式
- **THEN** 系统 SHALL NOT 让底层样式渗入浮层行

#### Scenario: 局部浮层按列拼接
- **WHEN** 局部浮层的起始列落在某行的显示宽字符中间
- **THEN** 系统 SHALL 丢弃该宽字符并用空格补齐起始列之前的列
- **THEN** 浮层内容 SHALL 从起始列开始，SHALL NOT 左移或输出半个字符

#### Scenario: 行宽收敛
- **WHEN** 终端宽度不足以容纳面板的目标宽度
- **THEN** 浮层行 SHALL 缩减到安全渲染宽度之内
- **THEN** 系统 SHALL NOT 让内容越过终端宽度或触发换行

### Requirement: 浮层区域层级与遮挡
需要阻止底层点击的浮层在鼠标区域可用时 SHALL 使用屏幕绝对坐标（`space: 'screen'`）表达可点击区域，并在元素区域之前追加不参与绘制的遮罩区域，使倒序命中时元素区域优先于遮罩区域、遮罩区域优先于底层区域。该浮层 MAY 不含可提交元素（例如只读 context 用量卡）：此时系统 SHALL 只发布遮罩区域，使点击浮层本体与浮层之外落到同一关闭语义上。点击遮罩区域 SHALL 只关闭浮层，SHALL NOT 触发底层控件的动作。标签列表虽只覆盖局部列区间，SHALL 保持其既有遮罩、菜单项和滚轮区域。鼠标设置关闭时，会话浮层不发布可选鼠标区域，但仍接管焦点；标签浮层不受该设置影响。

通知不使用遮罩、不独占会话选区和视口滚轮，也不隐藏输入光标。`ui.mouseInteractionEnabled` 开启且通知实际绘制时，系统 SHALL 为卡片矩形发布可点击区域，并使其在同空间点击命中中位于会话选区区域之上；设置关闭时 SHALL NOT 发布该通知区域。通知点击区域的改变本身 SHALL NOT 改变其它浮层的焦点、遮罩或键鼠语义。

#### Scenario: 点击菜单项
- **WHEN** 鼠标左键落在浮层菜单项的可见区间内
- **THEN** 系统 SHALL 命中该菜单项
- **THEN** 系统 SHALL NOT 命中其下的会话或 footer 区域

#### Scenario: 点击矩形之外的会话区
- **WHEN** 带遮罩的浮层打开且鼠标左键落在浮层矩形之外的会话区
- **THEN** 系统 SHALL 关闭浮层
- **THEN** 系统 SHALL NOT 改变会话内容、视口偏移或选中项

#### Scenario: 点击 footer 也不穿透
- **WHEN** 带遮罩的浮层打开且鼠标左键落在 composer 或 status line 上
- **THEN** 系统 SHALL 关闭浮层
- **THEN** 系统 SHALL NOT 把该点击交给 composer、输入框或其它 footer 控件

#### Scenario: 无提交元素的遮挡浮层
- **WHEN** 只读的 context 用量卡打开且鼠标左键落在卡片矩形内
- **THEN** 系统 SHALL 命中遮罩区域并关闭该浮层
- **THEN** 系统 SHALL NOT 把该点击交给卡片下方的 footer 控件或会话选区

#### Scenario: 通知区域优先于选区
- **WHEN** 鼠标交互开启且通知实际显示，用户在通知卡片矩形内按下左键
- **THEN** 系统 SHALL 命中通知区域并关闭该通知
- **THEN** 同一次按下 SHALL NOT 启动底层文本选区

#### Scenario: 关闭设置时通知区域透明
- **WHEN** `ui.mouseInteractionEnabled` 为 false 且通知实际显示
- **THEN** 系统 SHALL NOT 发布通知的点击区域
- **THEN** 会话选区与视口滚轮区域 SHALL 照常发布并按原有语义处理

#### Scenario: 局部标签列表仍有遮罩
- **WHEN** 标签列表只覆盖会话窗口的部分列
- **THEN** 系统 SHALL 继续发布列表项、必要的滚轮区域和点击遮罩
- **THEN** 列表之外的点击 SHALL 关闭列表而不穿透到底层会话

#### Scenario: 高优先级提示接管输入
- **WHEN** 审批或提问等高优先级提示在会话浮层打开时接管输入
- **THEN** 系统 SHALL 在下一帧省略该浮层及其命中区域
- **THEN** 在帧刷新前，命中旧浮层区域的点击或滚轮 SHALL NOT 交给旧浮层，也 SHALL NOT 穿透到下层控件

