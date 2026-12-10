# interactive-choice-surface Specification

## Purpose
定义通用 choice surface 的可见布局、选项描述呈现方式、输入提示和复用边界，用于 tool approval 和后续用户问题选择等需要显式选择的高优先级交互。
## Requirements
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

### Requirement: choice option 描述换行显示
choice surface 的 option description SHALL 作为次级辅助信息显示在对应 label 之后的下一行，并 SHALL 使用灰色或弱化样式。description SHALL NOT 与 label 拼接在同一行。

#### Scenario: 选项带描述
- **WHEN** choice surface 的某个 option 同时包含 label 和 description
- **THEN** TUI SHALL 在一行显示该 option 的 label
- **THEN** TUI SHALL 在 label 后的下一行显示该 option 的 description
- **THEN** description SHALL 使用灰色或弱化样式
- **THEN** description SHALL NOT 以 `label — description` 形式和 label 显示在同一行

#### Scenario: 选项不带描述
- **WHEN** choice surface 的某个 option 没有 description
- **THEN** TUI SHALL 只显示该 option 的 label
- **THEN** TUI SHALL NOT 为该 option 生成空的 description 行

### Requirement: choice option 顺序保持调用方语义
choice surface SHALL 按调用方提供的 option 顺序渲染选项。renderer SHALL NOT 基于 label、description、inline input 或选项类型重新排序 option，以便 tool approval 等调用方表达安全相关的选项分组。

#### Scenario: 保留 tool approval allow 分组顺序
- **WHEN** tool approval 以 choice surface 提供 `Allow once`、会话级 allow、`Allow all tools for this session`、`Deny` 和 `Tell model what to do` 选项
- **THEN** TUI SHALL 按调用方提供的顺序渲染这些选项
- **THEN** 所有 allow 选项 SHALL 在视觉上连续显示

#### Scenario: inline input 不改变选项顺序
- **WHEN** choice surface 的最后一个 option 包含 inline input
- **THEN** renderer SHALL 保持该 option 的原始位置
- **THEN** renderer SHALL NOT 为了显示输入框而把该 option 移到其他选项之前

### Requirement: choice surface 终端约束
choice surface SHALL 遵循现有 TUI 终端约束，使用当前 footer 渲染机制、ANSI 控制序列和 raw mode 输入处理，不依赖 alternate screen 或第三方 TUI 库。

#### Scenario: 不使用 alternate screen
- **WHEN** choice surface 被打开、更新或关闭
- **THEN** 系统 SHALL NOT 输出进入或离开 alternate screen 的 ANSI 序列

#### Scenario: 不引入第三方 TUI 库
- **WHEN** choice surface 被实现
- **THEN** 项目 SHALL 继续使用现有 ANSI 渲染与输入处理机制
- **THEN** 项目 SHALL NOT 为 choice surface 引入第三方 TUI framework

### Requirement: choice surface 高度受限
choice surface SHALL 在调用方提供的高度预算内渲染。高度不足时，choice surface SHALL 优先保留标题、全部选项、当前键盘焦点项、内联输入光标和操作提示；当高度足以容纳所有 option 行时，message SHALL 让位给全部 options。message 与非焦点 options MAY 被裁剪或窗口化，但最终 layout SHALL 保持可交互。message 被裁剪时，surface SHALL 显示 `truncated`、省略号或等价提示，避免用户误以为 preview 完整显示。

#### Scenario: 长 message 被裁剪
- **WHEN** choice surface 的 message 文本换行后超过可用高度预算
- **THEN** choice surface SHALL 裁剪 message 到预算内
- **THEN** choice surface SHALL 显示被裁剪的可见提示
- **THEN** choice surface SHALL 继续显示选项区域和操作提示
- **THEN** footer layout 的 cursor row SHALL 位于可见行范围内

#### Scenario: 长 message 下优先显示全部选项
- **WHEN** choice surface 的 message 文本很长且 options 数量大于一个
- **AND** 当前高度预算足以容纳所有 option 行
- **THEN** choice surface SHALL 显示全部 options
- **THEN** choice surface SHALL 裁剪 message 为全部 options 让出空间

#### Scenario: options 过多时围绕焦点项窗口化
- **WHEN** choice surface 的 options 数量超过可用高度预算
- **AND** focusedIndex 指向中间或末尾选项
- **THEN** choice surface SHALL 显示包含 focusedIndex 的 option 窗口
- **THEN** choice surface SHALL 保持可见 options 的原始相对顺序
- **THEN** choice surface SHALL NOT 为了窗口化而重新排序 allow、deny 或 inline input 选项
- **THEN** 非 choice 的普通单行候选 surface 在窗口化时 SHALL 显示 `↑ N more`、`↓ N more` 或等价提示；choice surface MAY 省略该提示以优先保留安全选项

#### Scenario: 内联输入光标保持可见
- **WHEN** choice surface 当前键盘焦点位于带 inline input 的 option
- **AND** choice surface 因高度限制发生窗口化
- **THEN** 该 inline input option SHALL 保持可见
- **THEN** footer layout SHALL 将 showCursor 设置为 true
- **THEN** footer layout SHALL 将 cursor row 和 cursor column 指向裁剪后可见的输入位置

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

