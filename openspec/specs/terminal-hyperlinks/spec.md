# terminal-hyperlinks Specification

## Purpose
定义终端原生 OSC 8 hyperlink 的安全生成、URL 白名单、零宽控制序列处理、fullscreen 选区与截断语义，以及不支持该能力终端的安全降级行为。

## Requirements
### Requirement: Terminal-native OSC 8 hyperlinks
系统 SHALL 使用 OSC 8 hyperlink 序列把受支持的链接渲染为终端原生可点击文本。hyperlink SHALL 在最终物理行或 table cell 的字符串组装阶段生成，SHALL NOT 参与 Markdown 换行、列宽、padding 或 display width 计算。每一条物理行和每一个 table cell SHALL 独立打开并关闭 hyperlink，SHALL NOT 让链接状态泄漏到后续文本、相邻 cell 或浮层。

#### Scenario: 段落中的 Markdown link 可点击
- **WHEN** 普通段落包含 `[文档](https://example.com/docs)`
- **THEN** 可见文本 SHALL 继续包含 `文档 (https://example.com/docs)`
- **THEN** 该可见文本 SHALL 被合法的 OSC 8 open/close 序列包裹
- **THEN** 终端支持 OSC 8 时 SHALL 允许用户通过终端原生方式打开目标 URL

#### Scenario: 链接跨行时每行独立闭合
- **WHEN** 一个 link 的可见文本因宽度限制跨多个物理行
- **THEN** 每一条物理行 SHALL 各自包含完整的 OSC 8 open/close
- **THEN** 任一行 SHALL NOT 依赖下一行补 close

#### Scenario: table cell 内 link 不污染相邻 cell
- **WHEN** table cell 内容包含 Markdown link
- **THEN** OSC 8 SHALL 在该 cell 内容闭合
- **THEN** 列分隔符、padding 和相邻 cell SHALL NOT 位于该 hyperlink 内

### Requirement: Safe hyperlink target policy
系统 SHALL 只对可解析且 scheme 属于 `http:`、`https:`、`mailto:` 的目标生成 hyperlink。目标包含 C0/C1 控制字符、DEL、空白、换行、空值、超过 2048 字符或不可解析内容时，系统 SHALL NOT 生成 OSC 8。非白名单 scheme 和相对路径 SHALL 保持普通文本投影，SHALL NOT 改变链接的可见文本。

#### Scenario: 允许的 scheme 生成 hyperlink
- **WHEN** Markdown link 目标为 `https://example.com`、`http://example.com` 或 `mailto:user@example.com`
- **THEN** 系统 SHALL 生成对应 OSC 8 hyperlink

#### Scenario: 高风险 scheme 保持普通文本
- **WHEN** Markdown link 目标为 `javascript:alert(1)`、`data:text/plain,x`、`file:///tmp/x` 或其他非白名单 scheme
- **THEN** 系统 SHALL 显示原有链接文本
- **THEN** 系统 SHALL NOT 生成 OSC 8

#### Scenario: 控制字符不能注入 OSC
- **WHEN** link 目标包含 ESC、BEL、换行或其他 C0/C1 控制字符
- **THEN** 系统 SHALL 拒绝该目标
- **THEN** 渲染输出 SHALL NOT 包含由该目标拼接出的额外终端控制序列

#### Scenario: 超长目标退化为普通文本
- **WHEN** link 目标长度超过 2048 字符
- **THEN** 系统 SHALL 保留可见链接文本
- **THEN** 系统 SHALL NOT 生成 OSC 8
- **THEN** 每条折行 SHALL NOT 重复完整超长目标

#### Scenario: 相对路径安全降级
- **WHEN** Markdown link 目标为相对路径或缺少 scheme
- **THEN** 系统 SHALL 保留可见文本和 URL 信息
- **THEN** 系统 SHALL NOT 生成可点击 hyperlink

#### Scenario: transcript 展示净化后的目标参与校验
- **WHEN** assistant transcript 目标包含控制字符，且 transcript 展示净化会删除该字符
- **THEN** Markdown 解析 SHALL 对净化后的可见目标执行 scheme 与控制字符校验
- **THEN** 直接向 Markdown renderer 传入原始控制字符时 SHALL 拒绝生成 OSC 8
- **THEN** 用户看到和点击的目标 SHALL 是同一段净化后地址

### Requirement: OSC 8 zero-width integration
系统 SHALL 把 OSC 8 视为零宽终端控制序列。可见宽度计算、文本裁剪、拖选复制和 footer/page 文本适配 SHALL 不把 OSC 字节计入列宽或复制内容。fullscreen 行截断在截断点仍存在 open hyperlink 时 SHALL 补写 close；选区高亮 SHALL 原样透传 OSC token，SHALL NOT 为其添加选区背景或拆分其中的参数字节。

#### Scenario: OSC 8 不影响 display width
- **WHEN** 一行包含被 OSC 8 包裹的可见文本
- **THEN** `displayWidth()` SHALL 等于仅计算可见文本得到的宽度
- **THEN** Markdown wrap、table 对齐和 safe render width SHALL 与未包裹时一致

#### Scenario: 复制选区不包含 OSC
- **WHEN** 用户拖选包含 hyperlink 的 fullscreen transcript 行并复制
- **THEN** 复制文本 SHALL 只包含可见字符与换行
- **THEN** 复制文本 SHALL NOT 包含 OSC 8、SGR 或其他终端控制序列

#### Scenario: 截断 hyperlink 时补 close
- **WHEN** fullscreen 瞬态浮层截断一行包含 open hyperlink 的左侧内容
- **THEN** 截断结果 SHALL 在 SGR reset 与 padding 之前补写 hyperlink close
- **THEN** 浮层内容 SHALL NOT 继承该 hyperlink

#### Scenario: 选区高亮不改变链接序列
- **WHEN** fullscreen 给包含 hyperlink 的行叠加选区背景
- **THEN** 系统 SHALL 保留原始 OSC 8 token
- **THEN** 系统 SHALL NOT 把 OSC 参数字节当作可见 grapheme 或额外列

#### Scenario: BEL 与 ST 终止符按同一规则识别
- **WHEN** styled line 使用 BEL 或 ST 终止 OSC 8 open/close
- **THEN** token 切分、open/close 状态跟踪和截断补齐 SHALL 识别同一种终止符
- **THEN** 系统 SHALL NOT 把 BEL 结尾的 close 当成 open 或普通可见文本

### Requirement: Terminal-native activation and fallback
系统 SHALL 依赖宿主终端激活 OSC 8 hyperlink，SHALL NOT 为 Markdown link 新增应用内点击区域、OS opener 或平台分支。系统 SHALL NOT 因终端未声明 OSC 8 能力而移除可见文本或阻断渲染。系统 SHALL NOT 新增专用配置项控制 Markdown hyperlink。

#### Scenario: 支持的终端原生打开
- **WHEN** 宿主终端支持 OSC 8 且用户使用该终端的链接激活手势
- **THEN** 终端 SHALL 打开目标 URL
- **THEN** echo-tui SHALL NOT 接管该点击或执行本地 opener

#### Scenario: 不支持的终端安全降级
- **WHEN** 宿主终端忽略 OSC 8
- **THEN** 用户 SHALL 继续看到原有链接文本和可见 URL
- **THEN** 渲染 SHALL NOT 抛错、换行错位或隐藏文本

#### Scenario: 不新增应用内鼠标区域
- **WHEN** fullscreen 绘制包含 hyperlink 的 transcript
- **THEN** 系统 SHALL NOT 为链接新增 pointer region
- **THEN** 既有会话拖选、滚轮和 Shift+拖拽终端选择语义 SHALL 保持不变
