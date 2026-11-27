## ADDED Requirements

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
- **WHEN** 检查 `/resume`、删除确认与 `@` 文件选择器页面
- **THEN** 三者 SHALL 都在首行显示标题，且都不含页眉
- **THEN** 各页面的页边距与分栏规则 SHALL 不受本规则影响
