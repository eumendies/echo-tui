## 1. 浮层抽象：矩形 + 类型

- [x] 1.1 `src/types/fullscreen-popover.ts`：新增 `NoticePopoverSnapshot`（`kind: 'notice'`、等级、主行、可选说明）并加入 `FullscreenPopoverSnapshot` 联合；保持「一帧至多一个浮层」的注释不变
- [x] 1.2 `src/render-fullscreen/frame-layout.ts`：`FullscreenOverlay` 增加 `kind: 'blocking' | 'floating'` 与可选 `columnStart`；仅 `blocking` 产出 `transcriptDim`、`overlayRegions` 与 `showCursor: false`
- [x] 1.3 `src/render-fullscreen/frame-layout.ts`：按快照 `kind` 分派 `status-line-picker` 与 `notice` 两种浮层实现，瞬态型不因 `commandSurface` 存在而被跳过
- [x] 1.4 `src/render-fullscreen/app-renderer.ts`：`finishFrame()` 里「有浮层就跳过选区高亮 / 清空会话区域」的判断改为按 `kind` 判定
- [x] 1.5 测试：瞬态型浮层下选区高亮仍绘制、会话选区与视口滚轮区域仍发布、遮挡型行为完全不变

## 2. 按列截断的合成原语

- [x] 2.1 新增 `src/render-fullscreen/overlay/line-slice.ts`：`truncateStyledLine(line, columns)` 按显示列截断并补齐到精确列宽，宽字符跨界整字丢弃，输出前恢复行内背景，不把未闭合样式带出函数
- [x] 2.2 新增 `test/render-fullscreen/line-slice.test.js`：纯文本、带前景/背景样式、CJK 与 emoji 跨界、样式切换处、空行、超长与超短行
- [x] 2.3 `composeFullscreenFrame()` 的浮层合成分两条路径：遮挡型保持整行替换；瞬态型 = 截断左侧片段 + 复位 + 卡片行
- [x] 2.4 测试：左侧片段颜色与背景不变、宽字符跨界不产生半字、行宽不超过安全渲染宽度、关闭后整行恢复

## 3. 通知卡片渲染

- [x] 3.1 新增 `src/render-fullscreen/overlay/notice-popover.ts`：右下角定位、宽度上限 44 列与窄屏降级、高度受 `windowRows` 限制、内边距与说明行的降级顺序
- [x] 3.2 复用 `src/render/layout.ts` 与 `src/render/footer/text.ts` 的 `wrapTextToWidth`、`clampPlainText`、`padVisibleText`、`displayWidth`，并 `sanitizeTerminalText` 净化文本；不保留 demo 里的自实现宽度与折行
- [x] 3.3 等级到主题的映射：竖条与图标用 `success` / `accent` / `warning` / `danger`，底色沿用 `codeBackground`，标题 `text`、说明 `muted`
- [x] 3.4 测试：右下对齐、上下内边距、矮窗口丢内边距、窄屏折行、说明行被丢弃时正文完整、`windowRows === 0` 时不绘制、控制字符被净化

## 4. 控制器与 activity tick

- [x] 4.1 新增 `src/app/notice-popover-controller.ts`：`show` / `tick(elapsedMs, visible)` / `getSnapshot` / 是否有通知；单槽替换、按等级取驻留时长、冻结与到期回调
- [x] 4.2 `src/app/main.ts`：创建控制器并把 `getActivePopover` 组合为「输入仲裁快照 ?? 通知快照」
- [x] 4.3 `src/app/main.ts`：`tickActivity()` 在可见时推进计时，到期返回 true 时请求一次重绘；不新增定时器，不改 `renderTimedActivity` 的门控
- [x] 4.4 测试：替换重置时长、visible 为 false 时不递减、到期只上报一次、`getSnapshot` 形状、非 fullscreen 后端不创建控制器

## 5. notice-emitter 升级

- [x] 5.1 `src/app/local-notice-emitter.ts` 重命名为 `src/app/notice-emitter.ts`：`createNoticeEmitter` 暴露 `record` / `notify` / `drain`；`record` 语义与今天的 `emit` 完全一致
- [x] 5.2 `notify` 立即投影、不排队；`notifySink` 为空时回退为 `record`（拼接 `detail`，warning/error 按 `error` role）；会话身份校验留在 `record` 的入队/排空路径
- [x] 5.3 迁移既有调用点：后台任务完成与运行期错误、授权 sidecar 失败改为 `record`（文案与角色不变）
- [x] 5.4 `test/app/local-notice-emitter.test.js` 迁移为 `test/app/notice-emitter.test.js`：保留全部队列断言，新增「notify 走浮层」「无浮层回退记录」「会话切换丢弃」三类断言
- [x] 5.5 `src/types/command/host.ts` 与 `src/app/command/command-host.ts` 增加通知端口，`copy-command-handler` 的复制成功改用该端口
- [x] 5.6 `src/app/main.ts` 的选区复制：成功 `notify` success、失败 `notify` warning；`StatusLinePopoverController.onError` 改为 `notify` error
- [x] 5.7 测试：`/copy` 成功后无 transcript 记录、inline 后端回退为记录、模型切换失败走瞬时通知

## 6. provider 重试迁移

- [x] 6.1 `src/agent/loop-runtime/agent-loop-runtime.ts`：`commitProviderRetry` 不再 `recordRegion.push`，只保留回调
- [x] 6.2 `src/app/assistant-turn-runner.ts`：`onProviderRetry` 改为 `notify` warning，不再 `appendRecord` 与 `renderRecords`
- [x] 6.3 `src/app/btw-conversation-controller.ts`：`onProviderRetry` 改为 `notify`，不再追加 BTW 记录
- [x] 6.4 确认 `src/agent/loop-runtime/subagent-loop-runtime.ts` 保持现状（记录不落盘、不渲染），并在注释里写明理由
- [x] 6.5 更新受影响断言：`test/app/assistant-turn-runner.test.js`（重试不再产生 `local_notice`）、`test/app/btw-conversation-controller.test.js`（重试只触发通知与重绘）
- [x] 6.6 新增断言：同一 turn 内多次重试后提交的 records 与未重试时一致，会话恢复后不出现重试记录

## 7. 收尾：demo 退役与文档

- [x] 7.1 把 `test/demo/notice-popover.test.js` 的视觉基线迁移为真实渲染断言（`test/render-fullscreen/notice-popover.test.js`），删除 `scripts/demos/notice-popover.js`、`notice-popover-demo.js` 与 `test/demo/notice-popover.test.js`
- [x] 7.2 `docs/tui-architecture.md`：补充两种浮层类型与合成差异、通知双通道、`getActivePopover` 的组合来源、计时冻结规则、provider 重试不再落盘
- [x] 7.3 `ROADMAP.md`：把「local notice 全部用 popover 通知来替代」改写为按「瞬时 / 可追溯」分流的表述
- [x] 7.9 把 `status-line-popover.ts` 移入 `render-fullscreen/overlay/`，`footer/` 只保留 footer 逐行内容；同步架构文档的目录职责
- [x] 7.4 `npm run typecheck`
- [x] 7.5 `npm test`
- [x] 7.6 `find bin src test scripts -name '*.js' -exec node --check {} \;`
- [x] 7.7 `openspec validate --all --strict` 与 `git diff --check`
- [ ] 7.8 真实终端手工走查：`/copy` 成功与失败、拖选复制成功与失败、模型切换失败、重试通知在流式期间出现并消失、菜单/审批打开时通知冻结并在关闭后继续、矮窗口与窄终端降级、拖选跨越卡片区域
