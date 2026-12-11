## Context

当前 link 只存在于 Markdown inline span 的视觉样式里：inline parser 把 `[label](url)` 展开成 `label (url)`，再由 `markdownStyle(theme, 'link', ...)` 着色。渲染结果没有携带目标 URL，所以终端无法把这段文本识别为链接。

项目同时有两个输出后端：inline 直接写终端 scrollback，fullscreen 把渲染行存入应用私有行缓冲。两边共享 Markdown 投影，因此点击语义必须在共享投影里生成，不能只在某一个后端补。

fullscreen 现有的宽度、选区复制和浮层截断只承诺处理 SGR，代码注释和历史测试都明确假设“不产出 OSC 8”。引入 hyperlink 后，OSC 8 必须被当作零宽控制序列处理，否则会同时破坏 `displayWidth()`、拖选复制和瞬态浮层覆盖。

## Goals / Non-Goals

**Goals:**

- 使用终端原生 OSC 8，让支持该能力的终端通过 `Cmd+click` / `Ctrl+click` 打开 Markdown 链接。
- 覆盖普通段落、列表、引用、heading、table cell 中已识别的 Markdown link，以及裸 `http://` / `https://` URL。
- 只允许 `http:`、`https:`、`mailto:` 生成 hyperlink；目标 URL 不允许注入新的终端控制序列。
- 保持现有可见文本、换行、宽度、主题样式、transcript 原文与 provider 输入不变。
- fullscreen 的选区复制得到纯文本，浮层截断不会把 hyperlink 状态泄漏到覆盖层或相邻内容。

**Non-Goals:**

- 不实现应用内单击打开链接，不新增 pointer hit region、链接打开命令或平台 opener。
- 不新增 `ui` 配置项或终端能力探测；不支持 OSC 8 的终端自然退化为普通文本。
- 不改变 Markdown block 识别、table 列宽算法、主题 schema、transcript record 或持久化格式。
- 不把 fenced code block 内的 URL/link 语法变成可点击链接。

## Decisions

### 1. 用 OSC 8，而不是应用内鼠标命中

采用终端标准 `OSC 8 ; params ; URI ST`，由宿主终端决定如何激活和打开。支持该序列的终端会显示可点击文本；不支持的终端通常忽略该序列，只剩原有文本。

应用内单击需要自己维护每条链接的屏幕列、处理滚动/裁剪/浮层坐标，再按平台执行 `open` 或 `xdg-open`。这会引入新的安全边界和跨平台差异，却只换来单击而非终端原生的修饰键点击，因此不作为首版方案。

### 2. 在 span 上保存 link，在物理行输出时套 OSC 8

`StyledSpan` 增加可选的已校验 URL。`findInlineLink()` 继续返回 `label (url)` 可见文本，同时把目标 URL 放在 span 元数据里。

换行仍按 grapheme 和可见宽度处理；直到 `renderPhysicalLine()` 或 table cell 的最终字符串组装阶段，才对带 link 的 span 应用 `ansi.hyperlink()`。这样：

- OSC 8 不参与 wrap 宽度计算；
- 每一条物理行独立 open/close，链接跨行时不会把后续行误纳入同一个链接；
- table cell 在自身渲染边界内闭合，不会污染列分隔符或相邻 cell。

`mergeAdjacentSpans()` 必须同时比较 style 与 link，避免同色但目标不同的相邻链接被合并。

### 3. heading 复用 inline parser，link 样式与 heading 样式组合

heading 目前直接使用整段 heading style，不解析 inline span。本变更让 heading 也调用 `parseInlineSpans()`，再对每个 span 叠加 heading 强调样式；link span 继续保留 link 颜色。OSC 8 仍只在物理行输出阶段添加。

这样可以支持 `## 查看 [文档](https://example.com)`，同时不改变 heading 的 marker 去除、宽度和换行规则。

### 4. 裸 URL 采用保守识别

仅识别 `http://` 和 `https://` 开头的裸 URL。识别发生在普通 inline 文本中，因此 inline code、Markdown link 目标、heading 之外的 code fence 内容不会被二次解析。

裸 URL 遇到 `。，、；：！？` 和全角右括号时立即结束，避免把后续中文正文吞进目标；ASCII 句末标点仍在候选尾部剥离。右括号只在 URL 内没有对应左括号时剥离，计数只做一次，避免尾部大量括号造成平方级裁剪。

Markdown link 目标使用平衡圆括号扫描，支持 `Foo_(bar)` 这类路径；目标无法闭合时整段保留原文，不生成截断链接。inline 投影开始时一次收集 link 与裸 URL 候选，解析位置只向前推进，避免每个 span 重新扫描剩余文本。

### 5. URL 安全校验在 Markdown 解析层完成

只接受可被 `new URL()` 解析且 protocol 为 `http:`、`https:`、`mailto:` 的目标。目标中包含 C0/C1、DEL、空白或换行时拒绝生成链接。目标字符串超过 2048 字符时不生成 OSC 8，避免超长目标在每条折行上重复导致输出体积按行数放大。非法 scheme、相对路径、空目标和解析失败都保持现有普通文本投影。

交互式 transcript 的第一道边界是 `sanitizeTerminalText`：模型输出中的控制字符会在进入 Markdown 解析前删除。因此安全校验针对**净化后的可见目标**进行；直接向 Markdown renderer 传入原始控制字符仍会拒绝生成链接。这样用户看到和点击的始终是同一段已净化地址。

OSC 8 helper 只接收已经通过校验的目标，不把 URL 策略下沉到终端控制序列层。

### 6. 终端控制序列统一按“零宽 token”处理

扩展共享 ANSI 能力：

- `stripAnsi()` 同时移除 CSI 与 OSC，保证 `displayWidth()`、选区复制和文本裁剪不会把 escape 字节算进可见宽度；
- 提供共享的 ANSI token 切分能力，供 fullscreen 的行截断和选区高亮使用；
- 行截断在仍有 hyperlink open 时补 `closeHyperlink()`，再执行 SGR reset 和 padding；
- 选区高亮把 OSC token 原样透传，不为其写入选区背景，也不把其字节当成 grapheme。

BEL 与 ST 都是合法 OSC 终止符；token 切分、open/close 识别必须使用同一套终止符规则。极窄 table 的 raw source fallback 是既有安全降级，不解析 inline link，因此该例外明确不提供 hyperlink，而不是重写表格布局。

### 7. 不做终端能力探测

OSC 8 的失败模式是“终端忽略序列，仍显示文本”，足以安全降级。探测 `TERM_PROGRAM`、`TERM` 或 tmux 状态会引入不完整的终端矩阵，而且无法覆盖自定义终端和转发场景；因此默认始终生成合法 OSC 8，不新增配置开关。

## Risks / Trade-offs

- [风险] 某些旧终端可能不支持 OSC 8，用户仍只能看到普通文本 → 这是预期降级；手动验证至少覆盖一个支持 OSC 8 的终端和一个忽略该序列的终端。
- [风险] 不支持 OSC 8 的 tmux/screen 转发可能吞掉或忽略序列 → 不改变可见文本；文档说明需要宿主终端和复用器支持。
- [风险] 裸 URL 识别可能把句子尾部标点误纳入目标 → 使用保守边界和独立测试覆盖中英文句末、括号与 Markdown link 优先级。
- [风险] fullscreen 的行截断/选区仍假设只有 SGR → 通过共享 token 切分和链接 close 补齐测试覆盖，任何 OSC 字节都不得参与列宽。
- [风险] URL scheme 白名单可能让用户觉得部分链接“不可点” → 保留现有可见 `label (url)` 文本，并在 spec 中明确只有安全 scheme 生成 hyperlink。
- [风险] 2048 字符上限会让极长 URL 失去点击能力 → 保持完整可见文本，优先避免每条折行重复目标造成流式重绘膨胀。
- [风险] 极窄 table fallback 不生成 hyperlink → 作为普通文本安全降级记录在规格与测试中，不以复杂表格重排换取边缘宽度下的点击能力。

## Migration Plan

无数据迁移、配置迁移或持久化格式变化。发布后新旧 transcript 都会在重新投影时生成 hyperlink；回滚只需移除 OSC 8 生成，原始 Markdown 与 transcript 内容不受影响。
