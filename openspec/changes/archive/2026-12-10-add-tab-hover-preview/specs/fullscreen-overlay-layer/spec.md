## MODIFIED Requirements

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
