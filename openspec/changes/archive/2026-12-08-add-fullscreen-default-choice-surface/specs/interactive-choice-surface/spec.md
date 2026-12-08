## MODIFIED Requirements

### Requirement: 通用 choice surface
系统 SHALL 提供通用 choice surface，用于呈现需要用户显式选择的高优先级交互。choice surface SHALL 不绑定到 slash command、tool approval 或特定工具名称，并 SHALL 能被 tool approval 与用户问题选择场景复用。choice surface SHALL 以统一字段投影呈现，并通过通用 UI 字段表达标题、正文 section、正文样式、选项 section、选项、当前键盘焦点和输入提示；呈现形态 SHALL 由渲染后端决定：inline 后端 SHALL 使用统一 card 投影，fullscreen 后端 SHALL 使用全宽底部 surface 投影，其中 `ask_user_questions` MAY 使用 `question-surface` 变体、tool approval MAY 使用 `permission-surface` 变体，其余 choice SHALL 使用默认全宽 surface。choice surface MAY 额外携带标题来源标签（例如审批的子 Agent 名）、正文次要信息（例如审批的工作目录）、正文语法标记（例如 shell 命令）与只读阅读模式标记，这类字段 SHALL 只影响对应后端的排版与键位，SHALL NOT 改变 inline 默认 card 的可见输出；来源标签 SHALL 由调用方显式提供，渲染层 SHALL NOT 解析标题字符串来推导来源。只读阅读模式标记 SHALL 只表达"当前展示完整正文"这一模式；滚动偏移 SHALL NOT 进入 surface，而 SHALL 由视图态持有。choice surface MAY 支持单选或多选模式；多选模式下，option 级 checked 状态 SHALL 表达该选项是否已被勾选。

#### Scenario: inline 渲染通用 choice card
- **WHEN** inline 后端收到未声明 `question-surface` 或 `permission-surface` 变体的 choice surface
- **THEN** TUI SHALL 渲染 choice card 而不是 composer 或普通 select command surface
- **THEN** choice card SHALL 显示标题、选项和输入提示

#### Scenario: fullscreen 渲染默认全宽 surface
- **WHEN** fullscreen 后端收到未声明 `question-surface` 或 `permission-surface` 变体的 choice surface
- **THEN** TUI SHALL 渲染全宽贴底 surface，而不是 choice card
- **THEN** surface SHALL 显示标题、正文、选项、当前键盘焦点和输入提示

#### Scenario: choice surface 不绑定 tool approval
- **WHEN** 非 tool approval 的调用方需要向用户呈现一个选择问题
- **THEN** 系统 SHALL 能用同一份 choice surface 在 inline 后端表达为 choice card、在 fullscreen 后端表达为全宽 surface
- **THEN** 调用方 SHALL NOT 需要声明渲染后端或指定 surface 形态

#### Scenario: choice surface 表达多选状态
- **WHEN** 调用方以多选模式提供 choice surface
- **THEN** inline 与 fullscreen 后端 SHALL 都能通过 option 级 checked 状态表达每个 option 是否已被勾选
- **THEN** 系统 SHALL 继续通过当前键盘焦点表达用户正在操作的 option

#### Scenario: fullscreen 审批声明 permission-surface 变体
- **WHEN** tool approval 在 fullscreen 后端声明 `permission-surface` 变体
- **THEN** 系统 SHALL 使用该变体的全宽 surface 渲染同一份标题、正文、选项与输入提示字段
- **THEN** 选项集合、顺序、默认焦点与交互语义 SHALL 与默认全宽 surface 完全一致

### Requirement: choice surface 视觉层级
choice surface SHALL 使用比普通 select command surface 更显眼的呈现：inline 后端 SHALL 使用带边框的 card 布局，fullscreen 后端 SHALL 使用全宽贴底 surface 布局。两种形态 SHALL 都支持可配置的正文 section 标题、正文文本样式和选项 section 标题，以便 tool approval 和用户问题复用同一套视觉结构。两种形态的颜色、焦点条、active 背景和 marker SHALL 遵循共享 footer command surface UI 语言；当前键盘焦点项 SHALL 使用 `▌` 焦点条、active 背景和 cyan 高亮文本。choice surface MAY 继续使用 `●/○` 作为自身选项 marker；在多选模式中 marker SHALL 表达对应 option 的 checked 状态。在调用方提供单选 option 的显式 selected 状态时，单选 marker SHALL 表达 selected 状态并独立于键盘焦点；未提供显式 selected 状态的既有单选调用方 SHALL 保持焦点项为当前单选答案的呈现行为。

#### Scenario: inline choice surface 使用显眼容器
- **WHEN** inline 后端渲染 choice surface
- **THEN** TUI SHALL 使用边框或等价视觉容器区分 choice surface 与普通 footer 内容
- **THEN** TUI SHALL 在容器内为正文和选项区域保留可见分区

#### Scenario: fullscreen 默认 surface 使用全宽容器
- **WHEN** fullscreen 后端渲染默认 choice surface
- **THEN** TUI SHALL 使用整行主题底色与左右 gutter 形成全宽容器
- **THEN** TUI SHALL NOT 绘制圆角边框或分区线
- **THEN** 焦点行 SHALL 使用 selectionBackground 铺满内区

#### Scenario: 焦点项突出显示
- **WHEN** choice surface 存在当前键盘焦点项
- **THEN** TUI SHALL 使用 `▌` 焦点条、强调色、背景或等价高亮方式突出当前焦点项 label
- **THEN** 未获得键盘焦点的项 SHALL 不使用同等级高亮

#### Scenario: 兼容单选 marker 表达当前焦点答案
- **WHEN** choice surface 处于单选模式或未显式声明选择模式
- **AND** 调用方未提供 option 的显式 selected 状态
- **AND** choice surface 存在当前键盘焦点项
- **THEN** TUI MAY 使用 `●` marker 表达当前焦点项
- **THEN** 非焦点项 MAY 使用 `○` marker 表达未选中项

#### Scenario: 单选 marker 与焦点独立
- **WHEN** choice surface 的单选 option 提供显式 selected 状态
- **AND** 已选 option 与当前键盘焦点不是同一项
- **THEN** 已选 option SHALL 使用 `●` 或等价 marker 表达已选择
- **THEN** 当前键盘焦点项 SHALL 使用焦点条和 active 背景表达可操作位置
- **THEN** 当前键盘焦点移动 SHALL NOT 单独改变任何 option 的 selected marker

#### Scenario: 多选 marker 表达 checked 状态
- **WHEN** choice surface 处于多选模式
- **THEN** checked option SHALL 使用 `●`、`[x]` 或等价 marker 表达已勾选
- **THEN** unchecked option SHALL 使用 `○`、`[ ]` 或等价 marker 表达未勾选
- **THEN** 当前键盘焦点 SHALL 独立于 checked 状态显示
