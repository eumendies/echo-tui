## Why

标签的新建与切换已能由键盘完成，但**关闭**仍只能鼠标点活动标签的 `×`。关闭是唯一会丢弃状态的标签动作，也恰恰最需要键盘可达：无鼠标、SSH 或终端不支持鼠标上报时，想收掉一个已经跑完的标签只能先切过去再想办法点它。`Ctrl+W` 是浏览器与编辑器里「关闭当前标签/窗口」的通用键位，用户已经具备这条肌肉记忆，切换成本最低。

## What Changes

- 新增 `Ctrl+W`：关闭当前标签，与点击活动标签的关闭按钮同义——同一套风险判定，空闲标签直接关闭，有风险时弹出既有确认卡片，不立即关闭。
- **BREAKING（键位）**：`Ctrl+W` 从 composer 的「删除前一个词」释放出来；删词改由 `Alt+Backspace`（ESC 前缀，并补上部分终端把它报成 `ESC Ctrl+H` 的变体）承担，composer 因此少了一个单字节删词键。
- 确认卡片的交互不改：`Enter` 执行当前焦点按钮、默认焦点是「取消」。因此 `Ctrl+W` 之后直接按 `Enter` 只会取消；要真正关闭需先把焦点移到「关闭」。
- `/help` 同步：编辑行去掉 `W`、补 `Alt+Backspace`，并新增一行标签键位说明。

## Capabilities

### New Capabilities

无新增 capability。关闭入口是既有标签关闭流程（风险判定 + 确认卡片 + 关闭事务）的键盘补全，没有独立状态或子系统。

### Modified Capabilities

- `session-tabs`：标签快捷键集合新增 `Ctrl+W`；「标签栏鼠标交互」不再声称关闭只由鼠标发起；「标签快捷键的输入边界」的可用范围键位清单同步。
- `terminal-tui-prototype`：composer 编辑要求从 readline 键位清单中移除 `Ctrl+W`，按词删除改用 `Alt+Backspace`。

## Impact

- `src/input/event-types.ts`、`src/input/key-parser.ts`：新增 `close_tab` 语义事件，`\x17` 改绑为关闭标签，并补 `\x1b\x08` 的删词变体。
- `src/app/fullscreen/tabs/tab-bar-controller.ts`：快捷键分派新增关闭分支，直接复用既有 `requestClose`，不新增关闭状态或第二套风险判定。
- `src/commands/help-command-handler.ts`、`docs/tui-architecture.md`：键位文案与架构说明。
- `test/input/key-parser.test.js`、`test/app/fullscreen/tab-bar-controller.test.js`：按键映射与关闭入口用例。
- 用户可感知变化：**`Ctrl+W` 在 composer 里不再删除前一个词**；习惯 readline 的用户需要改用 `Alt+Backspace`。
