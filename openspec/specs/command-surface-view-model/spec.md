# command-surface-view-model Specification

## Purpose
TBD - created by archiving change refactor-command-surface-model. Update Purpose after archive.
## Requirements
### Requirement: command surface 只表达领域事实、领域选中与可用动作
系统 SHALL 让 command handler 产出的 surface 只承载领域事实、领域选中标识、可用动作与状态反馈。surface SHALL NOT 承载行号、列号、行宽、行数预算、折行结果、滚动偏移或已排版的可见行。surface MAY 承载受控自由文本块（`info` 的说明正文、`confirm` 的确认正文），因为其内容本身就是领域事实而非布局结果。

#### Scenario: surface 携带领域数据而非行投影
- **WHEN** 任一 command handler 为当前 session 构造 surface
- **THEN** surface SHALL 包含该命令的领域实体集合、当前选中标识和可用动作
- **THEN** surface SHALL NOT 包含以「一行三列」「可聚焦行」为前提构造的中间投影
- **THEN** surface SHALL NOT 包含滚动偏移、可见窗口起点或高度预算

#### Scenario: renderer 决定呈现形态
- **WHEN** 同一 surface 需要在宽终端、窄终端或未来的另一种布局中渲染
- **THEN** renderer SHALL 从同一份 surface 自行决定列表、卡片、分栏或堆叠形态
- **THEN** command handler SHALL NOT 因呈现形态差异被要求产出不同的 surface 字段

### Requirement: 选中标识使用领域 id 而非布局下标
存在分组、动态过滤、多层 section 或实体可被删除的 surface SHALL 使用领域 id 表达当前选中项。候选数组稳定且无分组的简单列表 MAY 继续使用下标。无论采用哪种形式，选中标识 SHALL 在实体集合刷新后仍指向同一实体，或明确回落到已定义的边界值。

#### Scenario: 分组列表使用领域 id
- **WHEN** `/memory`、`/agents`、`/mcp`、`/hooks` 或 `/tasks` 刷新其条目集合
- **THEN** surface SHALL 使用领域 id 表达当前选中项
- **THEN** 条目增删或过滤后，选中标识 SHALL 继续指向同一实体，或在实体消失时回落到已定义边界
- **THEN** 系统 SHALL NOT 因条目位置变化而把焦点移到相邻实体

#### Scenario: 双栏实体列表使用领域 id
- **WHEN** `/resume`、`/copy`、`/diff` 或 `@` 文件选择器刷新其实体集合
- **THEN** surface SHALL 使用领域 id 表达当前选中项
- **THEN** 删除会话、重新读取 diff 或刷新目录后，选中标识 SHALL NOT 指向位置相同但身份不同的实体

#### Scenario: 稳定简单列表保留下标
- **WHEN** surface 的候选数组在一次 session 内稳定且不存在分组或过滤
- **THEN** surface MAY 继续使用数值下标表达选中项
- **THEN** 系统 SHALL NOT 为纯形式统一而增加 id 映射层

### Requirement: 条目模型不预设行列布局
surface 的条目 SHALL 以主文本、次要说明、结构化状态和结构化短标记表达信息。系统 SHALL NOT 使用「标签 / 右侧值 / 右侧补充说明」这类隐含固定列位置的字段组合作为条目协议。

#### Scenario: 条目可投影为列表行或卡片
- **WHEN** renderer 把同一条目投影为单行列表项或独立卡片
- **THEN** 条目字段 SHALL 足以支撑两种投影，且不需要 handler 提供额外布局字段
- **THEN** 状态的可见表达（圆点、徽标、文字标签或颜色）SHALL 由 renderer 选择

#### Scenario: 状态语义不依赖颜色
- **WHEN** 条目带有启停、异常、只读等状态
- **THEN** surface SHALL 以结构化状态值表达该语义
- **THEN** 终端不支持颜色时，renderer SHALL 仍能以文本标签表达同一状态

### Requirement: 动作与条目分离
管理动作 SHALL 作为独立于条目的动作集合表达，并声明启用状态、语气、是否需要二次确认。条目列表 SHALL NOT 依赖混合在条目数组中的动作行来提供操作入口。

#### Scenario: 动作以独立集合表达
- **WHEN** `/memory`、`/mcp`、`/agents`、`/hooks` 在任一层级提供新增、编辑、删除、返回等动作
- **THEN** surface SHALL 通过动作集合声明这些动作及其启用状态
- **THEN** 动作被激活时 SHALL 执行对应领域操作
- **THEN** 空列表 SHALL 仍可通过动作集合提供新增入口

#### Scenario: 不可用动作保留可见性
- **WHEN** 某动作因目标文件缺失、状态不允许或权限限制而不可执行
- **THEN** surface SHALL 以 `enabled=false` 表达该动作
- **THEN** renderer SHALL 决定是否仍渲染该动作及其不可用原因
- **THEN** handler SHALL NOT 通过从集合中移除该动作来表达不可用

### Requirement: 视图布局变更不得要求修改 command handler
系统 SHALL 保证「新增或替换 command surface 的呈现布局」不需要修改 `src/commands/` 下的任何模块。`src/commands/` SHALL NOT 依赖 `src/render/` 的模块。

#### Scenario: 新增一种视图布局
- **WHEN** 开发者新增一种 command surface 呈现布局或替换现有布局
- **THEN** 改动 SHALL 集中在 render 层
- **THEN** `src/commands/` 下的改动文件数 SHALL 为 0

#### Scenario: command 层不依赖 render 层
- **WHEN** 开发者检查 `src/commands/` 下任意模块的 import
- **THEN** 该目录 SHALL NOT 出现对 `src/render/` 任意模块的引用
- **THEN** 需要尺寸或滚动能力的 handler SHALL 通过 `CommandHost` 的受控端口表达意图

### Requirement: 改造前后终端输出逐字节一致
系统 SHALL 为全部 command surface 建立渲染基线快照，覆盖多种终端宽度。除明确声明的行为变化外，surface 模型、选中标识、滚动归属与提示生成的迁移 SHALL NOT 改变渲染输出。

#### Scenario: 基线快照覆盖全部 surface
- **WHEN** 开发者运行测试套件
- **THEN** 测试 SHALL 校验全部 command surface kind 在至少三种终端宽度下的渲染行输出
- **THEN** 快照 SHALL 固定 theme、渲染偏好与领域 fixture，不依赖时钟、随机数或文件系统

#### Scenario: 迁移批次以基线证明行为不变
- **WHEN** 某一迁移批次合入
- **THEN** 该批次 SHALL 使基线快照保持一致，或显式记录并解释差异
- **THEN** 未解释的快照差异 SHALL 阻止合入

