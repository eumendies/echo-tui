## MODIFIED Requirements

### Requirement: Inline Markdown styles
系统 SHALL 对普通文本中的 inline code、bold、italic、strikethrough 和 links 提供安全的终端投影。inline color/style SHALL 来自当前 render theme，且 SHALL 不影响 display width 计算，且 SHALL NOT 泄漏 ANSI 样式到后续行。受支持的 Markdown link SHALL 同时生成终端原生 OSC 8 hyperlink；非法 scheme 或无效目标 SHALL 保留普通文本样式。

#### Scenario: inline code 高亮显示
- **WHEN** 普通段落、列表项或引用中包含 inline code
- **THEN** inline code 内容 SHALL 使用当前 render theme 的 inline code 样式显示
- **THEN** inline code marker SHALL NOT 作为普通反引号噪声显示

#### Scenario: bold 和 italic 使用 ANSI 样式
- **WHEN** 普通段落、列表项或引用中包含 bold 或 italic 标记
- **THEN** render 层 SHALL 使用当前 render theme 的 bold 或 italic 样式显示对应文本
- **THEN** 样式 SHALL 在对应 inline span 结束处闭合

#### Scenario: link 保留目标信息并可点击
- **WHEN** 普通段落、列表项、引用或 heading 中包含 Markdown link
- **THEN** render 层 SHALL 显示 link text
- **THEN** render 层 SHALL 保留 URL 的可见信息，避免用户无法看到目标地址
- **THEN** link 文本 SHALL 使用当前 render theme 的 link 样式
- **THEN** 目标 URL 通过安全校验时 SHALL 生成终端原生 OSC 8 hyperlink

#### Scenario: 不安全的 link 目标降级
- **WHEN** Markdown link 目标使用非白名单 scheme、相对路径或包含控制字符
- **THEN** render 层 SHALL 继续显示 link text 与可见 URL
- **THEN** render 层 SHALL NOT 生成 OSC 8 hyperlink

#### Scenario: 平衡括号的 link 目标
- **WHEN** Markdown link 目标为 `https://example.com/Foo_(bar)`
- **THEN** render 层 SHALL 把完整平衡括号目标用于可见 URL 与 OSC 8
- **THEN** render 层 SHALL NOT 在第一个 `)` 处截断目标

#### Scenario: 未闭合的 link 目标不生成截断链接
- **WHEN** Markdown link 目标包含无法闭合的圆括号
- **THEN** render 层 SHALL 安全降级，不生成指向截断目标的 OSC 8

### Requirement: Table cell inline Markdown
系统 SHALL 在 table cell 内容中复用普通文本的 inline Markdown 投影。inline 样式 SHALL 来自当前 render theme，且 SHALL 不影响列宽和 display width 计算，且 SHALL NOT 泄漏 ANSI 样式或 OSC 8 hyperlink 到后续 cell 或 row。

#### Scenario: table cell 支持 inline code
- **WHEN** table cell 内容包含 inline code
- **THEN** inline code 内容 SHALL 使用与普通段落一致的 theme code 样式显示
- **THEN** inline code marker SHALL NOT 作为普通反引号噪声显示

#### Scenario: table cell 支持 bold italic link
- **WHEN** table cell 内容包含 bold、italic 或 Markdown link
- **THEN** render 层 SHALL 使用与普通段落一致的 theme inline 样式显示对应文本
- **THEN** link SHALL 保留 URL 的可见信息
- **THEN** 安全 link 目标 SHALL 生成终端原生 OSC 8 hyperlink

#### Scenario: table cell inline 样式不影响列宽
- **WHEN** table cell inline 样式或 OSC 8 产生终端控制序列
- **THEN** render 层 SHALL 基于无控制序列的可见文本计算列宽和 wrap
- **THEN** 每条输出行 SHALL 不超过当前 terminal safe render width

#### Scenario: table cell hyperlink 不跨 cell
- **WHEN** table cell 内容包含有效 hyperlink
- **THEN** OSC 8 SHALL 在该 cell 的可见内容结束处闭合
- **THEN** 列分隔符、padding 与相邻 cell SHALL NOT 继承该 hyperlink

#### Scenario: 极窄 table fallback 明文降级
- **WHEN** 当前宽度不足以容纳 table 最小列宽与分隔符
- **THEN** render 层 SHALL 使用既有 raw source 文本 fallback
- **THEN** 该 fallback SHALL NOT 生成 OSC 8 hyperlink
- **THEN** 该例外 SHALL NOT 破坏可见文本与非表格内容的 link 行为

## ADDED Requirements

### Requirement: Heading inline links
系统 SHALL 在 heading 内容中复用 inline Markdown 投影。heading 内的 link SHALL 同时保留 heading 的强调样式、link 的 theme 样式、可见 URL 信息和终端原生 OSC 8 hyperlink 语义。heading marker 去除、宽度、换行与 continuation 缩进 SHALL NOT 因启用 inline link 而改变。

#### Scenario: heading 内 Markdown link 可点击
- **WHEN** heading 内容包含 `[文档](https://example.com/docs)`
- **THEN** heading SHALL 显示 link 文本和可见 URL
- **THEN** link SHALL 使用 heading 强调样式与 link 颜色
- **THEN** 安全目标 SHALL 被 OSC 8 包裹

#### Scenario: heading 内其他 inline 样式保持
- **WHEN** heading 内容包含 inline code、bold 或 italic
- **THEN** render 层 SHALL 按普通文本相同的 inline 规则投影
- **THEN** heading SHALL 保持原有 marker 去除、宽度和换行行为

### Requirement: Bare HTTP(S) URL autolinking
系统 SHALL 在普通 inline 文本中识别裸 `http://` 和 `https://` URL，并在安全校验通过时生成终端原生 hyperlink。裸 URL 识别 SHALL NOT 进入 inline code、fenced code block、已有 Markdown link 的目标、table 分隔结构或 transcript 原文。句末标点和未配对右括号 SHALL 保守地排除在 URL 之外。

#### Scenario: 裸 HTTPS URL 可点击
- **WHEN** 普通段落包含 `请访问 https://example.com/docs 查看`
- **THEN** `https://example.com/docs` SHALL 被识别为 link
- **THEN** 可见文本 SHALL 保持 URL 原文
- **THEN** 安全目标 SHALL 生成 OSC 8 hyperlink

#### Scenario: 句末标点不进入目标
- **WHEN** 裸 URL 后紧跟 `。`、`.`、`,`、`;`、`:`、`!` 或 `?`
- **THEN** 该标点 SHALL 留在 URL 之外的普通文本中
- **THEN** hyperlink 目标 SHALL NOT 包含该句末标点

#### Scenario: 代码内容不自动链接
- **WHEN** inline code 或 fenced code block 内容包含 `https://example.com`
- **THEN** render 层 SHALL 按代码文本显示
- **THEN** 系统 SHALL NOT 为该 URL 生成 OSC 8

#### Scenario: Markdown link 优先于裸 URL
- **WHEN** 普通文本包含 `[文档](https://example.com)`
- **THEN** render 层 SHALL 按 Markdown link 投影
- **THEN** SHALL NOT 对目标 URL 部分重复生成第二个 link span

#### Scenario: 中文标点结束裸 URL
- **WHEN** 裸 URL 后紧跟 `。`、`，`、`、`、`；`、`：`、`！`、`？` 或全角右括号且没有空格
- **THEN** 该标点与后续正文 SHALL 留在 URL 之外的普通文本中
- **THEN** OSC 8 目标 SHALL 只包含标点前的 URL
