## MODIFIED Requirements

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
