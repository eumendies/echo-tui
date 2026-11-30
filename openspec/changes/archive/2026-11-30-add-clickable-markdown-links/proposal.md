## Why

当前 Markdown 渲染只把 `[label](url)` 展开为带链接样式的 `label (url)` 纯文本，用户仍需要手动选中或复制 URL。现代终端已经支持 OSC 8 hyperlink，可以在不引入鼠标命中或平台打开逻辑的前提下，让链接由终端原生打开。

## What Changes

- 为 Markdown 中已识别的 inline link 生成 OSC 8 hyperlink，同时继续显示 `label (url)`，保留目标地址可见性。
- 扩展 inline 解析范围：heading 内的 inline span 和裸 `http://` / `https://` URL 也生成可点击链接。
- 仅允许 `http:`、`https:` 与 `mailto:` 生成 hyperlink；其他 scheme 或无效目标保持普通文本，不产生可点击序列。
- Markdown link 目标支持平衡圆括号；裸 URL 在中文标点处结束。目标超过 2048 字符时退化为普通文本，避免长 URL 在每一行重复完整 OSC 8 目标造成输出膨胀。
- transcript 展示文本先执行控制字符净化，再校验净化后的链接目标；极窄 table fallback 明确作为不可点击的普通文本降级。
- 每个物理行和 table cell 独立打开、关闭 OSC 8，链接换行不改变显示宽度、换行、列宽或 ANSI 样式闭合规则。
- 终端控制序列工具识别 OSC 8：宽度计算与选区复制移除链接序列，fullscreen 浮层截断链接时补齐 close，避免链接泄漏到浮层或相邻文本。
- 不支持 OSC 8 的终端自然退化为普通文本；不新增配置项，也不新增应用内鼠标点击或 OS opener。

## Capabilities

### New Capabilities

- `terminal-hyperlinks`: 终端 OSC 8 hyperlink 的安全生成、scheme 白名单、零宽处理、fullscreen 行缓冲/选区/截断语义与不支持终端的降级行为。

### Modified Capabilities

- `markdown-terminal-rendering`: Markdown inline link、heading inline span 与裸 URL 的可见投影新增可点击语义，同时保持现有可见文本、宽度和样式约束。

## Impact

- 影响 `src/terminal/ansi.ts`、`src/render/layout.ts`、`src/render/markdown/`、`src/render-fullscreen/transcript/`、`src/render-fullscreen/overlay/line-slice.ts` 及对应测试。
- 不改变 transcript 原文、provider 输入、持久化格式、主题 schema、命令接口或配置格式。
- inline 与 fullscreen 共用同一 Markdown 投影；只替换终端输出序列，不新增模式专属命令或鼠标区域。
