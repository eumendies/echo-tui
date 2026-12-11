## MODIFIED Requirements

### Requirement: 鼠标能力按交互列表生命周期启停
系统 SHALL 仅在 `ui.mouseInteractionEnabled` 为 `true`、stdin 与 stdout 均为 TTY、且当前可见 footer 为明确支持鼠标的交互列表时启用包含移动追踪的终端鼠标报告。支持的交互列表包括 slash suggestion、用户问题 choice、工具审批 choice、file picker，以及 handler 显式声明 pointer 能力的通用 `select`、`/resume`、`/copy` 与 `/diff` command session surface。系统 SHALL 使用支持移动、按下、释放和垂直滚轮报告的 SGR 扩展格式；当前 pointer consumer 存在匹配的可执行点击区域或右侧预览/详情滚轮区域时方可启用该模式。fullscreen 模式下，系统 SHALL 在鼠标交互开启且终端为 TTY 时保持不包含移动追踪的基础鼠标报告能力（用于会话视口滚轮），仅当存在与 active pointer consumer 匹配的可执行点击区域时升级为包含移动追踪的模式。在设置关闭、列表关闭、owner 切换、应用退出、信号清理或终端初始化失败时 SHALL 禁用此前启用的鼠标模式。系统 SHALL NOT 在 headless `--once`、非 TTY 路径或用户关闭 UI 鼠标交互时启用该模式。

#### Scenario: 开启 UI 鼠标交互后打开支持的交互列表
- **WHEN** `ui.mouseInteractionEnabled` 为 true
- **AND** slash suggestion、用户问题 choice、工具审批 choice、file picker，或已声明 pointer 能力的 select、resume、copy、diff command session surface 成为当前可见且接收输入的 surface
- **AND** stdin 与 stdout 均为 TTY
- **THEN** 系统 SHALL 启用 SGR 鼠标报告以接收移动、左键按下、左键释放和垂直滚轮坐标
- **THEN** 系统 SHALL 保持既有 raw mode 与 bracketed paste 行为

#### Scenario: 仅有预览滚轮区域的 surface 保持 tracking
- **WHEN** 当前 active pointer consumer 的 footer frame 没有可执行点击区域但仍有匹配身份的可见滚轮区域
- **THEN** 系统 SHALL 保持 tracking 并按当前 frame 的定位处理滚轮
- **THEN** 系统 SHALL NOT 因滚轮区域而生成可点击数据项

#### Scenario: fullscreen 模式无列表时保留滚轮能力
- **WHEN** fullscreen 模式、`ui.mouseInteractionEnabled` 为 true 且当前 footer 没有任何可点击区域或 footer 滚轮区域
- **THEN** 系统 SHALL 保持基础鼠标报告能力以接收垂直滚轮
- **THEN** 系统 SHALL NOT 启用移动追踪，也 SHALL NOT 因缺少可点击区域而请求 CPR

#### Scenario: 关闭 UI 鼠标交互时保持终端原生滚动路径
- **WHEN** `ui.mouseInteractionEnabled` 为 false
- **AND** 当前 footer 是支持鼠标的交互列表
- **THEN** 系统 SHALL NOT 输出鼠标模式 ANSI 序列或请求用于鼠标命中的 CPR
- **THEN** 系统 SHALL 保持键盘交互，并将终端原生鼠标与 scrollback 行为留给宿主终端

#### Scenario: 关闭或替换列表时恢复鼠标模式
- **WHEN** 已启用鼠标的当前支持列表关闭、被更高优先级 surface 替换或应用退出
- **THEN** 系统 SHALL 禁用其先前启用的鼠标报告；fullscreen 模式 SHALL 降级为基础滚轮报告能力而非完全关闭
- **THEN** 后续普通 composer 输入 SHALL NOT 因该列表残留终端鼠标模式而接收鼠标报告

#### Scenario: 非交互终端保持既有行为
- **WHEN** stdin 或 stdout 不是 TTY，或运行 headless `--once`
- **THEN** 系统 SHALL NOT 输出鼠标模式 ANSI 序列
- **THEN** 系统 SHALL 保持既有非交互输入、输出和退出语义
