## MODIFIED Requirements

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
fullscreen question surface SHALL 使用与 demo 一致的内区排版：左右保留内区 padding，焦点项的 selectionBackground 只覆盖内区内容，不覆盖左右 padding；tab SHALL 使用无方括号的主文本，已完成状态使用后缀 `✓`，SHALL NOT 使用前缀感叹号标记未完成。选项列表 SHALL 只显示 label 与 Other，不把 description 拼进列表行；焦点 option 的 description SHALL 在列表下方按内区宽度折行显示为多行预览，surface SHALL 使用选项之后的剩余高度预算，预算不足时 SHALL 保留前若干行并以省略号标记截断，SHALL NOT 提供独立说明详情入口。默认 choice card 的边框、description 下一行和 marker 规则 SHALL 保持不变。

#### Scenario: 焦点项高亮范围
- **WHEN** question surface 的当前焦点 option 被渲染
- **THEN** selectionBackground SHALL 从内容内区开始并覆盖该行内区
- **THEN** 左右内区 padding SHALL 保持 surface 底色

#### Scenario: tab 状态样式
- **WHEN** 多题请求显示 tab strip
- **THEN** 当前 tab SHALL 使用强调色且不使用方括号
- **THEN** 已完成 tab SHALL 使用后缀 `✓`
- **THEN** 未完成或提交 tab SHALL NOT 使用前缀感叹号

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
