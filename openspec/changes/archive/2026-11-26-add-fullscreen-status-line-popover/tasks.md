## 1. 按列切片（先跑通，再接线）

- [x] 1.1 新增 `src/render-fullscreen/columns.ts`：`sliceByColumns(line, startColumn, endColumn)`，按显示宽度切片，保留左右片段 SGR 样式，切点处重放样式，宽字符跨界补空格（3.11 收窄为通栏后该机器已删除）
- [x] 1.2 新增 `test/render-fullscreen/columns.test.js`：纯文本、带前景/背景样式、CJK 与 emoji 跨切点、切点落在样式切换处、空行与越界范围

## 2. status line 段模型

- [x] 2.1 `src/render/footer/composer-surface.ts`：`renderStatusLineText` 返回 `{line, segments}`（段含 `key` 与 1-based 列区间），并接受可选 `highlight` key 用于高亮该段；inline 调用点改为取 `.line`，输出不变
- [x] 2.2 fullscreen 帧布局（现 `src/render-fullscreen/frame-layout.ts`）：把 status line 的行与段区间暴露给 fullscreen（含该行在 footer 内的 0-based 行号）
- [x] 2.3 为模型段与推理强度段产出 `click` / `space: 'footer'` / `hover: 'highlight'` 区域，hover 判定沿用共享区域身份派生；配置关闭该段或处于调节态时不产出
- [x] 2.4 测试：hover 高亮只重绘不改状态、区域列区间与段文本一致、关闭配置与调节态无区域
- [x] 2.5 悬停时模型段或整段推理强度文字使用主题 `white` 字色，保持底色、命中范围和面板内交互不变
- [x] 2.6 拆出 fullscreen composer 和状态栏；各控件产出局部命中区域，帧布局只平移、裁剪与合并；验证 inline 与只读视图

## 3. 浮层合成

- [x] 3.1 新增浮层矩形类型与布局（现 `src/render-fullscreen/footer/status-line-popover.ts`）：贴合锚点列、宽度钳制、高度受窗口限制、超出显示剩余数量提示
- [x] 3.2 `composeFullscreenFrame()` 支持可选浮层：按列拼接左右片段与浮层行，矩形内不透明、矩形外保留会话
- [x] 3.3 `renderFullscreenFrameLayout()` 从浮层快照生成浮层与菜单项区域，并保证不改变 footer 行数、窗口高度与视口偏移
- [x] 3.4 测试：框内不透明、框外可见且保留样式、几何与视口偏移不变、关闭后恢复、极小终端裁剪
- [x] 3.5 改为跟随状态栏段的紧凑主题卡片：移除可见蒙层，卡片宽度与点击范围一致，验证配色、锚点和窄屏降级
- [x] 3.6 模型面板居中并让输入框退焦；区分当前模型与键盘焦点，增加 provider 辅助列，保留 effort 锚定菜单；覆盖几何、窄屏和焦点测试
- [x] 3.7 推理强度也居中，模型面板按终端加宽；统一输入区退焦和会话前景投影，保留底色；验证布局、配色还原与窄屏降级
- [x] 3.8 provider 列使用每行剩余空间并右对齐，不改变面板宽高策略；验证长名称完整显示与窄屏降级
- [x] 3.9 模型和推理强度面板的主题竖条随键盘焦点色带移动，导航不提交
- [x] 3.10 两个面板改用紧贴 composer 的安全全宽布局，保留内边距和列表容量，composer 不变暗
- [x] 3.11 通栏定为最终形态：合成改为整行替换，删除 `columns.ts` 的列切片机器、`FullscreenOverlay.leftColumn` 与 `FullscreenFrameLayout.width`，并同步 D2 与架构文档

## 4. popover 控制器与接线

- [x] 4.1 新增 `src/app/status-line-popover-controller.ts`：打开/关闭/是否活跃、↑↓ 选择、回车提交、Esc 关闭、非导航键先关闭再透传，提交复用 `ModelContext` 的会话级通道
- [x] 4.2 `src/types/pointer.ts`：`ComposerControlId` 扩展为模型段与推理强度段；新增 popover 目标分支（关闭遮罩与选项）
- [x] 4.3 定义浮层快照（菜单种类、选项文本、焦点下标；现放在 `src/types/fullscreen-popover.ts`）
- [x] 4.4 `src/app/main.ts`：注册 popover 输入消费者（modal 之后、command 与 composer 之前）与 `popover` 指针处理器；`composer` 处理器负责打开对应菜单
- [x] 4.5 测试：控制器导航/提交/失败/Esc/非导航键、遮挡层关闭不穿透、提交后帧发布与 status line 刷新
- [x] 4.6 溢出浮层内接管滚轮，逐项移动焦点、不提交且不穿透；覆盖命中区域、边界和可见列表刷新
- [x] 4.7 浮层关闭触发嵌套重绘时保留最新指针校准；覆盖点击提交后无需额外重绘即可重新打开
- [x] 4.8 将浮层快照从共享状态移到 fullscreen 专用入口，复用输入仲裁，并验证高优先级 modal 接管和旧区域拦截
- [x] 4.9 子 Agent 状态栏的模型和推理强度只展示，拦截切窗前的状态栏点击；保留主会话、`/btw` 和视口交互

## 5. 验证

- [x] 5.1 `npm run typecheck`
- [x] 5.2 `npm test`
- [x] 5.3 `find bin src test scripts -name '*.js' -exec node --check {} \;`
- [x] 5.4 `git diff --check` 与 `openspec validate --all --strict`
- [ ] 5.5 真实终端手工走查：hover 高亮、点击弹出、键盘与鼠标选择、浮层内滚轮导航、Esc 关闭、点击框外关闭且不穿透、框外会话仍可见、窄终端与极小终端

## 6. 文档

- [x] 6.1 `docs/tui-architecture.md`：补充浮层矩形与按列拼接、status line 段模型、popover 输入优先级与「菜单项 > 遮罩 > 底层」的层级规则
- [x] 6.2 按帧、`footer/` 与 `transcript/` 整理 fullscreen 模块路径，同步应用与测试引用和架构文档，保持渲染行为不变
