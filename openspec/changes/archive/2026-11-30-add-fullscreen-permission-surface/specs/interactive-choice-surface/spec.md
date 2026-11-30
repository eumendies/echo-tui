## MODIFIED Requirements

### Requirement: 通用 choice surface
系统 SHALL 提供通用 choice surface，用于呈现需要用户显式选择的高优先级交互。choice surface SHALL 不绑定到 slash command、tool approval 或特定工具名称，并 SHALL 能被 tool approval 与用户问题选择场景复用。choice surface SHALL 默认使用统一 card 投影，并通过通用 UI 字段表达标题、正文 section、正文样式、选项 section、选项、当前键盘焦点和输入提示；fullscreen 的 `ask_user_questions` MAY 使用 `question-surface` 变体、tool approval MAY 使用 `permission-surface` 变体，两者都以全宽底部 surface 呈现同一组字段。choice surface MAY 额外携带标题来源标签（例如审批的子 Agent 名）、正文次要信息（例如审批的工作目录）、正文语法标记（例如 shell 命令）与只读阅读模式标记，这类字段 SHALL 只影响对应变体的排版与键位，SHALL NOT 改变默认 card 的可见输出；来源标签 SHALL 由调用方显式提供，渲染层 SHALL NOT 解析标题字符串来推导来源。只读阅读模式标记 SHALL 只表达"当前展示完整正文"这一模式；滚动偏移 SHALL NOT 进入 surface，而 SHALL 由视图态持有。choice surface MAY 支持单选或多选模式；多选模式下，option 级 checked 状态 SHALL 表达该选项是否已被勾选。

#### Scenario: 渲染通用 choice card
- **WHEN** 当前 render state 包含未声明 `question-surface` 或 `permission-surface` 变体的 choice surface
- **THEN** TUI SHALL 渲染 choice card 而不是 composer 或普通 select command surface
- **THEN** choice card SHALL 显示标题、选项和输入提示

#### Scenario: choice card 不绑定 tool approval
- **WHEN** 非 tool approval 的调用方需要向用户呈现一个选择问题
- **THEN** 系统 SHALL 能使用相同 choice card 表达标题、问题正文、选项、当前键盘焦点和输入提示

#### Scenario: choice card 表达多选状态
- **WHEN** 调用方以多选模式提供 choice surface
- **THEN** 系统 SHALL 能通过 option 级 checked 状态表达每个 option 是否已被勾选
- **THEN** 系统 SHALL 继续通过当前键盘焦点表达用户正在操作的 option

#### Scenario: fullscreen 审批声明 permission-surface 变体
- **WHEN** tool approval 在 fullscreen 后端声明 `permission-surface` 变体
- **THEN** 系统 SHALL 使用该变体的全宽 surface 渲染同一份标题、正文、选项与输入提示字段
- **THEN** 选项集合、顺序、默认焦点与交互语义 SHALL 与默认 card 完全一致

### Requirement: choice surface 宽度与高度裁剪不破坏边框
默认 card 形式的 choice surface SHALL 在内容被裁剪或 options 被窗口化后仍保持边框、内容行和底部提示的宽度一致。裁剪 SHALL NOT 让右边框错位或产生写满终端最后一列的自动换行。fullscreen `question-surface` 与 `permission-surface` 变体 SHALL 保持全宽背景行与右侧安全留白对齐，SHALL NOT 因内容裁剪写满终端最后一列；这两个变体不使用边框，因此不适用边框对齐断言。

#### Scenario: 裁剪后边框保持对齐
- **WHEN** 默认 card choice surface 的 message 或 options 被高度预算裁剪
- **THEN** 可见 choice surface 行 SHALL 继续遵守 safe render width
- **THEN** 可见 choice surface 的左右边框 SHALL 保持对齐
- **THEN** footer SHALL NOT 因裁剪后的 choice surface 写满最后一列而产生额外物理行

#### Scenario: question-surface 裁剪后保持安全宽度
- **WHEN** fullscreen question-surface 的选项或提示行超过可用宽度
- **THEN** surface SHALL 在安全渲染宽度内裁剪内容
- **THEN** surface 背景行 SHALL 保持对齐
- **THEN** footer SHALL NOT 产生额外物理行

#### Scenario: permission-surface 裁剪后保持安全宽度
- **WHEN** fullscreen permission-surface 的命令正文、工作目录或选项 label 超过可用宽度
- **THEN** surface SHALL 在安全渲染宽度内裁剪内容
- **THEN** surface 背景行 SHALL 保持对齐
- **THEN** footer SHALL NOT 产生额外物理行

### Requirement: choice surface 渲染内联文本输入项
choice surface SHALL 能渲染带内联文本输入能力的 option。默认 card 变体下该 option SHALL 保持普通 option 的 marker、焦点态和边框布局，并 SHALL 在 label 后呈现输入区域；fullscreen `permission-surface` 变体不使用边框，输入区域 MAY 在宽度足够时与 label 同行、宽度不足时换到下一行，但 SHALL 保持同一 option 的 marker 与焦点高亮。

#### Scenario: 输入项保留 marker 和焦点态
- **WHEN** choice surface 渲染支持内联文本输入的 option
- **THEN** 该 option SHALL 与其他 option 一样显示 marker
- **THEN** 当前键盘焦点位于该 option 时 SHALL 继续使用该变体的焦点高亮样式

#### Scenario: 输入项显示 cursor
- **WHEN** choice surface 当前键盘焦点位于支持内联文本输入的 option
- **THEN** footer layout SHALL 将 `showCursor` 设置为 true
- **THEN** footer layout SHALL 将 cursor row 和 cursor column 指向该 option 输入文本的当前位置

#### Scenario: 输入项宽度参与 surface 宽度计算
- **WHEN** choice surface 包含支持内联文本输入的 option
- **THEN** 默认 card 的宽度计算 SHALL 考虑该 option 的 label、placeholder 和当前输入文本
- **THEN** TUI SHALL 避免输入内容破坏右边框对齐

#### Scenario: permission-surface 的输入项按宽度自适应排布
- **WHEN** fullscreen permission-surface 渲染带内联文本输入的 option
- **THEN** 宽度足够时输入区域 SHALL 与 label 同行显示
- **THEN** 宽度不足时输入区域 SHALL 换到该 option 的下一行显示
- **THEN** 两种排布下光标列 SHALL 指向可见输入文本的当前位置
