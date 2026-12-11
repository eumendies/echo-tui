## MODIFIED Requirements

### Requirement: diff surface 自适应展示文件列表和详情
系统 SHALL 使用 command surface 渲染 `/diff`。inline 后端 SHALL 使用 footer command surface，遵循现有 footer 高度预算、安全宽度和局部重绘约束，SHALL NOT 使用 alternate screen。fullscreen 后端 SHALL 以整屏页面渲染同一份 diff surface：页面行占满终端全部行数，SHALL NOT 在同屏保留会话窗口、composer 或 status line。diff surface SHALL 展示文件列表、当前文件详情、source、总文件数、总新增行数、总删除行数和操作提示。呈现方式 SHALL 由渲染后端决定，surface 数据 SHALL NOT 携带呈现方式或布局偏好。

#### Scenario: diff surface 展示摘要和文件列表
- **WHEN** diff surface 可见且存在可展示文件
- **THEN** surface SHALL 显示 `/diff` 标题或等价标题
- **THEN** surface SHALL 显示当前 source 为 Git 或 fallback history
- **THEN** surface SHALL 显示文件数量、总新增行数和总删除行数
- **THEN** surface SHALL 显示包含当前选中文件的文件列表

#### Scenario: 宽屏详情使用 side-by-side
- **WHEN** diff surface 可见
- **AND** 当前详情区域宽度足以容纳 old/new 两侧内容和行号 gutter
- **THEN** 当前文件 diff 详情 SHALL 使用 side-by-side 双栏布局
- **THEN** 删除内容 SHALL 位于 old side
- **THEN** 新增内容 SHALL 位于 new side

#### Scenario: 窄屏详情使用 unified
- **WHEN** diff surface 可见
- **AND** 当前详情区域宽度不足以容纳 side-by-side 布局
- **THEN** 当前文件 diff 详情 SHALL 自动退化为 unified 单栏布局
- **THEN** 删除行 SHALL 使用 `-` 或等价标识
- **THEN** 新增行 SHALL 使用 `+` 或等价标识

#### Scenario: fallback source 显示完整性提示
- **WHEN** diff surface 使用 change history fallback
- **THEN** surface SHALL 显示“非 Git 工作区：当前 diff 基于受控文件编辑历史拼接，可能不包含手动编辑或 shell 写入”或等价的工具无关提示

#### Scenario: inline 面板不使用 alternate screen
- **WHEN** inline 后端打开、重绘或关闭 diff surface
- **THEN** 系统 SHALL NOT 输出进入或离开 alternate screen 的 ANSI 序列
- **THEN** 系统 SHALL 保持当前 terminal scrollback 语义

#### Scenario: fullscreen 页面使用整屏
- **WHEN** fullscreen 后端打开 diff surface
- **THEN** 系统 SHALL 以整屏页面呈现同一份 diff 数据
- **THEN** 页面 SHALL 不保留会话窗口、composer 与 status line

### Requirement: diff surface 使用方向键交互
系统 SHALL 只依赖现有方向键、Enter 和 Esc 完成 diff surface 的基本查看。Up/Down 的语义 SHALL 由当前焦点决定；Left/Right SHALL 切换文件列表和详情焦点；Enter 和 Esc SHALL 关闭 surface 并回到普通 composer。`v` SHALL 作为可选的视图偏好切换键：仅当详情区域足以并排时生效，用于在 unified 与 split 之间切换，SHALL NOT 改变选中文件、滚动偏移或 diff 数据。`v` SHALL NOT 成为基本查看的必要条件。

#### Scenario: list focus 下 Up/Down 移动文件
- **WHEN** diff surface 处于 list focus
- **AND** 用户按 Up 或 Down
- **THEN** 系统 SHALL 移动当前选中文件
- **THEN** 系统 SHALL 重置当前文件详情滚动位置

#### Scenario: detail focus 下 Up/Down 滚动详情
- **WHEN** diff surface 处于 detail focus
- **AND** 用户按 Up 或 Down
- **THEN** 系统 SHALL 滚动当前文件 diff 详情
- **THEN** 系统 SHALL NOT 改变当前选中文件

#### Scenario: Left/Right 切换焦点
- **WHEN** diff surface 可见
- **AND** 用户按 Right
- **THEN** 系统 SHALL 将焦点切换到 diff 详情
- **WHEN** 用户按 Left
- **THEN** 系统 SHALL 将焦点切换到文件列表

#### Scenario: Enter/Esc 关闭 diff
- **WHEN** diff surface 可见
- **AND** 用户按 Enter 或 Esc
- **THEN** 系统 SHALL 关闭 diff surface
- **THEN** 系统 SHALL 回到普通 composer
- **THEN** 系统 SHALL NOT 修改文件或 transcript

#### Scenario: 可选切换视图布局
- **WHEN** diff surface 可见
- **AND** 详情区域宽度足以并排
- **AND** 用户按 `v`
- **THEN** 系统 SHALL 在当前有效布局与另一侧布局之间切换
- **THEN** 系统 SHALL NOT 改变当前选中文件

#### Scenario: 不可切换时不生效
- **WHEN** diff surface 可见
- **AND** 详情区域宽度不足以并排
- **AND** 用户按 `v`
- **THEN** 系统 SHALL 保持当前布局与选中文件
- **THEN** 系统 SHALL NOT 产生多余重绘

#### Scenario: 不要求额外快捷键
- **WHEN** diff surface 可见
- **THEN** 系统 SHALL NOT 要求用户使用 hjkl、PageUp、PageDown、跳 hunk 或搜索完成基本查看
- **THEN** `v` 视图切换 SHALL 是可选的呈现偏好，不承担基本查看职责
