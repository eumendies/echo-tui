## 1. Surface 变体与渲染器

- [x] 1.1 为 `ChoiceCommandSurface` 增加可选 fullscreen question-panel 变体，并在 `UserQuestionPrompt` 的题目页/提交页声明；inline 和其他 choice 保持默认 card
- [x] 1.2 新增 fullscreen question-panel renderer：全宽底部面板、顶部空白 padding、无括号 tab、问题正文、焦点说明单行预览、Other 光标跟随输入、内区 padding 与选中背景、校验/提示
- [x] 1.3 实现内容驱动高度、footer 预算和 `MIN_TRANSCRIPT_ROWS` 保底；焦点说明只显示单行预览，超出部分不展示，极小终端退化为单行尺寸提示
- [x] 1.4 返回 panel cursor、option/tab 点击候选和选中背景；不改变现有问答状态机与答案结构

## 2. Frame 与鼠标路由

- [x] 2.1 `renderFullscreenFrameLayout` 的 footer 组装由 `renderFullscreenFooterSurface` 统一分派；question-panel 不进入 page 或 overlay 分支
- [x] 2.2 question panel 活跃时继续发布 transcript 视口滚轮区域，并保证面板与视口区域不重叠
- [x] 2.3 确认现有 active input/pointer 区域驱动路由无需调整：用户问题 modal 未声明 wheel 时，transcript 滚轮仍由 fullscreen 视口区域命中
- [x] 2.4 明确不支持 PgUp/PgDn 回看；保持现有 modal 键盘事件和 Esc 取消语义

## 3. 测试

- [x] 3.1 新增 question-panel renderer 测试：120×24、80×24、窄屏、长选项/说明、无边框全宽、tab 与 Other 光标
- [x] 3.2 新增 frame 测试：panel 高度受限时 transcript 仍保留最小行数，且面板不产生遮挡型 overlay
- [x] 3.3 新增鼠标路由测试：transcript 滚轮命中视口 owner，面板区域滚轮不派发给问题 owner。该测试只验证路由；真实 viewport offset、草稿变化和 panel 关闭后恢复不在本测试范围
- [x] 3.4 回归测试：inline choice card、tool approval 等其他 choice 不变；`ask_user_questions` 的多题、提交、取消、队列行为不变
- [x] 3.5 覆盖 PgUp/PgDn 不触发 transcript 回看的断言

## 4. 文档与验证

- [x] 4.1 更新 `docs/tui-architecture.md` 中 fullscreen 提问面板、footer 预算、鼠标回看职责
- [x] 4.2 检查 delta specs 与主 spec 的差异；归档时由 `openspec archive` 同步，不在实现阶段直接改主 spec
- [x] 4.3 运行 `npm run typecheck`
- [x] 4.4 运行 `npm test`
- [x] 4.5 运行 `find bin src test scripts -name '*.js' -exec node --check {} \;`
- [x] 4.6 运行 `openspec validate --all --strict` 与 `git diff --check`
- [x] 4.7 真实终端手工走查：120×24、80×24、长说明预览、Other 输入、多题切换、鼠标回看、Esc 取消、inline 回归
