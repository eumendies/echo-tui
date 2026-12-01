## MODIFIED Requirements

### Requirement: Agent 列表与选中项摘要使用响应式信息层级
`/agents` 的列表模式 SHALL 从同一 command surface 投影 Agent 条目集合、当前选中项摘要和范围统计。摘要 MAY 额外携带当前选中定义的有界正文预览：长度上限 SHALL 由 command 层限制，被截断时 SHALL 标注未预览的字符数；内置 prompt 由代码拥有时 SHALL NOT 虚构该字段，无正文时 SHALL 省略。宽终端 SHALL 使用列表与摘要左右分栏；窄终端 SHALL 使用列表在上、摘要在下的堆叠布局。inline 后端 SHALL 在 footer 面板内呈现这两种布局；fullscreen 后端 SHALL 以整屏页面呈现同一份分栏与堆叠投影，SHALL NOT 改变条目集合、领域选中标识或摘要数据。两种布局 SHALL 使用相同的条目集合、领域选中标识和摘要数据，并 SHALL 在终端 resize 后保持当前焦点、草稿和命令层级。inline 布局 SHALL 遵守 footer 的可用行数与安全渲染宽度，不得写入终端最后一列或切换 alternate screen；fullscreen 整屏页面 SHALL 遵守终端行数与安全渲染宽度，屏幕模式仍由渲染后端统一管理，SHALL NOT 由 surface 渲染层切换。

#### Scenario: 宽终端显示主从分栏
- **WHEN** `/agents` 列表运行在满足宽屏断点的终端中
- **THEN** 当前范围的 Agent 窗口 SHALL 显示在左栏
- **THEN** 当前选中项的身份、策略、权限、描述或诊断 SHALL 显示在右栏
- **THEN** 左右栏 SHALL 保持可辨识的间隔或分隔符，长文本 SHALL 在各自栏宽内安全裁剪

#### Scenario: 窄终端显示上下布局
- **WHEN** `/agents` 列表运行在低于宽屏断点的终端中
- **THEN** 系统 SHALL 在 Agent 窗口下方显示带有明确分隔标题的当前选中项摘要
- **THEN** 列表项 SHALL NOT 重新拼接 model、effort、工具、Skills、MCP 与 description 的完整长串
- **THEN** 当前选中项和至少包含名称、状态的核心摘要 SHALL 保持可见

#### Scenario: resize 保持选择
- **WHEN** 用户选中一个 Agent 后把终端从宽屏调整为窄屏或从窄屏调整为宽屏
- **THEN** renderer SHALL 切换分栏或堆叠投影
- **THEN** command session 的 activeTab、领域选中标识、编辑草稿和当前层级 SHALL 保持不变

#### Scenario: 高度不足时优先保留焦点
- **WHEN** footer 可用行数不足以同时展示完整列表窗口和全部摘要文本
- **THEN** surface SHALL 保留当前选中项与核心摘要
- **THEN** description、路径或附加诊断 SHALL 被安全裁剪或使用更多提示，而不是突破可用高度
- **THEN** 用户 SHALL 仍可按 Enter 进入既有详情层级查看可用完整信息

#### Scenario: Agent 集合刷新后焦点不错位
- **WHEN** 用户新建、删除 Agent 或修改其启停状态后列表被重新扫描
- **THEN** 焦点 SHALL 继续指向同一 Agent，或在该 Agent 消失时回落到已定义边界
- **THEN** 系统 SHALL NOT 因条目位置变化把焦点移到相邻 Agent

#### Scenario: fullscreen 整屏页面复用同一份投影
- **WHEN** fullscreen 后端以整屏页面呈现 `/agents` 列表
- **THEN** 页面 SHALL 使用与 inline 面板相同的条目集合、选中标识与摘要数据
- **THEN** 页面 SHALL 只改变呈现方式与可用高度，SHALL NOT 改变分栏与堆叠的判定语义

#### Scenario: 摘要携带定义正文
- **WHEN** 选中的是带合法 Markdown 正文的自定义 Agent
- **THEN** surface SHALL 在摘要中提供该正文的有界预览供渲染层决定是否折行
- **THEN** inline 面板 SHALL 保持既有单行摘要输出，不因该字段变化
