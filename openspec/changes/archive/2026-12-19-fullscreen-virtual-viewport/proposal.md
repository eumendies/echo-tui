## Why

`fullscreen-history-paging` 让压缩前的原文可以按需读取，但首版仍用实时行缓冲模拟 scrollback。用户停在旧消息时，后台输出也可能触发两套缓冲之间的正文搬移、折叠合并和选区重定位。主会话应直接记住用户正在读的内容，而不是记住它离缓冲末尾有多远。

## What Changes

- 全屏主会话用「跟随尾部」或「从内容锚点阅读」决定需要的可见行。滚动改变锚点，追加不搬移阅读窗口。
- 已提交内容按可独立排版的记录区间取得；近期和远端共用一份有界排版缓存，允许区间不连续。为下一帧直接回底预留空间，不再维持另一套固定长度的实时行队列。
- 运行过程先识别结构再按需显示；流式稳定前缀与尚未确定的尾部独立于正式记录编号。保留共享排版结果、终端帧差分与交互规则。
- 以前置变更 `fullscreen-history-paging` 的读取能力、行为用例和测试数据作为迁移基线，不重写 journal、inline 或独立视图。

## Capabilities

### New Capabilities
- `fullscreen-virtual-viewport`: 内容寻址、按需取窗、统一排版预算、流式临时块及失效处理。

### Modified Capabilities
- `fullscreen-transcript-viewport`: 以跟随状态和阅读锚点替代主会话的距底偏移，明确高度变化与重建语义。
- `fullscreen-render-mode`: 将全屏主会话的投影目标从追加行缓冲改为按需窗口，保留提交和帧绘制语义。
- `fullscreen-text-selection`: 主会话选区绑定内容位置和显示列，明确内容失效时的清理规则。
- `fullscreen-turn-folding`: 过程范围、计数和展开能力不再由缓存中剩余的行决定。
- `history-render-budget`: 区分 inline 完整块后缀输出与 fullscreen 按窗口取行。

## Impact

主要影响 `src/render-fullscreen/` 主会话投影、选区与滚动，及 `src/app/fullscreen/` 的数据请求协调。复用已有记录源、共享消息展示规则和帧绘制，不新增配置、依赖或持久化格式。两项变更按先历史读取、后虚拟视口的顺序验收；同一能力下不重复修改同名需求。
