## MODIFIED Requirements

### Requirement: command 列表 hit region 仅表达当前可见的语义项
通用 `select`、`/resume`、`/copy` 与 `/diff` 的 renderer SHALL 仅为实际绘制且可操作的左侧或单列列表项生成 command 语义 hit region。target SHALL 使用数据集合中的领域标识（以领域标识表达选中项的 surface）或稳定下标（候选集合稳定的 surface），配合 surface/control 种类，而不得使用屏幕坐标、窗口内相对行号或 command 名猜测。`more` 提示、标题、边框、空白行、右侧 preview/detail、被高度裁剪的条目和没有有效数据的面板 SHALL NOT 产生可执行 hit region。

#### Scenario: 窗口化列表只暴露实际可见条目
- **WHEN** `/resume`、`/copy` 或 `/diff` 因可用高度预算显示部分列表并带有 `more` 提示
- **THEN** hit map SHALL 只包含可见数据条目对应的领域标识或稳定下标
- **THEN** 鼠标命中 `more`、被裁剪条目或右侧 preview/detail SHALL NOT 改变焦点、确认会话、切换复制选择或选择 diff 文件

#### Scenario: 双栏列表只命中左侧列表列
- **WHEN** `/resume`、`/copy` 或 `/diff` 以双栏布局显示
- **THEN** 每个列表 target 的列范围 SHALL 限制在左侧列表内容区域
- **THEN** 点击右侧 preview/detail 文本 SHALL NOT 被路由为列表操作

#### Scenario: 实体集合刷新后 target 不指向错误实体
- **WHEN** 列表在两次鼠标报告之间因删除或刷新而改变
- **THEN** 使用领域标识的 target SHALL NOT 命中位置相同但身份不同的实体
- **THEN** 目标实体已不存在时，系统 SHALL 忽略该次命中
