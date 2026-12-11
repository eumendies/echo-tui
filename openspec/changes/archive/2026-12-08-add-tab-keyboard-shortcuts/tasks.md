## 1. 语义事件与按键解析

- [x] 1.1 在 `src/input/event-types.ts` 增加标签语义事件：新建、上一个、下一个、直跳
- [x] 1.2 在 `src/types/input.ts` 为直跳增加携带目标序号的输入事件形态，并纳入 `InputEvent` 联合与 `ControlInputEventType` 的排除口径
- [x] 1.3 在 `src/input/key-parser.ts` 的按键表加入 `\x14`（`Ctrl+T`）、`\x10`（`Ctrl+P`）、`\x0e`（`Ctrl+N`）与 `\x1b1`…`\x1b9`
- [x] 1.4 确认直跳序列携带 1-based 序号，且按键表顺序不会让 `\x1b1` 抢占既有 CSI 序列或 CPR 解析
- [x] 1.5 确认裸数字、`Tab`、`Shift+Tab`、`Ctrl+J` 与 Ctrl/Alt 方向键的既有解析结果不变

## 2. 标签栏控制器动作

- [x] 2.1 在 `src/app/fullscreen/tabs/tab-bar-controller.ts` 处理标签语义事件：新建走既有 `onCreate`，切换走既有 `onActivate`
- [x] 2.2 单标签时切换类事件消费但不动作、不请求重绘；`Alt+数字` 目标越界时同样无操作
- [x] 2.3 `Ctrl+P` / `Ctrl+N` 在标签集合内首尾环绕；`Alt+数字` 按集合顺序取第 N 个
- [x] 2.4 溢出列表打开时，激活类与新建类快捷键先关闭列表再执行，与点击同名动作一致
- [x] 2.5 关闭确认打开时不响应标签快捷键，确认条与目标标签保持原样
- [x] 2.6 确认控制器不为键盘入口新增标签状态、独立未读判定或第二份动作实现

## 3. 外壳接线与作用范围

- [x] 3.1 `src/app/fullscreen/app.ts` 的 `overlay` 端口继续只转标签控制器，确认标签事件在会话输入链之前被消费
- [x] 3.2 确认被消费的标签事件不写入 composer、不改变 interaction mode、不触发 assistant turn 或 shell 中断（含 shell / shell-local 模式）
- [x] 3.3 确认这些快捷键不受 `ui.mouseInteractionEnabled`、工具审批、用户提问、command session 与整屏页面影响
- [x] 3.4 确认 `inline` 装配没有标签控制器，这些语义事件在既有 fallback 下被丢弃且不产生副作用

## 4. 自动化测试

- [x] 4.1 `test/input/key-parser.test.js`：`\x14`、`\x10`、`\x0e` 与 `\x1b1`…`\x1b9` 的解析结果；裸数字仍为文本事件
- [x] 4.2 `test/app/fullscreen/tab-bar-controller.test.js`：新建、环绕切换、单标签无操作（不请求重绘）、`Alt+数字` 越界无操作
- [x] 4.3 控制器用例：溢出列表打开时快捷键关闭列表并执行对应动作
- [x] 4.4 控制器用例：关闭确认打开时快捷键不生效
- [x] 4.5 `test/app/input-event-controller.test.js`：标签事件被外壳消费后不进入 composer 与 resolver

## 5. 文档与验证

- [x] 5.1 改写 `docs/tui-architecture.md` 的「多标签只走鼠标」段落与输入优先级描述，写明标签键盘入口与鼠标并存及其边界
- [ ] 5.2（按评审结论决定）在 `/help` 的会话相关行补一行标签键位说明
- [x] 5.3 运行 `npm run typecheck`
- [x] 5.4 运行 `npm test`
- [x] 5.5 运行 `find bin src test scripts -name '*.js' -exec node --check {} \;`
- [x] 5.6 手动验证：`ui.renderMode=fullscreen` 下 `Ctrl+T` 新建、`Ctrl+P`/`Ctrl+N` 环绕切换、`Alt+1..9` 直跳与越界无操作
- [x] 5.7 手动验证：活动标签等待审批、打开 `/config` 整屏页面时切换标签，原标签状态与草稿保持
- [x] 5.8 手动验证：标签关闭确认打开时快捷键不生效；溢出列表打开时快捷键按点击语义执行并关闭列表
- [x] 5.9 手动验证：`inline` 模式下这些按键不产生标签动作、不写入 composer、不改写 interaction mode
- [x] 5.10 手动验证：在启用 Option-as-Meta 与未启用的终端上各按一次 `Alt+1`，确认前者直跳、后者只按既有文本语义输入字符

## 6. 评审修正

- [x] 6.1 标签键盘动作改读实时投影，并移除 `getActiveIndex`：顺序与活动位只剩一处来源
- [x] 6.2 清扫「标签只走鼠标 / 外壳只处理 Esc」的旧表述（`src/types/pointer.ts`、`src/types/tabs.ts`、`src/app/input-event-controller.ts` 与架构文档对应段落）
- [x] 6.3 快捷键命中判定改为显式分支，不再用 `step === 0` 兼职表示未命中
- [x] 6.4 外壳边界用例移入 `test/app/input-event-controller.test.js` 的完整端口组合，删掉窄 `ports` 替身用例
- [x] 6.5 `SequenceMatch` 收窄为「无参控制事件或标签直跳」，并在命中时复制表内模板
- [x] 6.6 修正 `Esc` 与 `Alt+数字` 共用判别窗口的文档与 spec 说明（含窗口内数字被合并为直跳这一反向情形）
