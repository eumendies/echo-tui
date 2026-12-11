## 1. 语义事件与按键映射

- [x] 1.1 在 `src/input/event-types.ts` 增加 `close_tab` 语义事件
- [x] 1.2 在 `src/input/key-parser.ts` 把 `\x17`（`Ctrl+W`）改绑为关闭标签，删词只保留 ESC 前缀键位
- [x] 1.3 补 `\x1b\x08`（部分终端把 Option+Backspace 报成 ESC+Ctrl+H）作为删词变体
- [x] 1.4 确认 `\x1b\x7f`、`\x1bb/\x1bf/\x1bd` 与带修饰键 CSI 的既有解析结果不变

## 2. 标签控制器关闭入口

- [x] 2.1 在 `tab-bar-controller` 的快捷键分派中新增关闭分支，复用既有 `requestClose`
- [x] 2.2 确认空闲标签直接关闭、风险标签只投影确认卡片且默认焦点仍在「取消」
- [x] 2.3 确认确认卡片打开时 `Ctrl+W` 被卡片消费且不重复请求关闭
- [x] 2.4 确认溢出列表打开时 `Ctrl+W` 关标签并收起列表，与点击关闭按钮同义
- [x] 2.5 确认关闭后的焦点规则与「最后一个标签换成空标签」规则没有因为键盘入口而改变

## 3. 文案与文档

- [x] 3.1 `/help` 编辑行去掉 `Ctrl+W`、补 `Alt+Backspace 删前一词`
- [x] 3.2 `/help` 新增标签键位行（含 `Ctrl+W`，顺带完成上一变更遗留的键位说明）
- [x] 3.3 `docs/tui-architecture.md` 的标签快捷键段落与控制器职责表补上关闭入口与删词键归属变化

## 4. 自动化测试

- [x] 4.1 `test/input/key-parser.test.js`：`\x17` 解析为 `close_tab`；`\x1b\x7f` 与 `\x1b\x08` 解析为删词
- [x] 4.2 `test/app/fullscreen/tab-bar-controller.test.js`：空闲标签 `Ctrl+W` 直接关闭
- [x] 4.3 控制器用例：风险标签 `Ctrl+W` 只弹卡片，直接 `Enter` 取消、`Tab` 后 `Enter` 才关闭
- [x] 4.4 控制器用例：列表打开时 `Ctrl+W` 关标签并收起列表；卡片打开时 `Ctrl+W` 不重复请求

## 5. 验证

- [x] 5.1 运行 `npm run typecheck`
- [x] 5.2 运行 `npm test`
- [x] 5.3 运行 `find bin src test scripts -name '*.js' -exec node --check {} \;`
- [ ] 5.4 手动验证：`fullscreen` 下 `Ctrl+W` 关闭空闲标签、风险标签弹出卡片且默认焦点在「取消」
- [ ] 5.5 手动验证：`Alt+Backspace` 在 composer 里删除前一个词，`Ctrl+W` 不再删除任何文本
- [ ] 5.6 手动验证：关注最后一个标签后应用不退出、新空标签接管焦点
