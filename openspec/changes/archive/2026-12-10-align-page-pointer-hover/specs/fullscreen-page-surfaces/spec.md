## MODIFIED Requirements

### Requirement: 页面内的指针与焦点语言
页面内的列表行 SHALL 使用 footer 相对行坐标发布可点区域，且 SHALL 只覆盖当前可见的语义项；页面内的可滚区域 SHALL 限定在该页面声明的列区间。页面 SHALL 复用共享 focus 语言：`▌` 表达当前焦点项，`selectionBackground` 与高亮文本表达当前焦点行。

页面内列表行的可点区域 SHALL 声明 hover 高亮语义：hover SHALL 只改变被悬停行的视觉表现并请求一次重绘，SHALL NOT 派发处理器、修改选中项、加载或刷新预览、重置滚动偏移，也 SHALL NOT 写入 command session 或任何持久化状态。被悬停的非选中行 SHALL 使用与 status line 浮层同源的轻微底色；当前选中行 SHALL 保持焦点条与 `selectionBackground`，选中视觉 SHALL 优先于 hover 视觉。

页面列表行的左键点击 SHALL 分两级：首次点击一个当前未选中的可见项 SHALL 只把它设为当前选中项，并按该页面既有规则把焦点交给列表、刷新预览或详情、重置内容偏移，SHALL NOT 执行该页面的提交动作；再次点击当前已选中项 SHALL 执行该页面定义的提交动作。页面未定义提交动作时，第二级点击 SHALL 保持幂等，SHALL NOT 关闭页面或产生业务副作用。两级判定 SHALL 以「命中项是否已是当前选中项」为准，SHALL NOT 依赖点击次数计数或时间窗口。

页面的可选中列表列 SHALL 在列区间内发布滚轮区域：页面列表没有独立的视觉偏移，因此滚轮 SHALL 与方向键走同一条路径逐项移动当前项、把焦点交给该列表并按页面规则刷新预览或详情，SHALL NOT 执行提交动作、SHALL NOT 改变勾选集合；到达边界时 SHALL 保持选中项、焦点、偏移与预览请求不变。右栏预览/详情各自的滚轮区域 SHALL 只滚动自身内容。列表列与右栏的滚轮区域 SHALL NOT 重叠。

#### Scenario: hover 只高亮
- **WHEN** 用户把鼠标移到页面列表中一个可见项上
- **THEN** 系统 SHALL 只记录该行的 hover 身份并请求一次重绘
- **THEN** 系统 SHALL NOT 修改选中项、预览内容、滚动偏移或 command session 状态

#### Scenario: 首次点击只选中
- **WHEN** 用户左键点击页面列表中一个当前未选中的可见项
- **THEN** 系统 SHALL 把该页面列表设为焦点并选中该项，按页面规则刷新预览或详情
- **THEN** 系统 SHALL NOT 执行该页面的提交动作

#### Scenario: 再次点击提交
- **WHEN** 用户左键点击页面列表中当前已选中的可见项
- **THEN** 系统 SHALL 执行该页面定义的提交动作

#### Scenario: 未定义提交动作时第二级保持幂等
- **WHEN** 页面没有定义提交动作，用户连续点击同一可见项
- **THEN** 系统 SHALL 保持该项选中与焦点不变
- **THEN** 系统 SHALL NOT 关闭页面或写入业务状态

#### Scenario: 选中视觉优先
- **WHEN** 指针停在当前选中的列表行上
- **THEN** 该行 SHALL 保持焦点条与 `selectionBackground`
- **THEN** 系统 SHALL NOT 用 hover 底色覆盖选中样式

#### Scenario: 列表列滚轮移动当前项
- **WHEN** 用户在页面列表列区间滚动
- **THEN** 系统 SHALL 按方向逐项移动当前选中项，列表窗口随选中项平移
- **THEN** 系统 SHALL NOT 执行该页面的提交动作，也 SHALL NOT 改变勾选集合

#### Scenario: 右栏滚轮不移动当前项
- **WHEN** 用户在页面的预览/详情列区间滚动
- **THEN** 系统 SHALL 只滚动该栏内容并取得该栏焦点
- **THEN** 当前选中项 SHALL 保持不变

#### Scenario: 页面装饰行不可命中
- **WHEN** 用户左键点击页面列表中的栏头、空行、溢出提示或未显示的项
- **THEN** 系统 SHALL NOT 命中任何语义项
- **THEN** 选中项、预览与滚动偏移 SHALL 保持不变

#### Scenario: 滚轮只作用于声明区域
- **WHEN** 用户在页面声明的可滚列区间使用滚轮
- **THEN** 系统 SHALL 滚动该区域的内容
- **THEN** 系统 SHALL NOT 因滚轮改变页面的选中项或焦点，除非该 surface 明确如此声明
