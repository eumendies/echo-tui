# fullscreen-user-question-surface Specification

## Purpose
定义 fullscreen 后端 `ask_user_questions` 的全宽底部 surface：tab、问题正文、选项 label、焦点说明单行预览、Other 光标、高度预算、transcript 鼠标回看与 modal 不阻断视口滚轮的契约。
## Requirements
### Requirement: Fullscreen 用户问题全宽 surface
fullscreen 后端 SHALL 将 `ask_user_questions` 的题目页和提交页投影为全宽底部 question surface，而不是默认边框 choice card。surface SHALL 以一行空白作为顶部 padding，不再显示 `Agent 提问` 标题；当前题上下文由 tab strip 表达。surface SHALL 显示问题正文、选项 label、焦点说明预览、Other 内联输入和键位提示；surface SHALL 使用当前主题的焦点条、选中背景与全宽内容底色。surface SHALL 保持 transcript 可见，SHALL NOT 占满整屏或成为遮挡型 overlay。inline 后端的用户问题 SHALL 继续使用现有 choice card。

#### Scenario: fullscreen 题目页使用全宽 surface
- **WHEN** fullscreen 后端显示 `ask_user_questions` 的普通题目页
- **THEN** TUI SHALL 渲染全宽 question surface
- **THEN** surface SHALL NOT 渲染默认 choice card 的圆角边框和分区标题
- **THEN** surface SHALL 显示当前题正文、选项、Other 输入和操作提示

#### Scenario: surface 不遮挡 transcript
- **WHEN** fullscreen question surface 活跃
- **THEN** surface 上方 SHALL 继续显示会话窗口
- **THEN** 系统 SHALL NOT 使用整屏页面或遮挡型 overlay 替换会话窗口

#### Scenario: inline 保持 choice card
- **WHEN** inline 后端显示同一份用户问题 surface
- **THEN** TUI SHALL 继续使用现有 choice card
- **THEN** surface variant SHALL NOT 改变 inline 的可见输出和键盘语义

### Requirement: surface 高度与 transcript 保底
question surface 高度 SHALL 由内容决定，并 SHALL 受终端行数和 `MIN_TRANSCRIPT_ROWS` 约束。surface SHALL NOT 因内容过长无限增长；超出预算时 SHALL 优先保留当前焦点选项、Other 输入光标、tab 上下文和操作提示。surface 活跃期间 transcript 可见行数 SHALL 至少为该 fullscreen 后端的最小保底行数。极小终端放不下 surface 与保底会话时 SHALL 退化为单行尺寸提示，并保持 Esc 取消可用。

#### Scenario: 长选项列表
- **WHEN** 当前问题包含较多选项或较长 focus 说明，surface 内容超过可用高度
- **THEN** surface SHALL 在预算内窗口化选项，并在预算允许时保留焦点说明预览
- **THEN** 当前焦点选项和 Other 输入光标 SHALL 保持可见
- **THEN** transcript SHALL 至少保留 `MIN_TRANSCRIPT_ROWS` 行

#### Scenario: 极小终端
- **WHEN** 终端宽度或高度不足以容纳 question surface 与至少一行 transcript
- **THEN** TUI SHALL 退化为包含尺寸提示和 Esc 退出的单行提示
- **THEN** 系统 SHALL NOT 输出越界 surface 或使得光标落到屏幕外

### Requirement: surface 视觉细节
fullscreen question surface SHALL 使用与 demo 一致的内区排版：左右保留内区 padding，焦点项的 selectionBackground 只覆盖内区内容，不覆盖左右 padding；tab SHALL 使用无方括号的主文本，已完成状态使用后缀 `✓`，SHALL NOT 使用前缀感叹号标记未完成。tab strip 中非激活且被指针悬停的 tab SHALL 使用与页面列表行同源的浅背景，该背景 SHALL 只覆盖 tab 文本片段，SHALL NOT 覆盖 surface 的全宽底色或相邻 tab；当前激活 tab SHALL 只使用强调色，SHALL NOT 叠加该背景。选项列表 SHALL 只显示 label 与 Other，不把 description 拼进列表行；焦点 option 的 description SHALL 在列表下方按内区宽度折行显示为多行预览，surface SHALL 使用选项之后的剩余高度预算，预算不足时 SHALL 保留前若干行并以省略号标记截断，SHALL NOT 提供独立说明详情入口。默认 choice card 的边框、description 下一行和 marker 规则 SHALL 保持不变。

#### Scenario: 焦点项高亮范围
- **WHEN** question surface 的当前焦点 option 被渲染
- **THEN** selectionBackground SHALL 从内容内区开始并覆盖该行内区
- **THEN** 左右内区 padding SHALL 保持 surface 底色

#### Scenario: tab 状态样式
- **WHEN** 多题请求显示 tab strip
- **THEN** 当前 tab SHALL 使用强调色且不使用方括号
- **THEN** 已完成 tab SHALL 使用后缀 `✓`
- **THEN** 未完成或提交 tab SHALL NOT 使用前缀感叹号

#### Scenario: 悬停 tab 的底色范围
- **WHEN** 指针停在一个非激活的可见 tab 上
- **THEN** 该 tab 的文本片段 SHALL 带一档浅背景
- **THEN** 该行其余列 SHALL 保持 surface 底色，相邻 tab SHALL 不受影响
- **THEN** 指针移开后该背景 SHALL 消失

#### Scenario: description 多行预览
- **WHEN** question surface 渲染带 description 的焦点 option
- **THEN** option description SHALL NOT 与 label 拼在同一列表行
- **THEN** 焦点 option 的 description SHALL 在列表下方按宽度折行显示为多行预览
- **THEN** 说明超过剩余高度预算时 SHALL 在最后可见行保留省略号
- **THEN** surface SHALL NOT 提供独立说明详情入口

#### Scenario: description 无剩余空间
- **WHEN** 选项、Other、tab 和提示行已经占满 surface 预算
- **THEN** surface SHALL 省略 description 预览，SHALL NOT 为说明挤掉焦点选项或 Other 输入
- **THEN** 键位提示 SHALL 保持可见

### Requirement: 鼠标滚轮回看 transcript
question surface 活跃时，fullscreen SHALL 继续发布会话窗口的视口滚轮区域。鼠标滚轮落在 transcript 区域 SHALL 按 `fullscreen-transcript-viewport` 的语义滚动已提交会话；滚轮落在 surface 选项、tab、提示行或非视口区域 SHALL NOT 改变问题 focus、草稿、tab、提交状态或答案。系统 SHALL NOT 要求用户使用 PgUp/PgDn；第一版 SHALL NOT 为 question surface 新增 PgUp/PgDn 回看语义。

#### Scenario: 在 transcript 上滚轮
- **WHEN** question surface 活跃且鼠标位于 surface 上方的 transcript 区域
- **AND** 用户产生无修饰符垂直滚轮报告
- **THEN** 系统 SHALL 按 fullscreen 视口语义滚动已提交会话
- **THEN** question surface、当前 focus、草稿和答案 SHALL 保持不变
- **THEN** 系统 SHALL NOT 关闭 surface 或取消问题

#### Scenario: 在 surface 选项上滚轮
- **WHEN** question surface 活跃且鼠标位于选项、tab、提示行或 surface 底色区域
- **THEN** 系统 SHALL NOT 因滚轮改变 focus、选中、草稿或 tab
- **THEN** 系统 SHALL NOT 执行确认、提交或取消

#### Scenario: 不支持 PgUp/PgDn 回看
- **WHEN** question surface 活跃且用户按下 PgUp 或 PgDn
- **THEN** TUI SHALL NOT 将这两个按键解释为 transcript 回看
- **THEN** 现有 modal 键盘语义 SHALL 保持不变

### Requirement: 保留问题选择语义
question surface SHALL 保持现有 `ask_user_questions` 的选择语义：选项顺序、单选 marker 与焦点、多选 checked 状态、tab 导航、Other 内联文本、提交页摘要和 Esc 取消均由现有用户问题状态机决定。渲染层 SHALL NOT 修改答案、草稿、队列或 tool result 结构。

#### Scenario: 多题 tab 与单选/多选
- **WHEN** 多题请求包含单选和多选问题
- **THEN** surface SHALL 显示每题 tab 和当前单选/多选标识
- **THEN** surface SHALL 保留每题的已保存选择、焦点和 Other 文本

#### Scenario: 提交页
- **WHEN** 用户进入多题请求的提交页
- **THEN** surface SHALL 显示各题答案摘要或未完成状态
- **THEN** 只有现有状态机判定全部完成后才 SHALL 允许提交

#### Scenario: Esc 取消
- **WHEN** question surface 活跃且用户按 Esc
- **THEN** 系统 SHALL 继续按现有用户问题取消语义生成 cancelled tool result
- **THEN** surface SHALL NOT 因视觉 variant 改变关闭或中断行为

