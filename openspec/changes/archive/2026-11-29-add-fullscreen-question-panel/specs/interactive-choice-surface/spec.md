## MODIFIED Requirements

### Requirement: 通用 choice surface
系统 SHALL 提供通用 choice surface，用于呈现需要用户显式选择的高优先级交互。choice surface SHALL 不绑定到 slash command、tool approval 或特定工具名称，并 SHALL 能被 tool approval 与用户问题选择场景复用。choice surface SHALL 默认使用统一 card 投影，并通过通用 UI 字段表达标题、正文 section、正文样式、选项 section、选项、当前键盘焦点和输入提示；fullscreen 的 `ask_user_questions` MAY 使用 `question-panel` 变体，以全宽底部面板呈现同一组字段。choice surface MAY 支持单选或多选模式；多选模式下，option 级 checked 状态 SHALL 表达该选项是否已被勾选。

#### Scenario: 渲染通用 choice card
- **WHEN** 当前 render state 包含未声明 `question-panel` 变体的 choice surface
- **THEN** TUI SHALL 渲染 choice card 而不是 composer 或普通 select command surface
- **THEN** choice card SHALL 显示标题、选项和输入提示

#### Scenario: choice card 不绑定 tool approval
- **WHEN** 非 tool approval 的调用方需要向用户呈现一个选择问题
- **THEN** 系统 SHALL 能使用相同 choice card 表达标题、问题正文、选项、当前键盘焦点和输入提示

#### Scenario: choice card 表达多选状态
- **WHEN** 调用方以多选模式提供 choice surface
- **THEN** 系统 SHALL 能通过 option 级 checked 状态表达每个 option 是否已被勾选
- **THEN** 系统 SHALL 继续通过当前键盘焦点表达用户正在操作的 option

### Requirement: choice surface 宽度与高度裁剪不破坏边框
默认 card 形式的 choice surface SHALL 在内容被裁剪或 options 被窗口化后仍保持边框、内容行和底部提示的宽度一致。裁剪 SHALL NOT 让右边框错位或产生写满终端最后一列的自动换行。fullscreen question-panel 变体 SHALL 保持全宽背景行与右侧安全留白对齐，SHALL NOT 因内容裁剪写满终端最后一列；该变体不使用边框，因此不适用边框对齐断言。

#### Scenario: 裁剪后边框保持对齐
- **WHEN** 默认 card choice surface 的 message 或 options 被高度预算裁剪
- **THEN** 可见 choice surface 行 SHALL 继续遵守 safe render width
- **THEN** 可见 choice surface 的左右边框 SHALL 保持对齐
- **THEN** footer SHALL NOT 因裁剪后的 choice surface 写满最后一列而产生额外物理行

#### Scenario: question-panel 裁剪后保持安全宽度
- **WHEN** fullscreen question-panel 的选项或提示行超过可用宽度
- **THEN** 面板 SHALL 在安全渲染宽度内裁剪内容
- **THEN** 面板背景行 SHALL 保持对齐
- **THEN** footer SHALL NOT 产生额外物理行

### Requirement: choice surface 支持逐题用户问题
choice surface SHALL 能被 `ask_user_questions` 复用来逐题显示用户问题。问题文本 SHALL 作为 choice surface 的正文区域显示，选项 SHALL 使用现有 option label 和 description 呈现规则；fullscreen question-panel 变体 SHALL 使用面板正文区域显示同一问题文本，MAY 将焦点 option 的 description 投影为列表下方单行预览；SHALL NOT 改变选项或描述的语义。默认 choice card SHALL 继续把 description 放在 label 下一行。

#### Scenario: 显示 ask_user_questions 当前题
- **WHEN** `ask_user_questions` 请求正在等待用户回答某一道题
- **THEN** choice surface SHALL 显示当前题的问题文本
- **THEN** choice surface SHALL 显示当前题的选项
- **THEN** 如果 option 包含 description，description SHALL 继续显示在 label 下一行并使用弱化样式

#### Scenario: 多题显示进度
- **WHEN** `ask_user_questions` 请求包含多道问题
- **THEN** choice surface SHALL 显示当前题序号和总题数，或以等价方式让用户知道当前正在回答哪一道题

#### Scenario: 用户问题输入提示
- **WHEN** choice surface 用于 `ask_user_questions`
- **THEN** 输入提示 SHALL 说明 Enter 确认、Up/Down 选择、Esc 取消

#### Scenario: fullscreen 面板保留题目语义
- **WHEN** fullscreen question-panel 显示 `ask_user_questions` 当前题
- **THEN** 面板 SHALL 显示问题正文、选项、description、Other 和当前 tab 状态
- **THEN** 面板 SHALL NOT 改变选项顺序、选中状态或答案结构
