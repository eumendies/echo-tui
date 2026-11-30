## MODIFIED Requirements

### Requirement: choice surface 支持逐题用户问题
choice surface SHALL 能被 `ask_user_questions` 复用来逐题显示用户问题。问题文本 SHALL 作为 choice surface 的正文区域显示，选项 SHALL 使用现有 option label 和 description 呈现规则；fullscreen question-surface 变体 SHALL 使用 surface 正文区域显示同一问题文本，MAY 将焦点 option 的 description 投影为列表下方按宽度折行的多行预览，并在剩余高度不足时以省略号截断；SHALL NOT 改变选项或描述的语义。默认 choice card SHALL 继续把 description 放在 label 下一行。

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

#### Scenario: fullscreen surface 保留题目语义
- **WHEN** fullscreen question-surface 显示 `ask_user_questions` 当前题
- **THEN** surface SHALL 显示问题正文、选项、description、Other 和当前 tab 状态
- **THEN** surface SHALL NOT 改变选项顺序、选中状态或答案结构

#### Scenario: fullscreen 多行说明
- **WHEN** fullscreen question-surface 的焦点 option 包含长 description
- **THEN** surface SHALL 在列表下方按宽度折行显示说明
- **THEN** 超出剩余高度预算时 SHALL 以省略号截断最后可见行
