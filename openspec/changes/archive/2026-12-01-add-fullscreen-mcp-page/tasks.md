## 1. 共享单元格原语

- [x] 1.1 新增 `src/render/footer/cells.ts`：文本清洗、grapheme 切分、按列裁剪、左右列推导、焦点行底色、可选单元格与双栏拼接
- [x] 1.2 把 `agents-surface/{rows,body,editor,summary,renderer,status}.ts` 的 import 改指 `cells.ts`，删除 `agents-surface/text.ts`
- [x] 1.3 确认 `surface-golden` 快照零 diff，inline 输出逐字节不变

## 2. surface 增量字段

- [x] 2.1 `src/types/command/mcp-surface.ts` 新增 `McpCommandServerSummary` 与 `entriesSection`，字段带中文语义注释，并在 `types/command/index.ts` 聚合导出
- [x] 2.2 `src/commands/mcp/state.ts` 新增 `createViewSummary()`：总览按选中行取、server 视图取当前 server，焦点落在开关或动作行时缺省
- [x] 2.3 `createSurface()` 挂上 `summary` 与 `entriesSection`，`content` / `selectedId` 保持不变

## 3. 页面渲染器

- [x] 3.1 新增 `src/render-fullscreen/pages/mcp-page.ts`，按 `0` 标题 / `1` 上规则 / `2` 副标题 / `3` 空行 / `4` 栏头 / `5` 空行（仅分栏视图）/ 主体 / `rows-3` 下规则 / `rows-2` 状态行 / `rows-1` 键位行组装外壳
- [x] 3.2 总览：标题右侧未保存提示、server 数量与全局开关副标题、主从双栏（`Servers` + 焦点位置 / `概览`），右栏投影运行事实摘要，窄屏退回单栏并恢复行尾 `detail`
- [x] 3.3 server 表单与集合子视图：定宽标签列 + 贴右值列（与动作提示同一条右边线），行内编辑返回真实光标，密钥只投影固定掩码、空缓冲显示占位
- [x] 3.4 清单：同一分栏骨架，右栏为选中条目的只读明细；确认视图给当前选择提示
- [x] 3.5 长列表复用 `createSelectedWindowRows`（`↑/↓ N 更多`），保存失败的问题列表按宽度折行并在末行标注剩余行数
- [x] 3.6 状态行按「错误 > 成功反馈 > 诊断」取值，分栏时诊断不在状态行重复；`surfaceHint()` 仍是键位文案唯一来源
- [x] 3.7 导出 `mcpPageBodyHeight(surface, rows)`：分栏视图 `rows - 9`、其余 `rows - 7`，与渲染器主体行数同源
- [x] 3.8 极小终端退化为单行尺寸提示；页面不发布点击与滚轮区域

## 4. 页面注册

- [x] 4.1 `isPageSurface` 增加 `mcp`
- [x] 4.2 `pageSurfaceBodyHeight` 增加 `mcpPageBodyHeight` 分支
- [x] 4.3 `renderPageSurface` 增加 `mcp` 分派
- [x] 4.4 确认 `src/app/ui/fullscreen.ts` 的 `presentation` / `bodyHeight` 自动跟随，无需第四处改动

## 5. 测试与文档

- [x] 5.1 新增 `test/render-fullscreen/mcp-page.test.js`：页面分派、外壳行号、未保存提示、分栏/堆叠、断点一致性、列表窗口化
- [x] 5.2 覆盖真实光标（末尾、掩码四列、空缓冲占位、超宽缓冲尾部窗口）、问题列表折行与截断标记、空态说明、确认页当前选择提示、极小终端降级
- [x] 5.3 覆盖多尺寸矩阵：行数等于终端行数、任一行不越安全宽度、光标不越界、密钥原文不出现在输出里
- [x] 5.4 回归：inline `/mcp` 卡片与 `surface-golden` 零 diff，其它页面渲染不受影响
- [x] 5.5 更新 `docs/tui-architecture.md`：整屏页面数量、`/mcp` 页面段落、`mcp` surface 行、`cells.ts` 与 `mcp-page.ts` 职责表、agents-surface 目录清单
- [ ] 5.6 真实终端手工走查：`npm start` 后 `/mcp` 总览/清单分栏与窄屏堆叠、server 字段行内编辑光标、掩码输入、保存失败问题列表、`Esc` 逐层返回

## 6. 复核修正

- [x] 6.1 总览右栏按主体高度铺满，不再被左列表行数截断
- [x] 6.2 空条目集合渲染说明行，空集合栏头不显示位置标签
- [x] 6.3 右栏连首条诊断都放不下时状态行补首条；首条已可见时状态行不重复
- [x] 6.4 去重：`normalizeFocusEntry`、`budgetRows`、`resolvePageMasterColumns`、`renderPageTitle` 下沉共享；`selectContent` 归到 `state.ts`，`createSurface` 复用同一份内容集合
- [x] 6.5 清理：`divider` 提到循环外、`countServerRows` 每帧只算一次、inline 双列行注释更新

## 7. 验证

- [x] 7.1 `npm run typecheck`
- [x] 7.2 `npm test`
- [x] 7.3 `find bin src test scripts -name '*.js' -exec node --check {} \;`
- [x] 7.4 `openspec validate --all --strict`
