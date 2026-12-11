## MODIFIED Requirements

### Requirement: context usage 详情 surface
系统 SHALL 使用只读 command surface 展示 context usage 详情。inline 后端 SHALL 采用 demo 风格的终端卡片、窗口占用 gauge、顶层分类 composition bar、颜色 swatch 和层级分类明细；fullscreen 后端 SHALL 使用 `fullscreen-context-surface` 定义的全宽贴底 footer surface，SHALL NOT 使用居中卡片或整屏 page。两种呈现 SHALL 都可通过任意非中断键关闭，SHALL NOT 修改 transcript records。

#### Scenario: 详情 surface 展示层级分类元素
- **WHEN** `/context` 打开详情 surface
- **THEN** surface SHALL 显示 context usage 标题；inline 使用卡片标题，fullscreen 使用 `/context` 标题
- **AND** surface SHALL 显示整体窗口占用 gauge
- **AND** surface SHALL 显示由 System prompt、Tools、Messages、Reasoning 非零顶层分类组成的 composition bar
- **AND** composition bar 的分类 token 总和 SHALL 等于 used tokens
- **AND** surface SHALL 显示每个非零顶层分类的颜色 swatch、token 数和占 used tokens 百分比
- **AND** surface SHALL 使用缩进或树形连接符将非零 Memory 与 Skills 显示为 System prompt 子项
- **AND** Memory 与 Skills SHALL NOT 在 composition bar 中作为独立顶层区段重复展示
- **AND** Memory 与 Skills 子项 SHALL 显示 token 数且 SHALL NOT 显示可与父项相加的全局百分比

#### Scenario: 用户关闭 context surface
- **WHEN** context usage 详情 surface 正在显示
- **AND** 用户按下关闭键或任意非中断键
- **THEN** 系统 SHALL 关闭该 surface 并回到普通 composer footer
- **AND** 系统 SHALL NOT 修改 transcript records

#### Scenario: 小终端下保持 footer 布局安全
- **WHEN** context usage 详情 surface 在较小 terminal rows 或 columns 下渲染
- **THEN** surface SHALL 遵循 footer 的安全宽度和最大行数约束
- **AND** surface SHALL NOT 因写满最后一列触发额外自动换行
- **AND** inline card SHALL 在需要裁剪分类明细时先省略 Memory 与 Skills 子项，再省略 usage 总览或顶层分类信息
- **AND** fullscreen surface SHALL 按 `fullscreen-context-surface` 的裁剪顺序保留用量总览与顶层分类
