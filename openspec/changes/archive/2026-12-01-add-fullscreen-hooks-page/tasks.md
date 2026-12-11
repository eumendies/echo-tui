## 1. 页面渲染器

- [x] 1.1 新增 `src/render-fullscreen/pages/hooks-page.ts`：标题（层级 · 事件 + 右对齐计数）、规则、副标题、空行、栏头、主体、下规则、状态行与键位行
- [x] 1.2 导出 `hooksPageBodyHeight(surface, rows)`：列表层 `rows - 9`、entryDetail `rows - 7`，与 `pageSurfaceBodyHeight()` 同源
- [x] 1.3 列表分栏：`contentWidth ≥ 75` 时左栏 `clamp(37, 48, 40%)` + 右栏 ≥ 35 列；断点保证最长事件名不被截断
- [x] 1.4 events 层：11 个事件 + `N 个 Hook`，右栏铺焦点事件下的条目（含空态说明）
- [x] 1.5 entries 层：`#N ● 启用 5000ms` + 折叠后的命令摘要，追加「添加 Hook」「保存更改」两个可聚焦动作行；右栏给焦点 Hook 的完整命令、启停与超时
- [x] 1.6 栏头给出 `当前 / 总数`，窗口溢出时改为 `起始–结束 / 总数`；焦点落在动作行时位置留空
- [x] 1.7 窄终端：entries 的摘要压到列表下方（3–5 行，列表至少 3 行），events 只保留列表
- [x] 1.8 entryDetail 单栏：`命令` 标签行给出 `第 a-b 行 / 共 N 行`，正文吃满扣除固定行后的余量；余量不足两行时先让出分隔线
- [x] 1.9 行内编辑（命令与超时）返回真实终端光标，多行缓冲按单行投影
- [x] 1.10 状态行按「保存错误 > synthetic test > 首条配置诊断」取值，诊断总数落在副标题
- [x] 1.11 极小终端退化为 `Resize terminal · Esc`，帧长仍等于终端行数；不发布点击与滚轮区域

## 2. 共用措辞与投影

- [x] 2.1 `hooks-surface.ts` 导出 `hooksTestStatus`、`hookEntryStateLabel`，卡片改为调用同一份；`surface-golden` 零 diff
- [x] 2.2 导出 `projectHooksCommandRows(command, contentWidth)` 与 `hooksPageDetailLayout(bodyHeight)`（命令正文行数 + 分隔线可见性），页面渲染与滚动上界共用
- [x] 2.3 确认 `render/footer → render-fullscreen` 的依赖方向未被反向（投影留在 `hooks-surface.ts`）

## 3. 键位提示

- [x] 3.1 `hooksHint(surface, width)` 按可用列数逐级降级：完整 → 去掉说明 → 只留主操作
- [x] 3.2 inline 卡片不传宽度，输出仍是完整提示

## 4. 页面注册与滚动上界

- [x] 4.1 `isPageSurface` 增加 `hooks`
- [x] 4.2 `pageSurfaceBodyHeight` 增加 `hooksPageBodyHeight` 分支
- [x] 4.3 `renderPageSurface` 增加 `hooks` 分派
- [x] 4.4 `surfaceScrollMetrics` 的 `hooks` 分支按 `presentation === 'page'` 取页面的折行投影与窗口行数

## 5. 测试与文档

- [x] 5.1 新增 `test/render-fullscreen/hooks-page.test.js`：分派与预算同源、外壳与摘要列、最长事件名不被截断、可见区间、命令正文窗口与滚动上界、字段与动作顺序、真实光标列、状态行优先级、提示降级、矮屏与极小终端、各尺寸不越安全宽度
- [x] 5.2 更新 `docs/tui-architecture.md`：页面数量与清单、`/hooks` 段落、`hooks-page.ts` 与 `hooks-surface.ts` 模块行、`surface-hints.ts` 行
- [x] 5.3 `npm run typecheck`、`npm test`、`node --check`、`openspec validate --all --strict` 全绿

## 6. 手工验证

- [ ] 6.1 `npm start` 后 `/hooks` 在 120 / 100 / 80 / 44 列下的分栏、堆叠与可见区间
- [ ] 6.2 ↑↓ / Enter / Esc / `d` / `t` / Space 的页面反馈与 inline 一致，命令正文 `←/→` 能滚到末行
- [ ] 6.3 命令与超时的行内编辑光标位置、synthetic test 四态状态行、保存成功后会话关闭

## 7. 复核修正

外部复核提出 4 条 P1 与 4 条 P2，核实后接受 5 条、驳回 3 条（其中 2 条的**机制**与证据不符）。

- [x] 7.1 接受：`resolveListLayout` 与 `/skills` 的那份逐字相同（常量 3/5/11/3 一致）。抽 `resolveStackedListLayout()` 到 `pages/page.ts`，`wantsPreview` 成为参数。复核称其为「第四份」不成立：`/memory` 与 `/mcp` 没有堆叠列表，实际是第二份
- [x] 7.2 接受：`clipPreviewRows()` 在 `/skills` 与 `/hooks` 逐字相同、`/memory` 只差缩进（`'  '` vs `''`）。抽到 `pages/page.ts` 并支持 `indent` 参数，`/memory` 传空缩进，输出零 diff
- [x] 7.3 接受：页面裸算 `budget - 7` 与 `hooksPageCommandWindowSize()` 各一份。改为 `hooksPageDetailLayout()` 同时返回 `{commandRows, separatorVisible}`，`HOOKS_PAGE_DETAIL_FIELD_ROWS` 收回模块私有
- [x] 7.4 接受：栏头与布局各算一次 `entries.length + 2`。抽 `hooksListRowCount(surface)`，`renderHeads` 的两处三元随之收敛
- [x] 7.5 接受：events 摘要列不折行——实测 82 / 100 / 120 列都把命令截成 `echo "prepa…`。改为「条目标题一行 + 命令按栏宽折行」并补测试；复核举的「事件名 24 列会被截」不成立，24 列在 35 列栏内完整显示
- [x] 7.6 驳回：inline `renderEntryRow` 的 `displayWidth(label)` 被 ANSI 虚高 5–10 列。`displayWidth()` 先 `stripAnsi()`，实测带 ANSI 的 label 与纯文本都是 16 列。真实差异是 `- 6` 的固定预留：120 列终端框内 106 列，命令可用 87 列却只显示 82 列；修它会改动 inline 可见输出（`surface-golden`），不属于纯呈现迁移
- [x] 7.7 驳回：抽 `hookEntryRowCells()` 让卡片与页面共用行拼装。inline 行是「单一 label + `renderSelectableRow`」，页面行要分段着色（`#N` 强调、超时与命令弱化），共用需要四段返回类型与两套拼装；真正能共用的只有已导出的 `hookEntryStateLabel()`
- [x] 7.8 驳回：在 `page-columns.ts` 新增 `resolveNarrowMasterColumns(min, max, ratio)`。三页左栏宽度差异由行形状决定（`/skills` 上限 84、`/hooks` 48），抽出来只是把 `clamp` 换个名字再塞三个魔法数，分栏断点仍留在各页；改为在 `page-columns.ts` 注明「管理页面为何自带左栏几何」
