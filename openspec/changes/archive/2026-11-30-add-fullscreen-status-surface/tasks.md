## 1. Status surface 投影与渲染

- [x] 1.1 新增 `src/render-fullscreen/footer/status-surface.ts` 的纯投影：页签、header/footer、正文视觉行、可见窗口、位置提示与 `maxScroll`
- [x] 1.2 实现全宽贴底 renderer：无 choice card 边框、主题底色、宽屏双列运行信息/账户用量、窄屏堆叠
- [x] 1.3 复用现有 `StatusCommandSurface` 数据投影概览、压缩摘要和 Todo，不新增查询或 surface 字段
- [x] 1.4 在 `renderFullscreenFooterSurface` 分派 `kind === 'status'`，使用完整 footer 预算且不插入首行槽位
- [x] 1.5 为可见页签发布点击候选，为正文发布滚轮候选；极小终端退化为单行尺寸提示

## 2. 滚动、键盘与指针

- [x] 2.1 让 fullscreen status 的滚动 metrics 与 `projectStatusSurface` 共用同一份正文高度/上界推导
- [x] 2.2 `StatusCommandHandler` 用 `Tab` / `Shift+Tab` 切页，删除 `←` / `→` 切页分支
- [x] 2.3 放开 fullscreen 概览页正文滚动；inline 继续通过零上界保持现有卡片行为
- [x] 2.4 新增 status 页签指针目标，`handlePointer` 切换页面；`handleWheel` 滚动当前页正文
- [x] 2.5 更新 status 键位提示为 `Tab / Shift+Tab`，并处理窄宽度降级

## 3. 测试

- [x] 3.1 覆盖 120×24、80×24、41×12 和极小终端的全宽 surface、transcript 保底与安全宽度
- [x] 3.2 覆盖概览宽屏双列、窄屏堆叠、账户 loading/error/empty 与运行字段顺序
- [x] 3.3 覆盖概览、压缩摘要和 Todo 的滚动、位置提示、分页和切页后阅读位置恢复
- [x] 3.4 覆盖 Tab / Shift+Tab 切页，并断言左右键不再切页；覆盖刷新与 Esc/Enter/q 关闭
- [x] 3.5 覆盖页签点击、surface 正文滚轮、transcript 滚轮分流和 `ui.mouseInteractionEnabled` 门控
- [x] 3.6 回归 inline status card、现有账户异步结果隔离和无 transcript 写入

## 4. 文档与验证

- [x] 4.1 更新 `docs/tui-architecture.md` 中 fullscreen status surface、滚动 metrics 与 Tab 键位职责
- [x] 4.2 运行 `npm run typecheck`
- [x] 4.3 运行 `npm test`
- [x] 4.4 运行 `find bin src test scripts -name '*.js' -exec node --check {} \;`
- [x] 4.5 运行 `openspec validate --all --strict` 与 `git diff --check`
- [ ] 4.6 真实终端走查：120×24、80×24、41×12、宽屏双列、长摘要/Todo、概览滚动、Tab 切页、页签点击、surface 滚轮、transcript 滚轮、Esc 关闭与 inline 回归
