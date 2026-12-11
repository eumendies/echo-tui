## 1. 页面渲染器

- [x] 1.1 新增 `src/render-fullscreen/pages/skills-page.ts`：标题（右对齐启用计数）、规则、副标题（策略说明 + 可见区间）、空行、表头、主体、下规则与键位行
- [x] 1.2 导出 `skillsPageBodyHeight(rows)`：主体高度 `rows - 7`，与 `pageSurfaceBodyHeight()` 同源
- [x] 1.3 宽终端分栏：`contentWidth ≥ 91` 时左栏 59–84 列五列表格 + 右栏预览，右栏下限 20 列
- [x] 1.4 表格列预算 `状态 / Skill / 来源 / 模型 / effort`（6 / 剩余 / 4 / 12 / 11 列，列间距 2），栏头与数据行逐列对齐
- [x] 1.5 活动字段列头加粗，选中行的该列取值带 `‹ ›`
- [x] 1.6 右栏预览：名称、来源与启停、按栏宽折行的描述、`模型：` / `effort：` 显式策略；超出预算时末行标注剩余行数
- [x] 1.7 窄屏退为「圆点 / Skill / 活动字段 ↔」三列，预览压到列表下方（5 行，主体不足 11 行时 3 行，列表至少 3 行）
- [x] 1.8 列表溢出时副标题右侧给出 `1–N / 总数` 可见区间，窗口由选中项推导
- [x] 1.9 空态铺 `emptyLines`（说明 + 两个目录模板），不显示表头与计数；极小终端退化为 `Resize terminal · Esc`
- [x] 1.10 不发布点击与滚轮区域，不显示真实光标

## 2. 共用措辞

- [x] 2.1 `skills-surface.ts` 导出 `skillStateLabel`、`renderSkillPolicyValue`、`SKILL_EFFORT_DEFAULT_LABEL`，卡片改为调用同一份
- [x] 2.2 来源文案复用 `agents-surface/status.ts` 的 `formatSource`，不新建映射
- [x] 2.3 确认 `surface-golden` 与 `/skills` 卡片测试零 diff

## 3. 键位提示

- [x] 3.1 `skillsHint(surface, width)` 按可用列数逐级降级：完整 → 去掉括号说明 → 去掉当前字段 → 只留主操作
- [x] 3.2 inline 卡片不传宽度，输出仍是完整提示

## 4. 页面注册

- [x] 4.1 `isPageSurface` 增加 `skills`
- [x] 4.2 `pageSurfaceBodyHeight` 增加 `skillsPageBodyHeight` 分支
- [x] 4.3 `renderPageSurface` 增加 `skills` 分派

## 5. 测试与文档

- [x] 5.1 新增 `test/render-fullscreen/skills-page.test.js`：分派与预算同源、外壳、表格列对齐、活动字段、右栏预览、动态默认不写「固定」、窄屏三列与堆叠预览、可见区间、空态、极小终端、提示降级、各尺寸不越安全宽度、渲染不改写 surface
- [x] 5.2 `test/render/surface-hints.test.js` 补宽度降级断言
- [x] 5.3 更新 `docs/tui-architecture.md`：页面数量与清单、`/skills` 段落、`skills` surface 行、`skills-page.ts` 与 `surface-hints.ts` 模块行
- [x] 5.4 `npm run typecheck`、`npm test`、`node --check`、`openspec validate --all --strict` 全绿

## 6. 手工验证

- [ ] 6.1 `npm start` 后 `/skills` 在 120 / 100 / 80 / 44 列下的分栏与堆叠形态
- [ ] 6.2 ↑↓ / Tab / ←→ / Space / Enter / Esc 的页面反馈与 inline 一致
- [ ] 6.3 列表溢出时的可见区间与窗口跟随

## 7. 复核修正

外部复核提出 8 条，核实后接受 4 条、驳回 4 条。

- [x] 7.1 接受：`renderHeads` / `renderCompactHeads` 的「行首留白 + 列间距」拼装收敛为 `renderHeadRow()`，列对齐规则只剩一处
- [x] 7.2 接受：删除不可达的 `rightWidth >= SPLIT_PREVIEW_MIN_WIDTH` 守卫（`contentWidth ≥ 91` 已蕴含右栏 ≥ 29 列），常量一并删除
- [x] 7.3 接受：`MODEL_WIDTH` 补注「固定表格列宽，非卡片的弹性上限」，与卡片 `MODEL_LABEL_MAX_WIDTH` 区分
- [x] 7.4 接受：`… 还有 N 行` 文案提到 `cells.remainingRowsMarker()`，`agents` 摘要、`memory` 卡片与页面、`mcp` 页面、`skills` 页面共 8 处共用，`surface-golden` 零 diff
- [x] 7.5 驳回：把卡片的 `MODEL_LABEL_MAX_WIDTH` / `EFFORT_LABEL_MAX_WIDTH` 与页面列宽抽成共享常量 —— 前者是弹性预算上限，后者是固定列宽，语义不同，共用任一侧都会让另一侧变形
- [x] 7.6 驳回：用 `resolvePageMasterColumns(...) ?? resolveSkillsColumns(...)` 回退 —— 五列固定部分 41 列，主从双栏的 28–42 列在 108 列终端就溢出左栏，回退链会产出坏布局而不是降级
- [x] 7.7 驳回：抽 `skillRowCells` 让两个渲染器只做排版 —— 卡片是 `pill · 模型 · effort · 名称` + 原始 `sourceKind`，页面是 `状态 · 名称 · 来源 · 模型 · effort` + 中文来源，列集合与来源投影都不同
- [x] 7.8 驳回：`resolveListLayout` 与 `/memory` 堆叠预览共用 —— `/memory` 页面没有堆叠预览块，其堆叠是「正文 + 底部动作行」，不存在第二份同类实现
- [x] 7.9 驳回：`clampCellText` 二次裁剪 —— 实测 9 个宽度下选档结果全部未被裁剪，选档谓词与裁剪谓词同构；此前真正的问题 `clampPlainText` 已改
- [x] 7.10 驳回：`TableColumns` 拆宽/窄联合类型 —— `compact` 已是判别式且没有对 0 的判断，联合类型只换来类型层哨兵
