## 1. 固定行为基线

- [x] 1.1 扩展 `test/app/main.test.js` 的装配场景：覆盖默认 inline、fullscreen 双 TTY、stdin 与 stdout 分别非 TTY 的整套降级；断言 renderer/终端模式与命令和 surface 策略一致，而不只检查 renderer 名称。
- [x] 1.2 补齐生命周期回归：在 fullscreen 验证立即更新等待输入/resize 监听摘除与 alternate screen 退出，退出后无额外换行；保留 inline 和迟到回调的现有断言。

## 2. 拆分模式装配

- [x] 2.1 将共享 `createApp` 装配移到独立模块，保留 `main.ts` 的启动职责与现有入口；将有效模式选择收为单一启动分支，保留配置变更不热切换的行为。
- [x] 2.2 建立 inline/fullscreen 装配入口，提取各自 renderer、surface 呈现与预算、命令覆盖和退出显示策略；验证执行、识别和 slash 建议共用最终命令表。
- [x] 2.3 将状态栏、会话切换与瞬时通知浮层移入 fullscreen 装配。按固定优先级注入浮层消费者并使用当前消费者身份保护命中；保留通知计时、inline transcript 回退和会话加载事务。
- [x] 2.4 将 fullscreen 的视口、回到底部与选区处理移入模式装配，缩减共享 `AppRenderer` 契约。视口新帧走共享发布路径，Esc 留在原优先级，自动滚动器在选区收尾与共享 shutdown 时停止。

## 3. 验证装配与终端行为

- [x] 3.1 验证 inline（含非 TTY 降级）不创建 fullscreen 专属控制器或注册专属指针处理；覆盖 fullscreen 页面与面板的实际预算、resize 后滚动上界及命令选择。
- [x] 3.2 补齐输入回归：高优先级提示阻止旧浮层命中且通知计时暂停；视口滚动、边缘自动滚动与回到底部发布的新帧立即用于命中；Esc 只清选区并停表，不中断正在执行的 turn 或 shell。
- [x] 3.3 按顺序运行 `npm run typecheck`、`npm test`、`find bin src test scripts -name '*.js' -exec node --check {} \;`。手测两种模式的命令、resize、退出和 fullscreen 浮层/拖选/回到底部，并确认 `--once` 不触发 TUI 装配。
