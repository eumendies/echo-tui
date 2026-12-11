## 1. 选区模型与窗口映射

- [x] 1.1 新增 `src/render-fullscreen/transcript/selection.ts`：`SelectionPoint` / `TranscriptSelection`、归一化、空选区判定、`selectionColumnRange`
- [x] 1.7 新增 `src/render-fullscreen/transcript/selection-controller.ts`：选区与拖拽状态、几何快照、坐标换算，直接实现 `TranscriptSelectionPort`
- [x] 1.2 实现按显示列取纯文本（宽字符整字保留）与多行拼接、行尾裁剪
- [x] 1.3 实现单行选区高亮：进入压背景、区间内 SGR 后重压、离开恢复原背景（含 48;5 / 48;2 / 16 色 / 49）
- [x] 1.4 实现缓冲裁剪后的选区平移，整段越界时返回空
- [x] 1.5 `line-buffer.ts` 增加 `getBufferWindowWithIndex` / `takeConversationTailWithIndex`，返回首行下标与已提交行数；原函数复用之
- [x] 1.6 新增 `test/render-fullscreen/selection.test.js`：归一化、方向、列区间、宽字符、多行、高亮恢复、平移

## 2. renderer 集成

- [x] 2.1 `app-renderer.ts` 持有选区状态与拖拽锚点，`buildWindow` 返回带索引的窗口
- [x] 2.2 实现 `beginSelection` / `updateSelection` / `endSelection` / `clearSelection` / `hasSelection`，并暴露为 `AppRenderer` 的可选端口
- [x] 2.3 `finishFrame` 在会话行合成前叠加选区高亮；浮层打开时跳过（dim 与浮层互斥）
- [x] 2.4 `endSelection` 返回 `extractSelectionText` 结果；空选区返回 null
- [x] 2.5 缓冲裁剪时平移选区；`renderInitial` / 破坏性重建清空选区
- [x] 2.6 测试：滚动后重投影、浮层打开不绘制、resize/重建清空、pending 不可选

## 3. 指针路由与接线

- [x] 3.1 `types/pointer.ts`：`TranscriptAction` 增加 `select`；`PointerHandler` 增加可选 `handleSelection`
- [x] 3.2 `pointer-router.ts`：down 命中窗口区域时开始拖拽且不派发 activate；move 更新选区并跳过 hover；up 结束派发
- [x] 3.3 `resolveTrackingMode`：存在 `handleSelection` 的区域按 move 上报
- [x] 3.4 窗口发布 `transcript/select` 区域；浮层打开时不发布
- [x] 3.5 `main.ts`：注册选区 handler，`endSelection` 结果写剪贴板，失败 emit 本地提示
- [x] 3.6 `input-event-controller.ts`：Esc 先清除选区，再走既有顺序
- [x] 3.7 测试：拖拽 start/move/end、拖拽期间无 hover/activate、修饰键与越界仍继续、Esc 清选区

## 4. 验证与文档

- [x] 4.1 运行 `npm run typecheck`、`npm test`、`node --check`、`git diff --check`、`openspec validate --all --strict`
- [x] 4.2 `docs/tui-architecture.md` 补选区坐标模型、拖拽阶段与复制出口；`AGENTS.md` 交互验证清单补一条
- [ ] 4.3 手工走查：拖选高亮、松手复制、滚动跟随、回看选区、浮层打开/关闭、Esc 清除、resize、窄终端、宽字符与 diff 行

## 5. 边界自动滚动

- [x] 5.1 `app-renderer.ts`：`updateSelection` 记录原始指针并返回边界意图；`scrollViewport` 支持步长，拖拽中滚动后按新窗口重钳制选区头
- [x] 5.2 `types/render.ts` / `render-coordinator.ts`：`scrollViewport` 增加可选步长，`scrollTranscript` 返回是否真的滚动
- [x] 5.3 新增 `src/app/pointer/selection-autoscroll.ts`：50ms 一行的 tick 起停，滚不动即停
- [x] 5.4 `main.ts`：move 时按边界意图起停自动滚动，release / Esc / shutdown 停止
- [x] 5.5 测试：边界意图、越界钳制、滚动后重钳制、释放后不再跟随、tick 起停与到边界停止

## 6. 滚轮与拖选脱离 UI 鼠标交互开关

- [x] 6.1 `app-renderer.ts`：`resolveTranscriptHitArea` 不再读 `mouseInteractionEnabled`，只保留窗口高度判定
- [x] 6.2 `scroll-bottom-slot.ts`：去掉 `mouseInteractionEnabled` 选项，「回到底部」恒定可命中
- [x] 6.3 `frame-layout.ts`：不再把设置传给槽位
- [x] 6.4 测试：关闭设置时仍产出滚轮 + 选区区域、控件仍可点
- [x] 6.5 spec delta：`fullscreen-transcript-viewport`、`pointer-region-dispatch`、`terminal-mouse-list-interaction` 三处契约同步
