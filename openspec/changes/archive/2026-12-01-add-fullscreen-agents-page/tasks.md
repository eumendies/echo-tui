## 1. 共享渲染原语

- [x] 1.1 把 `src/render/footer/agents-surface.ts` 拆成 `agents-surface/` 目录：`renderer.ts`（inline 卡片外壳）、`rows.ts`、`summary.ts`、`status.ts`、`editor.ts`
- [x] 1.2 行原语与摘要投影不接收预算参数，预算只在各自外壳层计算
- [x] 1.3 更新 `src/render/footer/command-surfaces.ts` 与 `test/render/agents-surface.test.js` 的引用路径
- [x] 1.4 确认 `surface-golden` 快照零 diff，inline 输出逐字节不变

## 2. 页面渲染器

- [x] 2.1 新增 `src/render-fullscreen/pages/agents-page.ts`，按 `0` 标题 / `1` 层级次要行 / `2` 上分隔线 / `3` 空行 / `4` 栏头 / `5` 栏头下空行（仅列表）/ 主体 / `rows-2` 下分隔线 / `rows-1` 键位行组装外壳
- [x] 2.2 列表层级：标题右侧范围统计、来源 Tab strip 整块高亮、主从双栏（`Agent 列表` + 焦点项计数 / `详情`），窄屏改为列表 + `当前项` 摘要堆叠
- [x] 2.3 详情与表单层级：焦点窗口 + `group` 分区标题，`tools`/`skills` 多选标记，`confirm` 默认取消居中，`notice`/`error`/`feedback` 三语气
- [x] 2.4 `instructions` 与 `name`/`description` 行内编辑返回 `showCursor` 与页面坐标光标
- [x] 2.5 导出 `agentsPageBodyHeight(rows)`，与渲染器主体行数同源
- [x] 2.6 极小终端退化为单行尺寸提示
- [x] 2.7 分栏与堆叠页面都在摘要之后折行显示选中定义的 Markdown 正文，超出预算时标注剩余行数；inline 卡片不显示该块
- [x] 2.8 页面摘要改为流式折行：短字段共用一行，长描述按词折行，无空白的长值保留尾部，超出预算标注剩余行数；inline 卡片保持单行投影
- [x] 2.9 正文改为有界预览（超限标注未预览字符数），并给正文块保留保底行数，长摘要不再把正文挤成 0 行
- [x] 2.10 合并重复：`findDisallowedTools`、`rejectInvalidDraft`、`splitRowColumns`、`collectAgentsMessages`、摘要 header/预算提示、栏宽守卫内收、`isPageSurface` 改 Set、`summaryLimit` 可选、页面主体高度只算一次

## 3. 页面注册

- [x] 3.1 `isPageSurface` 增加 `agents`
- [x] 3.2 `pageSurfaceBodyHeight` 增加 `agentsPageBodyHeight` 分支
- [x] 3.3 `renderPageSurface` 增加 `agents` 分派
- [x] 3.4 确认 `src/app/ui/fullscreen.ts` 的 `presentation` / `bodyHeight` 自动跟随，无需第四处改动

## 4. 测试

- [x] 4.1 新增 `test/render-fullscreen/agents-page.test.js`：外壳行号、Tab strip 高亮、列表双栏与窄屏堆叠、全层级行宽不越界
- [x] 4.2 覆盖详情/表单分区标题、工具与 Skills 多选、确认页默认取消、三语气消息
- [x] 4.3 覆盖行内字段与 instructions 的光标行列（按所在行文本反查，不硬编码列号）
- [x] 4.4 覆盖 `agentsPageBodyHeight` 与实际主体行数相等、页面态不产生滚动上界、极小终端降级
- [x] 4.5 回归：inline `/agents` 卡片、`surface-golden` 快照、其它页面渲染不受影响

## 5. 文档与验证

- [x] 5.1 更新 `docs/tui-architecture.md` 中 `agents` surface 行、页面目录说明与 handler/renderer 职责表
- [x] 5.2 运行 `npm run typecheck`
- [x] 5.3 运行 `npm test`
- [x] 5.4 运行 `find bin src test scripts -name '*.js' -exec node --check {} \;`
- [x] 5.5 运行 `openspec validate --all --strict` 与 `git diff --check`
- [ ] 5.6 真实终端手工走查：fullscreen 列表宽/窄屏、详情、工具与 Skills 多选、新建与删除确认、instructions 编辑光标、终端 resize、Esc 逐层返回；inline 回归
