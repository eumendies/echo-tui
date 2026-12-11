## Why

fullscreen 的 status line 已经用 `ctx 42k/200k` 提示窗口占用，但「这些 token 都花在哪」只能靠 `/context` 命令查看。`/context` 会替换整个 footer 输入区：正在写的内容虽然还在 composer 里，却看不见、也无法继续编辑。`context-popover-demo.js` 验证了一个更轻的形态——点击 `ctx` 段在 composer 上方弹出一张只读用量卡，输入区保持原样。

## What Changes

- 新增 fullscreen **context 用量浮层**：点击 status line 的 `ctx` 段打开，从 composer 上沿向上铺开通栏卡片，展示已用/窗口 token、占用百分比、窗口 gauge、剩余容量，以及按分类组织的占用明细（系统提示词 / 工具 / 消息 / 推理，Memory 与 Skills 作为系统提示词子项）。
- status line 的 `ctx` 段从纯展示升级为可点控件：新增 `ComposerControlId` 的 `context` 目标；只有存在真实 provider context usage 时才产出命中区域。
- `FullscreenPopoverSnapshot` 增加第三类变体 `context-usage`。它属于遮挡型浮层，但**不含可提交元素**：卡片本体与卡片之外共用同一个关闭语义，点击任意位置关闭。
- 复用 `/context` 的分类投影：把顶层/子项聚合抽成共享纯函数，两个入口共用同一份口径，不复制业务逻辑，也不改变 `/context` 的既有行为。
- demo 退役：删除 `scripts/demos/context-popover.js`、根目录 `context-popover-demo.js` 与 `test/demo/context-popover.test.js`，视觉断言迁移为真实渲染测试。
- **保持不变**：`/context` 命令与其 command surface、inline 后端的可见输出与鼠标行为、usage 存储格式、主题 schema、`ui.statusLine` 配置语义、headless `--once`。

## Capabilities

### New Capabilities

- `fullscreen-context-popover`: context 用量浮层的内容与几何（通栏卡片、贴 composer 上沿、宽窄两套布局）、行预算与降级顺序、单一遮罩的指针语义、键盘关闭语义、数据来源与 usage 失效处理，以及它与列表浮层、模态提示的优先级。

### Modified Capabilities

- `fullscreen-status-line-interaction`: `ctx` 段加入可交互段集合，点击打开 context 用量浮层；补充「无 provider usage 不产出区域」「运行中点击不中断回合」两类场景。
- `fullscreen-overlay-layer`: 遮挡型浮层允许只发布遮罩区域（无可提交元素），并明确此时点击卡片本体与卡片之外都落到同一关闭语义。

## Impact

- 新增：`src/app/modal/context-popover-controller.ts`、`src/render-fullscreen/overlay/context-popover.ts`、`src/render/footer/context-surface/{renderer,shape}.ts`。
- 修改：`src/types/pointer.ts`（composer 控件 id）、`src/types/fullscreen-popover.ts`（快照变体）、`src/render-fullscreen/frame-layout.ts`（第三类浮层分派与降焦门控）、`src/render-fullscreen/footer/status-line.ts`（`ctx` 命中目标）、`src/app/active-input-resolver.ts`（只读浮层消费者）、`src/app/ui/fullscreen.ts`（控制器装配与点击分支）、`src/render/footer/context-surface/renderer.ts`（改为引用同目录共享投影）、`src/render/footer/usage-surface/{renderer,page-windows}.ts`（改为引用同一 humanizer）。
- 删除：`scripts/demos/context-popover.js`、`context-popover-demo.js`、`test/demo/context-popover.test.js`。
- 不涉及：会话 journal 与 provider 协议、`ContextUsage` 数据结构与分类算法、`/context` 命令、inline 渲染路径、`--once`。
