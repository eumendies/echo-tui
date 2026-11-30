## 1. Fullscreen context renderer

- [x] 1.1 新增 `src/render-fullscreen/footer/context-surface.ts`，复用 `context-surface/shape.ts` 的分类投影与 token 格式化
- [x] 1.2 实现全宽、无边框、主题底色的 context surface：标题、来源、总览、分类明细、关闭提示
- [x] 1.3 实现安全内宽 72 列的宽屏双栏与窄屏堆叠布局
- [x] 1.4 实现 16 行上限、`MIN_TRANSCRIPT_ROWS` 保底、固定裁剪顺序和极小终端单行降级

## 2. Fullscreen 分派

- [x] 2.1 在 `renderFullscreenFooterSurface` 对 `kind === 'context'` 早退到 `renderFullscreenContextSurface`
- [x] 2.2 确保 context 分支不插入首行槽位、不渲染 composer/status line，并返回 `allowOverlay: true`
- [x] 2.3 确认不新增 scrollMetrics、fullscreen handler、wheel/click candidate 或 surface 字段

## 3. 测试

- [x] 3.1 覆盖 100×22 宽屏双栏、38×23 窄屏堆叠、28×9 极小终端与 transcript 保底
- [x] 3.2 覆盖 16 行上限、无边框、安全末列和裁剪顺序（先子项、后明细、最后留白）
- [x] 3.3 覆盖 title/source、used tokens/window、百分比、gauge、剩余容量、composition bar 与父子分类口径
- [x] 3.4 覆盖无 wheel/click region、任意非 `EXIT` 键关闭、transcript 滚轮分流和 inline context card 回归

## 4. 文档与验证

- [x] 4.1 更新 `docs/tui-architecture.md` 的 `context` surface 表项与 fullscreen footer surface 说明
- [x] 4.2 运行 `npm run typecheck`
- [x] 4.3 运行 `npm test`
- [x] 4.4 运行 `find bin src test scripts -name '*.js' -exec node --check {} \;`
- [x] 4.5 运行 `openspec validate --all --strict` 与 `git diff --check`
- [ ] 4.6 真实终端走查：100×22、38×23、28×9、宽屏双栏、窄屏堆叠、任意键关闭、transcript 滚轮与 inline 回归
