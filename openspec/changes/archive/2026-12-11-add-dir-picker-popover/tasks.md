## 1. 协议与端口

- [x] 1.1 `src/types/pointer.ts`：`ComposerControlId` 增加 `dir`，并按既有风格补中文行注释
- [x] 1.2 `src/render-fullscreen/footer/status-line.ts`：`STATUS_LINE_TARGETS` 增加 `dir` 段入口，沿用既有段列区间、hover 高亮与宽度降级，不新增第二条门控
- [x] 1.3 `src/app/session-runtime.ts`：`UiPorts` 增加惰性读取的目录端口（`getCurrent` / `listDirectories` / `isDirectory`）与 `switchWorkspace` 切换事务；类型取自 `CommandHostApp`；在 `options.ui(...)` 的 ports 装配里接 `commandHost`，注释说明为何必须惰性

## 2. 目录浮层控制器

- [x] 2.1 新增 `src/app/fullscreen/ui-controller/dir-picker-controller.ts`：实现 `UiInputController<ListPopoverSnapshot>`，持有浏览路径、条目与焦点，`getView()` 未打开时返回 `null`，标题为「选择目录」+ 绝对路径
- [x] 2.2 列表构建：首行动作行「切换到此目录」；其后非根目录插入 `../`；再接当前浏览目录的直接子目录（名称升序、`/` 结尾）；打开与下钻后焦点优先落在第一个子目录，其次上级入口，最后才是动作行
- [x] 2.3 键盘语义：`↑`/`↓` 移动焦点并在边界停止；回车按行类型执行（动作行提交、子目录进入、`../` 回退）；`→` 下钻（动作行无操作、`../` 等同 `←`）；`←` 回退且焦点落在刚离开的子目录行；`Esc` 关闭；非导航按键先关闭再透传
- [x] 2.4 指针语义：点击行等同「聚焦后回车」，因此点击子目录只进入、点击动作行才提交；点击遮罩只关闭；滚轮按一项步长移动焦点且不提交
- [x] 2.5 提交：动作行提交当前浏览目录，先关闭浮层再调用工作目录事务端口；成功、失败、目标等于当前目录三种结局按 `cd-command` 的事务语义处理，失败走 `onError` 提示
- [x] 2.6 降级：目标目录不可访问时保留原浏览路径与原列表并提示；打开时若既无上级入口也无子目录则不打开浮层、只提示

## 3. 装配与门控

- [x] 3.1 `src/app/fullscreen/ui.ts`：构造控制器并加入 `interaction.inputConsumers`，顺序保持「互斥的 status line 浮层优先」
- [x] 3.2 `src/app/fullscreen/ui.ts` 的 composer 指针分支：`dir` 控制进入目录浮层；沿用 `blocked`（只读子 Agent 视图 / 模态接管）判定
- [x] 3.3 运行中门控：`turnContext.responding` 时只发中文提示（与会话切换同款），不打开浮层、不排队、不打断回合；`/btw` 视图不响应入口

## 4. 自动化测试

- [x] 4.1 新增 `test/app/fullscreen/ui-controller/dir-picker-controller.test.js`：打开/关闭、动作行与列表构建排序、`../` 在根目录省略、焦点落点（打开/下钻/回退）、回车按行类型执行、点击子目录只进入而点击动作行才提交、遮罩、滚轮、非导航按键透传、不可访问降级、打开无项不打开
- [x] 4.2 `test/app/ui-controller-contract.test.js`：把目录浮层控制器加入控制器清单，校验身份唯一与契约字段
- [x] 4.3 `test/render-fullscreen/overlay.test.js` 与 `test/render-fullscreen/frame-layout.test.js`：`dir` 段产出可点区域并声明 highlight；鼠标关闭、段配置关闭、`/btw` 视图与命令面板接管时不产出区域
- [x] 4.4 fullscreen 装配测试：点击 `dir` 段打开浮层、点击子目录只下钻、点击动作行才提交并经由工作目录事务端口、运行中只提示、`/btw` 视图不打开；`test/app/main.test.js` 的 owner 与控制器清单同步更新

## 5. 验证

- [x] 5.1 `npm run typecheck`
- [x] 5.2 `npm test`
- [x] 5.3 `find bin src test scripts -name '*.js' -exec node --check {} \;`
- [x] 5.4 手工验证（`npm start`）：点击 `dir` 段、鼠标下钻与回车切换、Esc/遮罩关闭、运行中点击提示、窄屏段降级、子 Agent 视图只读、`ui.statusLine.dir` 关闭后入口消失、inline 后端无变化

## 6. Review 修复

- [x] 6.1 修正 `fullscreen-status-line-interaction` 中「打开目录浮层」场景的首行描述：首行是动作行，其后才是非根目录的 `../`
- [x] 6.2 提示按结局分级：失败用 `error`，目标等于当前目录用 `info`；起点不可访问与「可读但无可浏览项」使用不同文案与等级
- [x] 6.3 目录端口形状收敛为 `CommandWorkspaceBrowsePort`（`src/types/command/host.ts`），控制器与 `UiPorts` 共用同一份声明
- [x] 6.4 去掉无收益的端口转发闭包（`workspace: ports.workspace`），控制器在单次操作内只取一次端口
- [x] 6.5 `/btw` 指针兜底的注释改为描述「owner 已切走、新帧尚未绘制」的残留区域，保留兜底本身
- [x] 6.6 补一条帧层次互斥测试：浮层打开时 `dir` 段坐标命中 `popover/dismiss` 遮罩，因此不会打开第二个浮层
