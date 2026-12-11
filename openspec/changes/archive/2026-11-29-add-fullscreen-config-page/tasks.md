## 1. 共享状态与 4 Tab

- [x] 1.1 `FullscreenConfigCommandHandler` 组合共享 `ConfigCommandHandler`：启动时接管 session，页面级事件自行处理，其余事件原样委托；不复制领域状态机
- [x] 1.2 共享 `ConfigCommandHandler` 保持现有 `start`/`handleEvent` 契约与 inline 行为
- [x] 1.3 `ConfigTabId` 收缩为 `general | models | tools | appearance`；`CONFIG_TABS` 4 项；沙箱改为常规 Tab 的子视图槽位
- [x] 1.4 常规行集合新增 `sandbox` 入口行（摘要：档位/网络/路径数），Enter 打开沙箱子面板；`getGeneralConfigGroups()` 提供分组投影（会话与界面 / 上下文与预算 / 工具与审批 / 项目与提示词 / 状态栏 / 沙箱 / 保存）
- [x] 1.5 dirty 聚合、放弃确认与 Tab strip 状态改为 4 Tab，沙箱 dirty 计入常规 Tab 并仍在确认中列出「沙箱」

## 2. 主题预览数据

- [x] 2.1 `CommandThemeInfo` 增加可选完整 `TuiTheme`，inline 渲染忽略
- [x] 2.2 `settings-command-ports.ts` 的 `listThemes()` 用 `readBuiltinTheme()` 投影完整主题；外观页复用主界面 markdown/tool pair/composer/status 渲染，高度不足时优先保留 markdown 与 composer/status
- [x] 2.3 更新主题 fixture 与配置渲染测试，确认 inline 输出不变

## 3. fullscreen handler

- [x] 3.1 新增 `src/commands/fullscreen/config-command-handler.ts`：组合共享 `ConfigCommandHandler`，持有页面级焦点与常规内联编辑状态
- [x] 3.2 常规页按键映射：分组层 ↑↓/→/Enter/Esc，字段层 ↑↓/←/Esc，数值行 Enter 内联编辑（TEXT/BACKSPACE/Enter/Esc），入口行打开子页面
- [x] 3.3 模型/工具/外观/系统提示词/状态栏/沙箱/放弃确认事件委托共享 handler；分页/滚动经受控视图端口
- [x] 3.4 `createFullscreenCommandHandlers` 按命令名替换 `config`；inline 路径不变

## 4. 页面渲染器

- [x] 4.1 新增 `src/render-fullscreen/surfaces/config-page.ts`（或目录）：外壳、4 Tab strip、规则、状态行、键位行、极小终端降级
- [x] 4.2 常规页：分组列表 + 字段区 + 内联编辑光标 + 入口行 + 错误/反馈 + 组内窗口
- [x] 4.3 模型页：左 Provider 列表 + 右只读详情/表单/子页面；保存行与错误反馈
- [x] 4.4 工具页：分组开关列表 + 保存行；外观页：主题列表 + 示例会话预览（含 composer 与状态栏）
- [x] 4.5 子页面：系统提示词（menu/read/edit/confirm）、状态栏开关、沙箱、放弃确认、错误页
- [x] 4.6 `isPageSurface` / `pageSurfaceBodyHeight` / `renderPageSurface` 纳入 `config`；`surfaceScrollMetrics` 的 systemPrompt read 按 presentation 分派面板/页面几何
- [x] 4.7 inline `config-surface.ts` 更新为 4 Tab 与沙箱入口行，其余视图保持

## 5. 测试

- [x] 5.1 新增 `test/commands/fullscreen-config-command-handler.test.js`：4 Tab、分组焦点、内联编辑校验、沙箱入口、模型子页面委托、Esc 层级、未保存放弃确认
- [x] 5.2 新增 `test/render-fullscreen/config-page.test.js`：外壳/4 Tab、常规分组/焦点/内联光标、模型列表+详情（含无 effort provider）、工具、外观预览、子页面、极小终端、页面预算、read 上界与 edit 光标窗口对拍
- [x] 5.3 更新 `test/commands/config-command-handler.test.js` 与 `test/render/config-surface.test.js`：4 Tab、沙箱入口、既有行为断言
- [x] 5.4 更新 `test/app/main.test.js` 等 Tab 期望；重生成 `test/render/surface-golden.snapshot.js` 的 config 指纹
- [x] 5.5 既有模型/沙箱/系统提示词语义用例保持通过（允许 Tab 措辞变化）

## 6. 文档、清理与验证

- [x] 6.1 `docs/tui-architecture.md`、`docs/configuration.md`：4 Tab、沙箱分组、页面外壳、fullscreen handler 归属、完整主题预览
- [x] 6.2 删除 `config-fullscreen-demo.js`、`scripts/demos/config-{providers,settings,system-prompt}.js` 与 `test/demo/config-*.test.js`
- [x] 6.3 `npm run typecheck`
- [x] 6.4 `npm test`
- [x] 6.5 `find bin src test scripts -name '*.js' -exec node --check {} \;`
- [x] 6.6 `openspec validate --all --strict` 与 `git diff --check`
- [x] 6.7 真实终端手工走查：fullscreen 下 4 Tab、常规分组焦点与内联编辑、模型列表+详情、工具、外观预览与应用、系统提示词/状态栏/沙箱/放弃确认、resize 与极小终端；切回 inline 验证 4 Tab、沙箱入口与既有键盘语义
