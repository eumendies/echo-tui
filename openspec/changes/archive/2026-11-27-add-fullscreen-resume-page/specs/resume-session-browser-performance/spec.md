## MODIFIED Requirements

### Requirement: Resume Surface 在宽终端接近占满可用宽度
系统 SHALL 让 **inline 后端**的 resume 双栏面板在宽终端中使用接近完整的安全宽度，并 SHALL 在窄终端继续遵守最后一列安全边界和左右栏最小可读空间。fullscreen 页面呈现的页边距与列宽规则由 `fullscreen-resume-browser` 规定，SHALL NOT 复用本条的 box 宽度规则。

#### Scenario: 宽终端渲染历史会话浏览器
- **WHEN** inline 后端的 resume 双栏面板终端安全宽度至少为 64 列
- **THEN** box width SHALL 等于安全宽度减去 4 列水平边距
- **THEN** box width SHALL NOT 再受固定 118 列上限限制

#### Scenario: 窄终端渲染历史会话浏览器
- **WHEN** inline 后端的 resume 双栏面板终端安全宽度小于 64 列
- **THEN** renderer SHALL 使用完整安全宽度
- **THEN** 任意渲染行 SHALL NOT 超出终端安全宽度

#### Scenario: 页面呈现不套用 box 规则
- **WHEN** fullscreen 后端以整屏页面呈现 `/resume`
- **THEN** 系统 SHALL 使用页面自己的页边距与列宽规则
- **THEN** 系统 SHALL NOT 为页面套用「安全宽度减 4 列」的 box 宽度

### Requirement: 预览单行投影且面板高度自适应终端
**inline 后端**的 `/resume` 与 `/reference` 右栏预览 SHALL 把每条 preview record 投影为单行摘要：首部 SHALL 携带 role 前缀，正文超出右栏安全宽度时 SHALL 以省略号截断，任一渲染行 SHALL NOT 超出右栏安全宽度。fullscreen 页面呈现的预览 SHALL 按 `fullscreen-resume-browser` 折行展示，不适用单行摘要规则。inline resume 双栏面板 SHALL 依据渲染层传入的可用行数预算自适应终端高度：面板主体高度 SHALL 等于该预算减去固定外壳行数 6，未提供预算时主体 SHALL 保持 8 行。左栏候选窗口 SHALL 由渲染层按同一主体高度以选中项为中心投影，surface SHALL 携带完整候选集合与当前选中项的领域标识。预览偏移 SHALL 由视图层持有，并 SHALL 按与当前呈现方式一致的投影与主体高度钳制上界；command session 数据 SHALL NOT 存储滚动偏移。两种呈现方式的「记录 → 视觉行」投影与上界计算 SHALL 来自同一份实现，SHALL NOT 各自重算。

#### Scenario: 长消息单行截断
- **WHEN** inline 面板的某条 preview record 文本超过右栏安全宽度
- **THEN** 该记录 SHALL 渲染为单行摘要并以省略号截断
- **THEN** 任一渲染行 SHALL NOT 超出右栏安全宽度

#### Scenario: 高终端展开面板
- **WHEN** 终端行数较多且 footer 传入较大的可用行数预算
- **THEN** inline 面板主体高度 SHALL 等于该预算减去固定外壳行数 6
- **THEN** 左栏候选窗口与右栏预览 SHALL 使用相同的主体高度投影

#### Scenario: 未提供高度预算
- **WHEN** inline renderer 被直接调用且未提供可用行数预算
- **THEN** 面板主体高度 SHALL 保持现有 8 行默认值

#### Scenario: 预览滚动到底部
- **WHEN** 用户在预览焦点持续向下滚动，偏移超过最大滚动位置
- **THEN** 视图层 SHALL 将可见窗口钳制在最后一个有效窗口
- **THEN** 预览 SHALL 能逐条遍历全部可见记录，不因按消息条数计算的上界被截断

#### Scenario: 左栏窗口按主体高度投影
- **WHEN** 候选数量超过面板主体高度
- **THEN** 渲染层 SHALL 以选中项为中心投影可见窗口并显示上下更多提示
- **THEN** surface SHALL 携带完整候选集合与当前选中项的领域标识，且 SHALL NOT 携带独立的隐藏数量字段

#### Scenario: 切换选中会话后预览从头展示
- **WHEN** 用户把焦点移到另一个候选会话
- **THEN** 右栏预览滚动偏移 SHALL 重置到起始位置
- **THEN** handler SHALL NOT 自行写入该偏移

#### Scenario: 两种呈现方式共用投影
- **WHEN** 面板与页面分别渲染同一条 preview record
- **THEN** 两者的行数与滚动上界 SHALL 来自同一份投影实现
- **THEN** 系统 SHALL NOT 在渲染器与视图端口各维护一套折行或截断逻辑
