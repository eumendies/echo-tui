## Why

全屏主会话目前只能回看到行缓冲的开头，调高重绘预算也无法跨过压缩边界。用户需要沿当前会话一直向上翻到最早的有效消息，又能直接回到最新输出，不必把全部历史留在内存里。

## What Changes

- 全屏主会话的展示预算独立于 inline 配置；向上滚动时，按需补齐未渲染的活跃消息，再从既有 journal 分页读取已压缩的原文。
- 展示缓存有界且与活跃 Transcript 隔离。只驱逐可恢复的展示数据，不驱逐活跃记录或挤走阅读窗口。向下翻时可重读已驱逐的旧页，一键回到底部不读盘、不等待读页。
- 保持阅读位置，处理流式追加、页面交界、撤销、标签切换和读取失败。配置说明区分重绘预算和可回看范围。
- 不改变模型输入、压缩策略、journal 格式、inline、独立视图、标签预览或 headless 行为。

## Capabilities

### New Capabilities
- `fullscreen-history-paging`: 全屏主会话双向分页、有效历史定位、缓存隔离、异步竞态与失败恢复。

### Modified Capabilities
- `fullscreen-transcript-viewport`: 区分展示缓存与历史可达范围，允许滚轮越过局部缓存边界。
- `config-surface-settings`: 仅 inline 提供历史重绘预算设置，保留已有档位与保存语义。
- `fullscreen-config-page`: 常规页不展示历史重绘预算。
- `history-render-budget`: 全屏只提示继续上翻，预算配置变化不触发全屏重建。

## Impact

本变更定义历史来源、有效区间读取、回看行为与配置边界。首版的实时缓冲与分页器是实现基线，不是长期接口；后续 `fullscreen-virtual-viewport` 在这些约束下替换全屏主会话渲染机制。

涉及 `src/persistence/` 的只读历史定位、`src/app/fullscreen/` 的按标签调度、`src/render-fullscreen/` 的窗口与配置说明，以及相关测试和用户文档。首次跨压缩边界可能需要扫描既有日志建立轻量索引；不新增用户配置、数据库或第三方依赖。
