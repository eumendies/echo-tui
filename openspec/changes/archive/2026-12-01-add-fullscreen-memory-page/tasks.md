## 1. surface 增量

- [x] 1.1 `MemoryCommandPreview`、`itemCounts`、`preview`、`editingId`、`catalogForm.fields[].multiline` 加入 surface 类型并聚合导出，字段带中文语义注释
- [x] 1.2 handler 投影焦点条目预览（user/catalog 列表），焦点在动作行时省略；详情层继续用 `detailContent`
- [x] 1.3 新建目录的第三个字段标记为段落字段；编辑既有条目时带 `editingId`

## 2. 详情阅读

- [x] 2.1 `projectMemoryDetailRows()` 与 `memoryPageDetailWindowSize()` 收敛折行与窗口推导，inline 卡片改读同一份折行
- [x] 2.2 `surfaceScrollMetrics` 增加 memory 分支：页面详情返回 `windowSize` 与 `maxScroll`，inline 仍为 0
- [x] 2.3 handler 处理 `PgUp/PgDn`：委托视图端口、消费按键、变化时触发重绘
- [x] 2.4 进入详情与返回列表时归零阅读位置
- [x] 2.5 `surfaceHint` 的 memory 详情分支在 `pannable` 时补 `PgUp/PgDn 正文`

## 3. 页面渲染器

- [x] 3.1 新增 `src/render-fullscreen/pages/memory-page.ts`：标题、规则、副标题、栏头、主体、规则、状态行与键位行
- [x] 3.2 列表层：主从双栏（`记忆条目`/`目录列表` + 位置 / `预览`），右栏展示完整正文、范围/状态/条目数，窄屏单栏并显示行内状态
- [x] 3.3 一级菜单按 `itemCounts` 本地化成 `N 条`，空列表显示说明行
- [x] 3.4 详情层：`正文` 标签 + 可见行区间、按偏移切窗口、动作行贴正文底部
- [x] 3.5 编辑层：`内容` 标签 + 逻辑行窗口 + 真实光标；catalog 表单定宽标签列、段落字段独立编辑器与光标
- [x] 3.6 确认层：删除说明副标题 + `← 当前选择`；极小终端退化为单行尺寸提示
- [x] 3.7 导出 `memoryPageBodyHeight(surface, rows)`：列表层 `rows - 9`、其余 `rows - 7`
- [x] 3.8 不发布点击与滚轮区域

## 4. 共享原语

- [x] 4.1 `renderFactCell`、`resolveFieldLabelWidth` 从 `/mcp` 页面提到 `render/footer/cells.ts`，两页共用
- [x] 4.2 `projectSingleLineEditor` 从 `agents-surface/editor.ts` 提到 `cells.ts`，`/agents` 与 `/memory` 共用
- [x] 4.3 确认 `surface-golden` 与 `/memory` 卡片测试零 diff

## 5. 页面注册

- [x] 5.1 `isPageSurface` 增加 `memory`
- [x] 5.2 `pageSurfaceBodyHeight` 增加 `memoryPageBodyHeight` 分支
- [x] 5.3 `renderPageSurface` 增加 `memory` 分派

## 6. 测试与文档

- [x] 6.1 新增 `test/render-fullscreen/memory-page.test.js`：分派、外壳、本地化计数、双栏预览、窄屏单栏、空态
- [x] 6.2 覆盖详情 `正文` 标签/行区间/滚动偏移/动作贴底/pannable 提示，并与 `surfaceScrollMetrics` 对齐
- [x] 6.3 覆盖编辑与 catalog 表单的真实光标、段落字段与 `editingId` 副标题
- [x] 6.4 覆盖确认层当前选择、极小终端与多尺寸行宽/光标矩阵
- [x] 6.5 扩展 `test/commands/memory-command-handler.test.js`：预览/计数/编辑态投影、翻页委托与阅读位置归零
- [x] 6.6 更新 `docs/tui-architecture.md`：整屏页面数量、`/memory` 页面段落、surface 行与模块职责表
- [ ] 6.7 真实终端手工走查：`npm start` 后 `/memory` 列表分栏与窄屏、详情翻页、编辑光标、catalog 表单、确认删除

## 7. 复核修正

- [x] 7.1 `FIELD_LABEL_GAP` 与 `resolveFactCell` 等表单原语只在 `cells.ts` 维护，`/mcp`、`/memory` 直接 import
- [x] 7.2 单行编辑窗口统一到 `projectSingleLineEditor(text, cursor, width, reserveCursorColumns)`，`/mcp` 传 0 后删除本地 `projectEditWindow`
- [x] 7.3 逻辑行切分统一到 `cells.splitLogicalRows`（可选折行），`/agents` 编辑器按 grapheme 下标、`/memory` 按可见列各取所需
- [x] 7.4 光标开窗统一到 `cells.resolveCursorWindow`，`/agents` 与 `/memory` 共用
- [x] 7.5 详情动作行数由 `memoryDetailActionRows()` 单点推导，页面与窗口计算不再各读一次 `entries.length`
- [x] 7.6 三处 `resetContentScroll` 收敛为 `updateWithScrollReset()`
- [x] 7.7 清理：`mcp-page` 的 `fieldLabelWidth` 转发壳删除、`management-surface` 重复 import 合并

## 8. 验证

- [x] 8.1 `npm run typecheck`
- [x] 8.2 `npm test`
- [x] 8.3 `find bin src test scripts -name '*.js' -exec node --check {} \;`
- [x] 8.4 `openspec validate --all --strict`
