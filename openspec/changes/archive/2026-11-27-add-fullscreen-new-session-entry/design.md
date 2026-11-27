## Context

fullscreen 的会话切换浮层只有三层：`SessionPickerController` 持有候选与焦点并产出 `ListPopoverSnapshot`，`render-fullscreen/overlay/status-line-popover.ts` 与模型、推理强度浮层共用同一份渲染，组合根（`src/app/create-app.ts`）通过 `switchSession` 承担会话切换事务。控制器目前把候选直接映射成快照条目，`activate` / `Enter` 都收敛到 `onSwitch(sessionId)` 一个出口。

新建会话在状态层已有完整实现：`AppContext.clearTranscriptRecords()` 会清空 records、压缩状态、排队消息、历史会话引用，把模型与推理强度回退到全局默认并清空内存授权；`CommandHost.transcript.clear()` 在其上补 `clearContextUsage` 与整屏重建，`/clear` handler 另在切换前停止离开会话的后台任务。因此本变更只需要一个新的提交出口和一行列表内容，不需要新的状态事务。

约束：通用列表快照协议 `ListPopoverSnapshot` 同时服务模型与推理强度浮层；渲染器按 `selectedIndex` 与条目下标一一对应地发布命中区域；inline 后端不投影该浮层。

## Goals / Non-Goals

**Goals:**

- 会话切换浮层顶部固定提供一行「＋ 新建会话」，与历史会话同处一个候选列表、同一套键盘与滚轮语义。
- 打开浮层时默认焦点仍落在「当前」会话行，动作行不抢初始焦点。
- 新建复用 `/clear` 的会话切换事务，不引入第二套清理顺序。
- 渲染层、指针区域协议、通用快照协议零改动。

**Non-Goals:**

- 不在浮层里增加删除、重命名、搜索等其它动作行。
- 不给 inline 后端增加会话入口或新建入口（inline 仍只用 `/clear`）。
- 不引入二次确认面板，不改变 `/clear` 自身的确认语义。
- 不改动会话 journal、索引与 settings sidecar 的格式。

## Decisions

### 动作行作为候选列表的哨兵首行

内部候选从 `SessionPickerCandidate[]` 改为判别式行数组 `PickerRow = {kind: 'new'} | {kind: 'session', …}`，`open()` 时拼成 `[{kind: 'new'}, …sessions]`。快照仍只输出 `ListPopoverSnapshot`，`items` 与内部行严格同序，`selectedIndex` 即内部下标，`activate(index)` 不需要任何映射。渲染器因此完全不用改。

替代方案与取舍：

- 给 `ListPopoverSnapshot` 增加独立动作行字段：渲染器要单独排版、算高度并在 `select` 与动作下标之间做映射，收益不值。
- 用浮层内按键（如 `n`）触发：与现有「非导航键先关闭再透传」的语义冲突，且不可发现。
- 在底部追加动作行：现有下标不变、测试改动最小，但 `End` 会落到新建动作上，且动作行读起来像列表尾注而非入口。选择顶部。

### 默认焦点落在当前会话，不落在动作行

初始焦点沿用既有规则（当前会话所在行；当前会话不可见时落首个会话行），在拼接动作行后整体 +1。动作行不对应任何会话身份，若作为默认焦点，Enter 会直接清空当前视图。

`Home` / `End` 语义保持「跳到列表首行与末行」：`Home` 落在动作行，`End` 落在最后一个会话。这是用户显式跳转的选择，不属于误触路径。

### 提交出口拆成 `onSwitch` 与 `onNewSession`

控制器新增 `onNewSession` 端口，`commit()` 按行类型分派：动作行先 `close()` 再 `onNewSession()`，会话行维持既有 `onSwitch(sessionId)`。两个端口都不返回结果，失败处理仍留在组合根。

组合根新增 `startNewSession()`，形状对齐 `switchSession`：先取 `leavingSessionId`，再 `commandHost.transcript.clear()`，最后 fire-and-forget `stopSessionTasks(leavingSessionId)`。之所以先取身份，是因为 `clear()` 会把 session 指针解绑，之后再也查不到离开会话的后台任务归属。之所以不在组合根新增端口方法，是因为 `/clear` 的 handler 路径需要 `await` 停止任务，两条路径的时序语义不同，合并会把 `await` 语义强加给浮层提交（提交路径同步完成，重绘不等待清理）。

### 空候选不再拒绝打开

动作行恒可用，因此「当前目录没有可切换会话」既不是失败也不是提示理由：浮层照常打开，列表只有一行动作行。既有拒绝提示与该场景在 spec 中一并移除。

### 不增加二次确认

`/clear` 的确认面板是为「清空当前会话」设计的兜底；新建会话不清除任何已落盘数据——有记录的会话在首次写入时即已持久化，用户可以在同一个浮层里立刻切回。动作行默认也不是焦点，因此不构成误触路径。

## Risks / Trade-offs

- [下标整体 +1 会让既有断言批量失效] → 一次更新 `test/app/session-picker-controller.test.js` 的快照与点击下标、`test/app/ui-mode-composition.test.js` 的 `select` 下标，并核对 `main-session-picker-scenario.js` 中「当前会话下移一项」的语义仍然成立。
- [焦点落在动作行会误清空视图] → 默认焦点固定当前会话行，动作行只能通过显式移动或 `Home` 到达。
- [先 `clear()` 后取身份会导致后台任务成为孤儿] → 先取 `leavingSessionId` 再清理，顺序写进实现与测试。
- [动作行挤占一个可见会话行] → 浮层容量上限不变，动作行占用一格，溢出区间行随 `items.length` 自动包含它。
- [空列表不再给出提示] → 动作行标签本身表达了「此处可用」，且会话列表为空时无任何历史会话可提示。
- [inline 与 headless 路径行为漂移] → 两个后端都不经过该控制器，`/clear` 语义保持不变。
