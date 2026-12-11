## MODIFIED Requirements

### Requirement: 预览单行投影且面板高度自适应终端
系统 SHALL 将 `/resume` 与 `/reference` 右栏预览的每条 preview record 投影为单行摘要：首部 SHALL 携带 role 前缀，正文超出右栏安全宽度时 SHALL 以省略号截断，任一渲染行 SHALL NOT 超出右栏安全宽度。resume 双栏面板 SHALL 依据渲染层传入的可用行数预算自适应终端高度：面板主体高度 SHALL 等于该预算减去固定外壳行数 6，未提供预算时主体 SHALL 保持 8 行。左栏候选窗口 SHALL 由渲染层按同一主体高度以选中项为中心投影，surface SHALL 携带完整候选集合与当前选中项的领域标识。预览与左栏的滚动偏移 SHALL 由视图层持有，其可见窗口与上界钳制 SHALL 由渲染层在投影时执行；command session 数据 SHALL NOT 存储滚动偏移。

#### Scenario: 长消息单行截断
- **WHEN** 某条 preview record 的文本超过右栏安全宽度
- **THEN** 该记录 SHALL 渲染为单行摘要并以省略号截断
- **THEN** 任一渲染行 SHALL NOT 超出右栏安全宽度

#### Scenario: 高终端展开面板
- **WHEN** 终端行数较多且 footer 传入较大的可用行数预算
- **THEN** 面板主体高度 SHALL 等于该预算减去固定外壳行数 6
- **THEN** 左栏候选窗口与右栏预览 SHALL 使用相同的主体高度投影

#### Scenario: 未提供高度预算
- **WHEN** renderer 被直接调用且未提供可用行数预算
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
