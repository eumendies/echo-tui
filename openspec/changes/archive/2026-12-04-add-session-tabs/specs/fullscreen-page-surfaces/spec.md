## MODIFIED Requirements

### Requirement: 整屏页面占满整帧
fullscreen 后端 SHALL 支持 command surface 以整屏页面呈现：标签栏可见时，页面 SHALL 占据第 2 行至末行；仅当只有一个标签且标签栏因终端过小而省略时，页面 SHALL 占据全部行。页面呈现时系统 SHALL NOT 在同屏保留会话窗口、composer、status line 或 footer 首行槽位。页面逐行内容 SHALL 遵守安全渲染宽度，帧长 SHALL 恒等于终端行数。页面关闭后 SHALL 恢复打开前的会话窗口、footer、视口位置与标签栏状态。

#### Scenario: 打开页面
- **WHEN** 一个已迁移的 surface 在 fullscreen 后端打开且标签栏可见
- **THEN** 页面 SHALL 从屏幕第 2 行开始显示，直到末行
- **THEN** 系统 SHALL NOT 渲染会话窗口、输入框、状态行与「回到底部」控件
- **THEN** 帧长 SHALL 仍恰好等于终端行数

#### Scenario: 单标签且标签栏省略时占满全屏
- **WHEN** 只有一个标签且终端高度过小使标签栏被省略，一个已迁移的 surface 打开
- **THEN** 页面 SHALL 占据全部行
- **THEN** 帧长 SHALL 仍恰好等于终端行数

#### Scenario: 页面关闭后恢复
- **WHEN** 用户从页面退出
- **THEN** 会话窗口、footer 与标签栏 SHALL 恢复为打开前的内容
- **THEN** 系统 SHALL NOT 丢失行缓冲中的已提交行

#### Scenario: 页面态不发布会话窗口区域
- **WHEN** 页面正在显示
- **THEN** 系统 SHALL NOT 发布会话窗口的选区区域与视口滚轮区域
- **THEN** 页面自己的可点与可滚区域 SHALL 继续按 footer 相对行发布，由整帧层加上标签栏偏移
- **THEN** 页面区域 SHALL NOT 覆盖标签栏

### Requirement: 页面预算与滚动上界同源
页面的主体高度 SHALL 由终端行数减去标签栏占用行数与页面固定外壳行数得到；标签栏可见时 SHALL 扣减 1 行，标签栏省略时 SHALL NOT 扣减。视图端口计算滚动上界与一屏行数时 SHALL 使用与当前呈现方式相同的主体高度与相同的「内容 → 可见行」推导；command handler SHALL NOT 读取终端行列数或自行计算上界。终端尺寸变化后 SHALL 用同一份推导重新钳制偏移。同屏呈现多个列表的页面（例如 `/usage` 的日期栏与模型栏）SHALL 为每一栏给出各自的上界与一屏行数，栏位 SHALL 从 surface 声明的活动项推导，且两栏 SHALL 来自同一份主体高度推导。同一页面内主体区块高度不同时（例如 `/copy` 的列表栏与预览栏），两处高度 SHALL 由同一份页面行号常量推导，滚动上界 SHALL 使用较矮区块对应的行数。同一页面内视图模式改变可见行数时（例如 `/diff` 的 unified 与 split），滚动上界 SHALL 使用当前视图模式下的同一份行投影推导。

#### Scenario: 标签栏占用后主体预算
- **WHEN** fullscreen 页面打开且标签栏可见
- **THEN** 页面主体高度 SHALL 比无标签栏时少 1 行
- **THEN** 滚动上界与一屏行数 SHALL 使用该主体高度

#### Scenario: 分页滚动不越过末行
- **WHEN** 用户在页面内容区连续按 PageDown
- **THEN** 最后一屏 SHALL 停在内容末行
- **THEN** 系统 SHALL NOT 出现整屏空白或越界偏移

#### Scenario: 高度变化后重新钳制
- **WHEN** 终端行数变化导致页面主体高度或标签栏可见性改变
- **THEN** 视图端口 SHALL 按新的主体高度重新计算上界
- **THEN** 当前偏移 SHALL 被钳制到新上界内

#### Scenario: 多栏页面的栏位预算
- **WHEN** 页面同屏呈现两栏且两栏主体高度不同
- **THEN** 视图端口 SHALL 按 surface 声明的活动栏返回该栏的上界与一屏行数
- **THEN** 两栏 SHALL NOT 各自维护一份主体高度

#### Scenario: 单页内列表与预览高度不同
- **WHEN** 页面左栏列表与右栏预览的可用行数不同（例如 `/copy`）
- **THEN** 两处高度 SHALL 由同一份页面行号推导
- **THEN** 可滚动区块 SHALL 使用自身可用行数作为滚动上界的分母

#### Scenario: 视图模式改变详情行数
- **WHEN** 页面详情在 unified 与 split 之间切换导致物理行数变化（例如 `/diff`）
- **THEN** 视图端口 SHALL 按新模式的同一份投影重新计算上界
- **THEN** 当前偏移 SHALL 被钳制到新上界内

## ADDED Requirements

### Requirement: 页面可用行数扣除标签栏
fullscreen 后端 SHALL 在把可用行数交给页面渲染器与视图端口之前扣除标签栏占用行数：标签栏可见时页面可用行数 SHALL 为 `rows - 1`，标签栏省略时 SHALL 为 `rows`。存在多个标签时标签栏 SHALL 始终可见，因此页面可用行数 SHALL 始终为 `rows - 1`；只有仅有一个标签且标签栏被省略时，页面可用行数才 SHALL 为 `rows`。页面渲染器 SHALL 把收到的可用行数当作自己的整帧行数，页面内部的行号、外壳行数、主体高度、一屏行数与滚动上界 SHALL 全部基于该可用行数推导；视图端口 SHALL 使用同一份扣除后的可用行数，SHALL NOT 再从终端原始行数自行扣除一次。页面类 capability 中关于「终端全部行数」「整屏行数」「终端行数」的表述，在标签栏可见时 SHALL 解释为「标签栏以下的全部行数」；标签栏省略时 SHALL 仍等于终端全部行数。command handler 与 surface 数据 SHALL NOT 感知标签栏占用的行数。页面自己的可点与可滚区域 SHALL 继续使用 footer 相对行发布，由整帧层加上标签栏偏移，SHALL NOT 覆盖标签栏。

#### Scenario: 标签栏可见时的页面可用行数
- **WHEN** 标签栏可见且终端总行数为 24
- **THEN** 页面渲染器与视图端口收到的可用行数 SHALL 为 23
- **THEN** 页面内部的固定行号与主体高度 SHALL 基于 23 推导

#### Scenario: 标签栏省略时恢复全屏
- **WHEN** 只有一个标签、终端过小使标签栏被省略，且终端总行数为 10
- **THEN** 页面渲染器与视图端口收到的可用行数 SHALL 为 10
- **THEN** 页面内部布局 SHALL 与没有标签栏时一致

#### Scenario: 多标签时标签栏始终可见
- **WHEN** 存在多个标签且终端高度很小
- **THEN** 标签栏 SHALL 继续占据首行
- **THEN** 页面渲染器与视图端口收到的可用行数 SHALL 为 `rows - 1`

#### Scenario: 视图端口不重复扣除
- **WHEN** 页面打开且标签栏可见
- **THEN** 视图端口 SHALL 使用整帧层传入的扣除后可用行数
- **THEN** 系统 SHALL NOT 在视图端口再扣除一次标签栏行

#### Scenario: 页面区域不覆盖标签栏
- **WHEN** 页面发布自己的可点或可滚区域
- **THEN** 区域的行号 SHALL 相对于页面自身坐标系
- **THEN** 整帧层 SHALL 在合成时加上标签栏偏移，页面区域 SHALL NOT 落在标签栏行

#### Scenario: handler 与 surface 不感知标签栏
- **WHEN** 同一个 command handler 分别在标签栏可见与省略时渲染同一份 surface
- **THEN** handler 与 surface 数据 SHALL 保持不变
- **THEN** 差异 SHALL 只来自整帧层传入的可用行数
