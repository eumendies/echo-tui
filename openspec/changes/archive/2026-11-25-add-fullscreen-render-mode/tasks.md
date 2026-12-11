## 1. 配置项与持久化

- [x] 1.1 在 `src/config/app-settings-config.ts` 的 `AppSettings` 增加 `renderMode: 'inline' | 'fullscreen'`，默认 `inline`，实现 `ui.renderMode` 归一化（非法值单独回退）、草稿校验与 `writeAppSettings` 写入；该字段不进 `AppRenderPreferences`（不属于热重绘偏好）
- [x] 1.2 在 `src/commands/config/state.ts` 的常规行集合加入 `renderMode` 行，并在 `src/commands/config/handler.ts` 实现 Enter/Left/Right 在 `inline` 与 `fullscreen` 间切换草稿
- [x] 1.3 在 `src/render/footer/config-surface.ts` 增加“渲染模式”行的标签（就地渲染 / 全屏渲染）与说明 hint（使用 alternate screen、需要重启生效）
- [x] 1.4 更新 `test/config/app-settings-config.test.js` 覆盖默认值、非法值回退、写入保留未知字段；更新 `test/render/config-surface.test.js` 与 `test/render/surface-golden.snapshot.js` 中受新增行影响的指纹

## 2. 终端 alternate screen 生命周期

- [x] 2.1 在 `src/terminal/ansi.ts` 增加 `enterAlternateScreen()`（`?1049h`）与 `leaveAlternateScreen()`（`?1049l`）
- [x] 2.2 扩展 `setupTerminal(input, output, {fullscreen})`：仅在 `fullscreen` 且 stdout 为 TTY 时于初始化阶段进入 alternate screen；`cleanup()` 按 `disableMouseTracking → disableBracketedPaste → leaveAlternateScreen → showCursor + reset` 顺序收尾，保持幂等
- [x] 2.3 调整 `src/app/main.ts`：启动时读取一次 `ui.renderMode` 并同时传给 `setupTerminal` 与后端工厂；`performShutdown` 在 fullscreen 模式下跳过 `cleanup()` 之后的 `output.write('\n')`；诊断首行改写到 stderr
- [x] 2.4 更新 `test/terminal/tty.test.js`：覆盖 fullscreen 进入/退出序列顺序、非 TTY 不进入、重复 cleanup 只执行一次、鼠标与 bracketed paste 关闭先于离开 alt screen

## 3. 行缓冲与整帧绘制（纯函数层）

- [x] 3.1 新建 `src/render-fullscreen/line-buffer.ts`：追加已提交内容、批量重建、尾部窗口切片、上限裁剪与 `clamp` 辅助，上限默认按 `historyRenderLineLimit` 推导并收敛到实现定义的硬上限
- [x] 3.2 新建 `src/render-fullscreen/screen-painter.ts`：输入 `rows`、上一帧行数组与新帧行数组，输出单次写入字符串（hide cursor、逐行 diff、变化行覆写并 `clearEndOfLine`、末尾定位与按需 show cursor），帧恒为 `rows` 行
- [x] 3.3 新建 `src/render-fullscreen/viewport.ts`：`offset`（距底部）、`follow` 判定、步长滚动、`clamp`、重建后归零
- [x] 3.4 新增 `test/render-fullscreen/line-buffer.test.js`、`screen-painter.test.js`、`viewport.test.js`：覆盖帧恒等 `rows`、未变行不重写、行尾清理、安全宽度、超上限丢头、跟随与回看边界

## 4. 全屏后端与组合根接线

- [x] 4.1 新建 `src/render-fullscreen/footer-layout.ts`：作为全屏 footer 入口集中复用 inline surface 渲染（含垂直预算与帧组合），并在注释中标注为后续 fullscreen surface 重做的替换点
- [x] 4.1b 把未提交尾部从 footer 移出：`renderFooterLayout` 新增 `suppressPendingPreview`，fullscreen 在跟随态将 pending 接在已提交投影之后进入会话窗口，回看态不显示；footer 高度因此不随流式内容抖动
- [x] 4.2 新建 `src/render-fullscreen/app-renderer.ts` 实现 `AppRenderer`：复用 `sanitizePendingDisplayText`、`StreamingLiveRenderer`、`ShellLiveRenderer`、`renderRecords` 的 block 投影与 `renderBudgetedTranscriptLines`，把输出目标换成行缓冲 + 整帧绘制，`clearFooter()` 改为 no-op
- [x] 4.3 按 D11 在 `src/render-fullscreen/transcript-projection.ts` 复制 projection bookkeeping（前缀逐出、main/BTW 投影身份切换、parallel run 跟踪与过滤）并注明与 inline 的同源关系；不抽取共用模块、不改 inline 私有结构
- [x] 4.4 新建 `createFullscreenAppRenderer` 并由组合根按 `ui.renderMode` 选择后端，inline 工厂签名与默认行为保持不变
- [x] 4.5 全屏渲染入口 `renderResizeRecovery` 按当前宽度重建行缓冲并整帧重绘，不输出清 scrollback 序列；BTW、子 Agent 视图切换与 `/resume`、Undo 复用同一路径
- [x] 4.6 新增 `test/render-fullscreen/app-renderer.test.js`：覆盖首帧、append、流式提交、shell 收尾、owner 切换与重建，断言退出后不残留旧帧

## 5. 垂直预算与光标/鼠标坐标系

- [x] 5.1 在 `src/types/render.ts` 为 `FooterPointerSnapshot` 增加可选 `originRow`（1-based footer 首行）与可选屏幕绝对坐标的视口滚轮区域类型；`RenderState` 只增加可选的 `mouseInteractionEnabled`，不新增 fullscreen 专属必填字段
- [x] 5.2 在 fullscreen `app-renderer.ts` 计算并上报 `originRow`、footer 相对 `cursorRow`/`cursorColumn`，普通输入态在 composer 逻辑位置显示光标，不可编辑 surface 保持隐藏
- [x] 5.3 在 `src/app/footer-pointer-controller.ts` 优先采用 `originRow`（跳过 CPR），无该字段时保持既有 CPR 校准；命中与 hover 去重语义不变
- [x] 5.4 新增 `test/app/footer-pointer-controller.test.js` 用例：`originRow` 存在时不发 CPR、区域命中换算正确；缺失时回退旧路径

## 6. 视口回看与滚轮路由

- [x] 6.1 fullscreen `app-renderer.ts` 每帧上报覆盖会话窗口的视口滚轮区域（屏幕绝对行号 + 列范围），inline 永不提供
- [x] 6.2 在 `src/terminal/tty.ts` 拆分鼠标模式：基础（`1000 + 1006`）与移动追踪（`1003 + 1006`），支持同值去重与退出清理
- [x] 6.3 `src/app/footer-pointer-controller.ts` 增加视口滚轮路由：footer 区域优先、未命中再命中视口区域、都未命中则消费不动作；fullscreen 无命中区域时保持基础 tracking
- [x] 6.4 在 `src/app/main.ts` 接线：注入视口滚动回调到 pointer controller，调用 fullscreen 后端的视口滚动并触发重绘；inline 模式下该回调不生效
- [x] 6.5 扩展 `test/app/footer-pointer-controller.test.js` 与 `test/render-fullscreen/viewport.test.js`：覆盖滚动步长、边界钳制、footer 区域优先、tracking 模式降级与关闭设置后清除区域

## 7. 等价性与回归验证

- [x] 7.1 新增 `test/render-fullscreen/inline-parity.test.js`：同一 `RenderState` 下 footer 行序列逐行相等、帧组合贴底、记录只进入会话窗口；重做某 surface 时把对应断言移入白名单
- [x] 7.2 断言 fullscreen 帧每次写入的行数不超过 `rows`、每行 `displayWidth ≤ safeRenderWidth(columns)`，`rows = 12` 时高 command surface 仍保留至少 3 行会话窗口
- [x] 7.3 运行 `npm run typecheck`、`npm test` 与 `find bin src test scripts -name '*.js' -exec node --check {} \;`，确认既有 inline 基线未变化（仅 `config-general` 指纹因新增行更新）
- [x] 7.4 修复窄终端下 status line 被整行压成单色的问题：宽度不足时改为按 `rate → title → approval → dir → ctx` 逐段降级、每步重试左右对齐并保留分段样式；新增 `test/render/status-line-degradation.test.js` 与 `status-line-segments` delta spec
- [x] 7.5 修复滚动时行内容错位：整帧绘制改为逐行绝对光标定位，并在 fullscreen 进入 alternate screen 时关闭 DECAWM、退出前恢复；新增「超宽行不移位后续内容」回放测试
- [x] 7.6 按 review 修复 6 项：TTY 统一判定（非交互回落 inline）、面板预算端口与 renderer 共用、回看补偿改用实际追加行数、`/config` 渲染模式双向切换与重启提示、状态栏兜底不复活已关闭段、无可点击区域时只开基础鼠标报告
- [x] 7.7 按复审修复 3 项：缓冲上限在重建/追加之前应用（调大预算首次重建即生效）、常规页与状态栏子面板共用保存反馈、渲染模式左右键改为双向切换；行缓冲只拼接可容纳尾部以承受超大单批输入

## 8. 文档与规格收口

- [x] 8.1 更新 `AGENTS.md`：把「must not switch to alternate screen」限定为 inline 模式，声明 fullscreen 模式使用 alternate screen 与既有终端清理路径
- [x] 8.2 更新 `docs/tui-architecture.md`：补充渲染后端分层（纯计算底座 / inline 冻结 / fullscreen 分叉）、alternate screen 生命周期、行缓冲与帧绘制、视口与滚轮路由
- [x] 8.3 更新 `docs/configuration.md`：新增 `ui.renderMode` 条目、生效时机与 fullscreen 回看上限说明
- [x] 8.4 在 proposal/design 中登记「13 处既有 SHALL NOT alternate screen 条款仅在默认 inline 下成立」，并把它列为后续默认值翻转 change 的前置任务

## 9. 手工 TTY 走查

> 本节无法在 CI 或沙箱中自动执行（PTY 不可用），已由人工在真实终端完成。自动替代覆盖：
> `test/terminal/tty.test.js` 锁定 alternate screen 进出序列与清理顺序、
> `test/app/main.test.js` 锁定 `ui.renderMode` 的后端选择与 `setupTerminal` 参数、
> `test/render-fullscreen/*` 锁定帧形状、宽度、视口语义与两后端等价性。

- [x] 9.1 `npm start` 且 `ui.renderMode=inline`：确认既有交互、footer 重绘、resize、slash command 与退出行为完全不变
- [x] 9.2 切到 `ui.renderMode=fullscreen` 重启：确认进入/离开 alternate screen 正确，`Ctrl+C`、`Ctrl+D`、`kill` 与更新流程后宿主机屏幕与光标恢复正常
- [x] 9.3 走查交互矩阵：输入编辑与 `Ctrl+J`、流式响应、tool call/result、`apply_patch` 审批、`ask_user_questions` 输入、`/config`、`/resume`、`/diff`、`/mcp`、`/skills`、`Ctrl+O` 子 Agent 视图、`/btw`、resize 与 `@` 文件选择器
- [x] 9.4 走查滚轮回看：会话窗口滚轮滚动、到达边界、回看时继续输出、滚回底部恢复跟随、footer 右栏滚轮仍优先、关闭鼠标设置后恢复终端原生行为
