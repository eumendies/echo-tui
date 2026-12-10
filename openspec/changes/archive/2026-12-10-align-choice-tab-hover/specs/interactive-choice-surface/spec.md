## MODIFIED Requirements

### Requirement: choice surface 可选 tab 导航条
choice surface SHALL 支持调用方提供可选 tab 导航元数据。存在 tab 时，choice card SHALL 显示全部 tab、当前激活 tab 和调用方提供的完成或未完成状态；没有 tab 元数据的既有 choice surface SHALL 保持原有 card 布局和交互语义。

tab strip 的每个可见 tab SHALL 发布独立的可点候选，且该候选 SHALL 声明 hover 高亮语义：hover SHALL 只给该 tab 的文本片段铺一档比所在底色略深的背景并请求一次重绘，SHALL NOT 切换当前激活 tab、SHALL NOT 清除校验信息、SHALL NOT 改变焦点选项、内联输入光标或草稿。左键点击 SHALL 切换到该 tab，语义与键盘选择该 tab 一致。当前激活 tab SHALL 保持强调色，SHALL NOT 叠加 hover 背景。inline 与 fullscreen 两种呈现 SHALL 共用同一套 tab 鼠标语义；同一 choice surface 内的选项 SHALL NOT 因此改变既有的 hover 选中语义。

#### Scenario: 渲染 tab 导航条
- **WHEN** choice surface 提供两个或以上 tab
- **THEN** choice card SHALL 在其可见内容中显示 tab 导航条
- **THEN** TUI SHALL 明确表达当前激活的 tab
- **THEN** TUI SHALL 表达调用方提供的已完成、未完成或提交 tab 状态

#### Scenario: 不影响既有 choice surface
- **WHEN** choice surface 未提供 tab 元数据
- **THEN** TUI SHALL 不显示 tab 导航条
- **THEN** choice card SHALL 继续遵守既有标题、正文、选项、焦点和提示渲染规则

#### Scenario: 高度受限时保留 tab 上下文
- **WHEN** 带 tab 的 choice surface 因高度预算发生裁剪
- **THEN** TUI SHALL 优先保留当前激活 tab 的可识别信息
- **THEN** 当前焦点 option 或内联输入光标 SHALL 继续位于可见行范围内

#### Scenario: tab hover 只高亮
- **WHEN** 指针移到一个非激活的可见 tab 上
- **THEN** 系统 SHALL 只给该 tab 的文本片段加一档背景并重绘一次
- **THEN** 当前激活 tab、焦点选项、内联输入光标、草稿与校验信息 SHALL 保持不变
- **THEN** 系统 SHALL NOT 调用处理器，也 SHALL NOT 派发问题切换

#### Scenario: 点击 tab 才切换
- **WHEN** 用户左键点击一个可见 tab
- **THEN** 系统 SHALL 切换到该 tab
- **THEN** 指针移开该 tab 后，hover 背景 SHALL 消失而激活状态不变

#### Scenario: 激活 tab 不叠加 hover 背景
- **WHEN** 指针停在当前激活 tab 上
- **THEN** 该 tab SHALL 保持强调色呈现，SHALL NOT 叠加 hover 背景

#### Scenario: tab 被裁剪时不发布区域
- **WHEN** 可用宽度放不下完整 tab strip
- **THEN** 系统 SHALL NOT 为被裁剪的 tab 发布可点区域
- **THEN** hover SHALL NOT 改变任何 tab 状态
