## Why

fullscreen 目前只有一种浮层：模型 / 推理强度菜单。它占据了浮层的全部语义——整行覆盖、降低会话对比度、拦截指针、隐藏光标，因为菜单确实要接管交互。但项目里还有另一类本地提示：它对「刚刚发生的那一次动作」有意义，几秒后就没有价值，例如「已复制 2 条消息」「复制选区失败」「模型响应临时失败，2s 后重试第 1/7 次」。

这类提示当前全部走 `role: 'local_notice'` 落进 transcript，代价是：会话被无信息量的记录稀释、`/resume` 之后仍在读、provider 重试在长流式回答里连续刷屏。与此同时它们又不能被简单删掉——用户需要即时反馈。缺的正是「会自己消失的通知浮层」这一层。

## What Changes

- 新增 fullscreen **瞬时通知浮层**（notice popover）：贴住会话窗口右下角、自动消失的卡片，指针透明、不降低会话对比度、不隐藏光标、不改变 footer 行数与视口。
- fullscreen **浮层抽象升级为「矩形 + 类型」**：现有菜单是遮挡型（blocking），通知是瞬态型（floating）。瞬态型只覆盖右侧列区间，左侧会话片段按显示列截断后保留，因此重新引入列切片（只在左侧截断这一种形态，不做双侧拼接）。
- `local-notice-emitter` 升级为 **`notice-emitter`**：`record`（可追溯记录，保留响应占用期间排队）与 `notify`（瞬时通知，立即投影）两个显式入口，共享会话归属校验；后端没有浮层出口时 `notify` 回退为 `record`。
- **通知分类迁移**：`/copy` 成功、选区复制成功与失败、模型 / effort 切换失败改为瞬时通知；provider 自动重试不再写成 transcript 记录，改为瞬时通知。
- **保持不变**：后台任务完成与运行期错误、会话授权持久化失败、assistant 中断提示、compaction 提示、skill 覆盖模型、工作流边界说明、shell 与工具错误继续使用可追溯记录；`/mode` 不新增任何通知。

## Capabilities

### New Capabilities

- `notice-delivery`: 应用层通知投递——两个入口（可追溯记录 / 瞬时通知）、各自的投递时机与会话归属、通知分类（哪些事实属于瞬时）、无浮层后端的降级、单槽替换与按时长到期。
- `fullscreen-notice-popover`: fullscreen 瞬时通知浮层的几何与合成（右下角卡片、按列截断左侧会话、内边距降级）、样式、指针透明语义，以及它与遮挡型浮层、模态提示的优先级和计时冻结。

### Modified Capabilities

- `fullscreen-overlay-layer`: 浮层矩形从「恒占安全全宽 + 整行替换」扩展为「可选起始列 + 两种类型」；瞬态型按列拼接、不发布指针区域、不隐藏光标。
- `copy-command`: 复制成功不再写 transcript，改为不落盘的瞬时通知；无浮层后端回退为本地 notice 记录。
- `fullscreen-text-selection`: 复制成功新增瞬时确认、复制失败改瞬时通知；只有遮挡型浮层才抑制选区高亮。
- `provider-error-retry-policy`: 重试通知改为不落盘的瞬时通知，且不得破坏 runtime 与 app 记录区的对应关系。
- `streaming-llm-service-adapter`: 失败反馈中「保留已持久化的本地重试 notice」改为「不追加本地重试记录，重试状态只以瞬时通知呈现」。
- `incremental-streaming-commit`: 需要同步 drain 的「独立本地记录」不再包含 provider 重试通知。

## Impact

- 新增：`src/app/notice-emitter.ts`（由 `local-notice-emitter.ts` 升级改名）、`src/app/notice-popover-controller.ts`、`src/render-fullscreen/overlay/{line-slice,notice-popover}.ts`。
- 修改：`src/types/fullscreen-popover.ts`（快照变体）、`src/render-fullscreen/frame-layout.ts`（浮层类型与合成）、`src/render-fullscreen/app-renderer.ts`（选区高亮与区域发布的类型判定）、`src/app/main.ts`（浮层通道组合与 activity tick 驱动）、`src/app/command/command-host.ts` 与 `src/types/command/host.ts`（通知端口）、`src/commands/copy-command-handler.ts`、`src/app/assistant-turn-runner.ts`、`src/app/btw-conversation-controller.ts`、`src/agent/loop-runtime/agent-loop-runtime.ts`（重试不再写记录）。
- 不涉及：会话 journal 格式、用户配置 schema、provider 协议、inline 的可见输出结构与鼠标行为、`--once` 的 headless 输出。
- 移动：`src/render-fullscreen/footer/status-line-popover.ts` 进 `overlay/`，让浮层渲染族集中在一处（只改路径与导入，行为不变）。
- 删除：`scripts/demos/notice-popover.js`、根目录 `notice-popover-demo.js` 与 `test/demo/notice-popover.test.js`，其视觉断言迁移到真实渲染的测试。
