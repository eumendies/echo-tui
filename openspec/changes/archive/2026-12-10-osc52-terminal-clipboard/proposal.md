## Why

当前剪贴板写入只能 spawn 平台命令（`pbcopy` / `clip` / `wl-copy` / `xclip` / `xsel`），因此复制能力取决于「应用所在的那台机器是否装了剪贴板工具」。通过 SSH 或容器运行 TUI 时，远端通常没有这些命令也没有 `DISPLAY`，拖选复制和 `/copy` 会直接失败，而这正是终端用户最常见的远程场景。

OSC 52 让终端本身代写**终端所在机器**的剪贴板，只依赖一条输出序列，天然穿透 SSH 与容器；不支持的终端会按规范静默忽略，降级无风险。

## What Changes

- `src/app/clipboard.ts` 增加第二条写入通道：把文本编码成 OSC 52 序列写入终端输出流。
- 写入策略固定为「命令优先、OSC 52 兜底」，不新增配置项：命令通道有回执，OSC 52 没有，顺序不可颠倒。
- 超过保守长度上限的文本不发送 OSC 52（不截断，改为报不可用），避免剪贴板内容被静默截短。
- 用户可见行为保持不变：成功与失败提示沿用既有文案，不向用户暴露走了哪条通道。

## Capabilities

### New Capabilities
- `terminal-clipboard`: 定义剪贴板写入的通道选择顺序、OSC 52 序列生成与长度上限、结果契约，以及非 TTY 与 headless 场景的降级行为。

### Modified Capabilities
无。`/copy`、拖选复制、`CommandHost` 剪贴板结果的既有要求不变。

## Impact

- 代码：`src/app/clipboard.ts`、`src/app/fullscreen/ui.ts`、`src/app/command/command-host.ts`、`src/app/session-runtime.ts`（装配注入终端输出通道）、`src/commands/copy-command-handler.ts`。
- 终端：新增 OSC 52 输出序列，属零宽控制序列，不进入 fullscreen 帧缓冲，也不改变光标位置。
- 无新增依赖；不改变 transcript、agent loop、tool 审批或 headless `--once` 路径。
- 手动验证需要真实终端（kitty / Ghostty / WezTerm / iTerm2 等）与一次 SSH 或清空 `PATH` 的降级场景。
