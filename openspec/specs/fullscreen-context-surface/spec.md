# fullscreen-context-surface Specification

## Purpose
定义 fullscreen 后端 `/context` 的全宽贴底 footer surface：总览与分类明细的宽窄布局、16 行上限、固定裁剪顺序、transcript 保底和与 inline 一致的任意键关闭语义。

## Requirements
### Requirement: Fullscreen context 使用贴底 footer surface
fullscreen 后端 SHALL 将 `context` surface 投影为全宽贴底 footer surface，而不是整屏 page 或居中卡片。surface SHALL 保留上方 transcript，SHALL NOT 占满整屏，SHALL NOT 渲染 composer、status line 或 footer 首行槽位。surface SHALL 使用安全渲染宽度，SHALL NOT 绘制 choice card 或 context card 的边框；surface 高度 SHALL 不超过 16 行，transcript 可见行数 SHALL 至少保留 `MIN_TRANSCRIPT_ROWS`。

#### Scenario: fullscreen context 使用 footer surface
- **WHEN** fullscreen 后端显示 `context` surface
- **THEN** TUI SHALL 渲染全宽贴底 context surface
- **THEN** surface SHALL NOT 出现卡片边框或整屏页面外壳
- **THEN** transcript SHALL 继续显示在 surface 上方

#### Scenario: surface 不接管普通输入区
- **WHEN** fullscreen context surface 活跃
- **THEN** surface SHALL 替换 composer 与 status line 区域
- **THEN** surface SHALL NOT 成为遮挡 transcript 的 overlay
- **THEN** 任一渲染行 SHALL NOT 超出安全渲染宽度

#### Scenario: 高度上限与 transcript 保底
- **WHEN** context surface 的内容或终端高度允许绘制更多行
- **THEN** surface SHALL 最多占用 16 行
- **THEN** transcript 可见行数 SHALL 至少保留 `MIN_TRANSCRIPT_ROWS`

#### Scenario: 极小终端
- **WHEN** 终端宽度或高度不足以容纳 surface 外壳与至少一行 transcript
- **THEN** TUI SHALL 退化为包含尺寸提示和退出键的单行提示
- **THEN** 系统 SHALL NOT 输出越界 surface 或使光标落到屏幕外

### Requirement: 概览与分类明细的宽窄布局
context surface SHALL 复用现有 context usage 分类投影与 token 格式化口径。surface SHALL 显示 `/context` 标题；可用宽度足够时 SHALL 在标题行右侧显示来源说明。安全内宽达到 72 列时，surface SHALL 左侧显示用量总览、右侧显示分类明细；内宽不足时 SHALL 按总览、分类明细的顺序单栏堆叠。总览 SHALL 包含 used tokens 与 context window、窗口占用百分比、窗口 gauge、剩余容量和用量构成；分类明细 SHALL 显示非零顶层分类、颜色标记、token 数、占已用 token 百分比，并把 Memory 与 Skills 作为系统提示词子项展示。Memory 与 Skills SHALL NOT 在用量构成或顶层明细中重复计入。

#### Scenario: 宽屏双栏
- **WHEN** context surface 的安全内宽达到 72 列
- **THEN** surface SHALL 左侧显示用量总览，右侧显示分类明细
- **THEN** 两栏 SHALL 使用同一份安全宽度约束

#### Scenario: 窄屏堆叠
- **WHEN** context surface 的安全内宽不足 72 列
- **THEN** surface SHALL 先显示用量总览，再显示分类明细
- **THEN** surface SHALL NOT 因横向挤压隐藏顶层分类或写满终端末列

#### Scenario: 分类口径一致
- **WHEN** surface 渲染系统提示词、Memory、Skills、工具、消息或推理分类
- **THEN** 顶层分类 token 数之和 SHALL 等于 used tokens
- **THEN** 系统提示词的展示 token 数 SHALL 等于系统提示词、Memory 与 Skills 之和
- **THEN** Memory 与 Skills SHALL 只作为系统提示词子项展示

### Requirement: 内容裁剪与安全宽度
surface 高度不足时 SHALL 按固定顺序裁剪：先省略 Memory 与 Skills 子项，再省略分类明细行，最后省略次要留白；SHALL 优先保留用量总览、used tokens、context window 和窗口 gauge。surface SHALL NOT 引入滚动状态、滚动位置提示、滚轮区域或点击区域。所有行 SHALL 收敛在安全渲染宽度内，SHALL NOT 因写满最后一列触发额外自动换行。

#### Scenario: 矮屏先裁剪子项
- **WHEN** surface 的可用高度不足以容纳全部总览和分类明细
- **THEN** surface SHALL 先省略 Memory 与 Skills 子项
- **THEN** 用量总览 SHALL 保持可见，剩余预算允许时 SHALL 保留顶层分类

#### Scenario: 更矮时只保留总览
- **WHEN** 可用高度不足以容纳任何分类明细
- **THEN** surface SHALL 保留 used tokens、context window、百分比和窗口 gauge
- **THEN** surface SHALL NOT 输出半截分类行或越界行

#### Scenario: 无滚动与无指针区域
- **WHEN** context surface 活跃
- **THEN** surface SHALL NOT 发布滚轮区域或点击区域
- **THEN** surface SHALL NOT 响应滚动键改变内容或阅读位置

### Requirement: 操作逻辑与 inline 一致
fullscreen context surface SHALL 保持与 inline context surface 相同的操作逻辑：任意非 `EXIT` 键关闭 surface 并回到普通 composer footer；SHALL NOT 新增 fullscreen 专属滚动键处理。关闭 surface SHALL NOT 修改 transcript records 或调用 agent。inline 后端 SHALL 继续使用现有 context card，卡片布局和关闭语义 SHALL 保持不变。

#### Scenario: 任意键关闭
- **WHEN** fullscreen context surface 活跃且用户按下任意非 `EXIT` 键
- **THEN** 系统 SHALL 关闭 context surface 并返回普通 composer footer
- **THEN** 系统 SHALL NOT 修改 transcript records

#### Scenario: transcript 滚轮仍可用
- **WHEN** context surface 活跃且滚轮落在 surface 上方的 transcript 区域
- **THEN** 系统 SHALL 按 fullscreen 视口语义滚动已提交会话
- **THEN** context surface SHALL 保持打开且内容不变

#### Scenario: inline 保持现有卡片
- **WHEN** inline 后端渲染 `/context`
- **THEN** TUI SHALL 继续使用现有 context card 布局
- **THEN** fullscreen surface 的分派 SHALL NOT 改变 inline 的可见输出或关闭语义
