# Tasks

## 1. 标题编码

- [x] 1.1 在 `src/app/window-title.ts` 新增标题模块：单行净化（剥离 C0/C1）、按显示宽度截断到 40 列、编码 `OSC 2`
- [x] 1.2 导出纯函数并补单测：控制字符剥离、宽字符不截半、超长截断、空标题返回空
- [x] 1.3 标题写入复用 `TerminalController.writeSequence`，非 TTY 自然降级

## 2. 标题来源与同步

- [x] 2.1 在两个后端外壳实现同步函数：取当前活动会话标题，空或占位值回退 `echo-tui`
- [x] 2.2 与上次写入值比较，相同则跳过；`250ms` 防抖合并连续变化（相同值不重排定时器，避免轮询饿死）
- [x] 2.3 在渲染路径末尾调用同步（fullscreen 取活动标签，inline 取当前会话）
- [x] 2.4 标题落地本身会触发重绘；activity tick 再兜底轮询，不额外补重绘

## 3. 生命周期

- [x] 3.1 启动首帧后写入一次标题
- [x] 3.2 退出时在 `terminal.cleanup` 前发送空标题
- [x] 3.3 关闭最后一个标签或切换会话后标题跟随更新

## 4. 文档与验证

- [x] 4.1 更新 `docs/tui-architecture.md`：终端标题的来源、净化、时机与退出归还
- [x] 4.2 运行 `npm run typecheck`
- [x] 4.3 运行 `npm test`
- [x] 4.4 运行 `find bin src test scripts -name '*.js' -exec node --check {} \;`
- [x] 4.5 手动验证：fullscreen 切换标签时终端标题跟随，非活动标签不出现
- [x] 4.6 手动验证：新建会话在标题生成前显示 `echo-tui`，生成后更新
- [x] 4.7 手动验证：退出后标题被清空或被 shell 提示符覆盖
- [x] 4.8 手动验证：输出重定向与 headless `--once` 不含标题序列
