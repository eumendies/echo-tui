# Tasks

## 1. 类型与终端通道

- [x] 1.1 `ClipboardWriteResult` 保持成功/失败两态，不引入通道字段
- [x] 1.2 在 `TerminalController`（`src/types/app.ts`）增加写零宽序列的入口，返回是否真正写出
- [x] 1.3 在 `src/terminal/tty.ts` 的 `setupTerminal` 实现该入口：非 TTY 时不写并返回未写出
- [x] 1.4 为终端层的写入口补测试：TTY 下写出、非 TTY 下不写出

## 2. 剪贴板写入策略

- [x] 2.1 在 `src/app/clipboard.ts` 增加 OSC 52 编码函数（`c` 选区、UTF-8 base64、ST 终止）与长度上限常量
- [x] 2.2 重写 `writeClipboardText`：接收序列写入器，实现命令优先、OSC 52 兜底
- [x] 2.3 超过上限时不编码、不发送，返回「内容过长」失败
- [x] 2.4 补 `test/app/clipboard.test.js`：命令成功不发序列、命令失败发出序列、超长不发、非 TTY 不发

## 3. 调用点接线

- [x] 3.1 `src/app/state/app-context.ts` 不新增配置读取：通道顺序固定，无需运行时设置
- [x] 3.2 `src/app/command/command-host.ts` 装配 clipboard 时传入 `terminal` 写入口
- [x] 3.3 `src/app/fullscreen/ui.ts` 拖选复制改用带写入口的调用，提示文案保持不变
- [x] 3.4 `src/commands/copy-command-handler.ts` 消费既有两态结果，提示文案保持不变
- [x] 3.5 更新 `test/app/fullscreen/ui.test.js`、`test/app/command-host.test.js`、`test/commands/slash-command.test.js` 与 terminal 假件

## 4. 文档与验证

- [x] 4.1 更新 `docs/tui-architecture.md` 的 clipboard 一行与 `src/app/clipboard.ts` 说明
- [x] 4.2 在 `src/app/clipboard.ts` 补 JSDoc：通道顺序、上限、不探测的原因
- [x] 4.3 运行 `npm run typecheck`
- [x] 4.4 运行 `npm test`
- [x] 4.5 运行 `find bin src test scripts -name '*.js' -exec node --check {} \;`
- [x] 4.6 手动验证本机命令路径不变：`npm start` 后拖选复制与 `/copy` 的提示文案与改动前一致
- [x] 4.7 手动验证降级路径：清空 `PATH` 后在支持的终端（kitty / Ghostty / WezTerm 等）粘贴核对
- [x] 4.8 手动验证 tmux 场景（`set -g set-clipboard on` 开与关各一次）与超长选区的失败原因
