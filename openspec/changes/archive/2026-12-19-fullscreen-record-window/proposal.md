## Why

全屏主会话已按记录取窗，但 BTW 和子 Agent 独立视图仍使用限长行缓冲，超过 2,000 行后，即使原始记录还在内存中也无法回看开头。三种视图应共用一套取窗、滚动与选择复制逻辑，历史可达范围由各自的数据源决定。

## What Changes

- 以 `RenderRecord` 为最小排版单位。它用 `records` 关联一条或多条原始记录，按需完整排版并复用 `renderedLines`，不保存重复的 `start/end`。分页器负责有效位置、分组顺序、来源切换和驱逐。
- 仅在主会话识别 Turn 内的折叠过程，收起时跳过隐藏正文。窗口跟随时从尾部逆取，阅读时从锚点顺取；只发布当前屏幕需要的带来源行。
- 全屏 BTW 使用当前旁路会话的有效记录，子 Agent 独立视图使用选中运行的记录。移除 `LineBuffer`、2,000 行限制和局部滚动偏移，不为独立视图增加日志分页或持久化。
- 正式记录与临时输出分开管理。草稿不参与正式缓存驱逐，交接只迁移可验证的内容位置。选区按内容端点表示，不在每条记录上保存选择状态。
- **BREAKING（内部资源与性能约束）**：按需完整排版消息，替代固定行切片和消息内分页。从第一次上翻开始保留已加载且有效的来源、结构和排版，恢复跟随后才收缩到近尾与本屏依赖。长时间回看可能保留全部访问过的历史，多标签成本叠加，不设置估算字节上限。

## Capabilities

### New Capabilities

- `fullscreen-record-window`：定义三个全屏视图的记录归属、按展示顺序遍历、先折叠后排版、内容位置和增量失效的契约。

### Modified Capabilities

- `fullscreen-virtual-viewport`：以完整展示记录取代消息内切片，调整取窗、排版、缓存和流式隔离要求，保留可达性、一致性和过期请求隔离。
- `fullscreen-render-mode`：统一稳定投影与窗口的映射，移除独立视图私有行缓冲。
- `fullscreen-transcript-viewport`：独立视图也按内容锚点回看，不再维护距底偏移。
- `fullscreen-text-selection`：独立视图也按内容身份选取，不再按裁剪量平移行号。
- `fullscreen-history-paging`：明确仅主会话可为滚动补读日志，独立视图只遍历自身可用记录。

## Impact

- 主要涉及 `src/render-fullscreen/transcript/`、`app-renderer.ts`、全屏绘制协调器及相关测试。复用 `TranscriptHistorySource`、只读 Journal 索引及现有帧绘制，不修改持久化格式、模型输入、inline、标签预览或 headless 行为。
- 本变更接续尚未归档的 `fullscreen-history-paging` → `fullscreen-virtual-viewport`。各 MODIFIED 条款以对应能力在上述变更中的最新版本为基线；未来合并规格时须先具备该基线。前者的“分段访问”保留为按屏访问，不要求分段排版。本文不同步、归档或改写前序变更。
