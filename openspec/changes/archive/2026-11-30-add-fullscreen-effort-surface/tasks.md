## 1. 类型与命令层

- [x] 1.1 新增 `EffortCommandSurface`、`EffortCommandOption` 并加入 `CommandSurface` 联合与聚合导出。
- [x] 1.2 在 `FooterMouseTarget` 增加 `command_effort_index`，为轨道/标签预览提供稳定语义目标。
- [x] 1.3 导出共享 effort 的显示标签、档位说明和 error surface，供 fullscreen handler 复用。
- [x] 1.4 新增 `FullscreenEffortCommandHandler`：无参数打开 effort surface，带参数与错误路径委托共享 handler，方向键预览、Enter 应用、Esc 取消、指针只预览。
- [x] 1.5 在 `createFullscreenCommandHandlers()` 中替换 `effort`，inline 继续保留共享 handler。

## 2. 渲染与分派

- [x] 2.1 新增 `src/render-fullscreen/footer/effort-surface.ts`：无边框全宽面板、标题/当前徽标、渐变轨道、档位标签、说明、提示与极小终端降级。
- [x] 2.2 按 `ui.mouseInteractionEnabled` 发布轨道与标签的 `command_effort_index` 点击候选，行/列不越界。
- [x] 2.3 在 `renderFullscreenFooterSurface` 中按 `kind === 'effort'` 分派，保留 transcript 并禁用 composer/status line。
- [x] 2.4 为共享 renderer、surface hint 和测试 fixture 补 `effort` 分支，保证联合类型完整；inline 不打开该 surface。

## 3. 测试

- [x] 3.1 新增 handler 测试：无参数打开、方向键预览、首尾停住、Enter 应用/关闭、Esc 取消、保存失败、配置错误、参数委托和无效指针。
- [x] 3.2 新增 renderer 测试：宽屏完整轨道/标签/说明、applied 与 selected 分离、窄屏单标签、极小终端、鼠标开关、安全宽度与 transcript 保底。
- [x] 3.3 更新命令覆盖测试，确认 fullscreen 替换 `effort` 而共享 `EffortCommandHandler` 仍无 pointer。

## 4. 文档与验证

- [x] 4.1 更新 `docs/tui-architecture.md` 的 effort surface kind、模块表和 fullscreen surface 说明。
- [x] 4.2 运行 `npm run typecheck`、针对性测试、`npm test`、`find bin src test scripts -name '*.js' -exec node --check {} \;` 和 `git diff --check`。
- [x] 4.3 运行 `openspec validate add-fullscreen-effort-surface --strict`，确认 spec 与实现一致。
- [ ] 4.4 真实终端验证 fullscreen `/effort` 的面板、鼠标轨道预览与 Enter/Esc；当前非交互环境未执行。
