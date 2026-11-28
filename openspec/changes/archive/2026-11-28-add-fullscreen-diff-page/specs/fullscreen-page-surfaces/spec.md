## MODIFIED Requirements

### Requirement: 页面预算与滚动上界同源
页面的主体高度 SHALL 由终端行数减去页面固定外壳行数得到。视图端口计算滚动上界与一屏行数时 SHALL 使用与当前呈现方式相同的主体高度与相同的「内容 → 可见行」推导；command handler SHALL NOT 读取终端行列数或自行计算上界。终端尺寸变化后 SHALL 用同一份推导重新钳制偏移。同屏呈现多个列表的页面（例如 `/usage` 的日期栏与模型栏）SHALL 为每一栏给出各自的上界与一屏行数，栏位 SHALL 从 surface 声明的活动项推导，且两栏 SHALL 来自同一份主体高度推导。同一页面内主体区块高度不同时（例如 `/copy` 的列表栏与预览栏），两处高度 SHALL 由同一份页面行号常量推导，滚动上界 SHALL 使用较矮区块对应的行数。同一页面内视图模式改变可见行数时（例如 `/diff` 的 unified 与 split），滚动上界 SHALL 使用当前视图模式下的同一份行投影推导。

#### Scenario: 分页滚动不越过末行
- **WHEN** 用户在页面内容区连续按 PageDown
- **THEN** 最后一屏 SHALL 停在内容末行
- **THEN** 系统 SHALL NOT 出现整屏空白或越界偏移

#### Scenario: 高度变化后重新钳制
- **WHEN** 终端行数变化导致页面主体高度改变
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

### Requirement: 页面外壳不渲染页眉
fullscreen 整屏页面的外壳 SHALL NOT 渲染页眉行：页面首行 SHALL 是页面标题，SHALL NOT 出现产品名行、命令面包屑或标题之前的空行。省下的行 SHALL 全部还给页面主体。该规则对全部已迁移页面一致适用，无限定某个 surface；inline 面板的标题框与状态行不受本规则影响。

#### Scenario: 页面首行即标题
- **WHEN** 任一已迁移 surface 以整屏页面呈现
- **THEN** 第一行 SHALL 显示该页面的标题
- **THEN** 页面 SHALL NOT 出现产品名、命令面包屑或前置空行

#### Scenario: 省下的行交给主体
- **WHEN** 页面的主体高度由其行号推导
- **THEN** 主体高度 SHALL 比带页眉的版式多出页眉与其前后空行占用的行数
- **THEN** 滚动上界 SHALL 按新的主体高度重新推导，不保留带页眉时的预算

#### Scenario: 不同页面共用同一外壳
- **WHEN** 检查 `/resume`、删除确认、`@` 文件选择器、`/usage`、`/copy` 与 `/diff` 页面
- **THEN** 六者 SHALL 都在首行显示标题，且都不含页眉
- **THEN** 各页面的页边距与分栏规则 SHALL 不受本规则影响
