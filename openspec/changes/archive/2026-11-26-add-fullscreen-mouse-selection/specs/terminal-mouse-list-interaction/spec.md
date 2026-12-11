## MODIFIED Requirements

### Requirement: 鼠标能力按交互列表生命周期启停
系统 SHALL 在 stdin 与 stdout 均为 TTY 且满足任一条件时启用终端鼠标报告：`ui.mouseInteractionEnabled` 为 `true`，或当前处于 fullscreen 模式（会话窗口的滚轮与拖选是基础能力，不受该设置限制）。报告模式 SHALL 由当前帧区域推导：存在可执行点击区域（slash suggestion、用户问题 choice、工具审批 choice、file picker、handler 显式声明 pointer 能力的 `select`、`/resume`、`/copy`、`/diff` command session surface，或 fullscreen 的会话窗口控件与选区）时启用含移动追踪的模式；仅存在滚轮区域时启用不含移动追踪的基础模式。系统 SHALL 使用支持移动、按下、释放和垂直滚轮报告的 SGR 扩展格式。在可点击区域消失、owner 切换、应用退出、信号清理或终端初始化失败时 SHALL 相应降级或禁用鼠标模式。系统 SHALL NOT 在 headless `--once`、非 TTY 路径，或非 fullscreen 且用户关闭 UI 鼠标交互时启用该模式。

#### Scenario: 开启 UI 鼠标交互后打开支持的交互列表
- **WHEN** `ui.mouseInteractionEnabled` 为 true
- **AND** slash suggestion、用户问题 choice、工具审批 choice、file picker，或已声明 pointer 能力的 select、resume、copy、diff command session surface 成为当前可见且接收输入的 surface
- **AND** stdin 与 stdout 均为 TTY
- **THEN** 系统 SHALL 启用 SGR 鼠标报告以接收移动、左键按下、左键释放和垂直滚轮坐标
- **THEN** 系统 SHALL 保持既有 raw mode 与 bracketed paste 行为

#### Scenario: 仅有预览滚轮区域的 surface 保持 tracking
- **WHEN** 当前帧没有可执行点击区域但仍有可见滚轮区域
- **THEN** 系统 SHALL 保持基础鼠标报告并按当前 frame 的定位处理滚轮
- **THEN** 系统 SHALL NOT 因滚轮区域而生成可点击数据项

#### Scenario: fullscreen 模式无列表时保留滚轮能力
- **WHEN** fullscreen 模式且当前帧没有任何可执行点击区域
- **THEN** 系统 SHALL 保持鼠标报告能力以接收垂直滚轮
- **THEN** 系统 SHALL NOT 因缺少可点击区域而请求 CPR

#### Scenario: 关闭 UI 鼠标交互时保持终端原生滚动路径
- **WHEN** `ui.mouseInteractionEnabled` 为 false
- **AND** 应用处于 inline 模式
- **AND** 当前 footer 是支持鼠标的交互列表
- **THEN** 系统 SHALL NOT 输出鼠标模式 ANSI 序列或请求用于鼠标命中的 CPR
- **THEN** 系统 SHALL 保持键盘交互，并将终端原生鼠标与 scrollback 行为留给宿主终端

#### Scenario: fullscreen 关闭设置仍保留滚轮与拖选
- **WHEN** fullscreen 模式、stdin 与 stdout 均为 TTY，且 `ui.mouseInteractionEnabled` 为 false
- **THEN** 系统 SHALL 保持鼠标报告以接收垂直滚轮与左键拖拽
- **THEN** 系统 SHALL 因选区区域存在而使用含移动追踪的模式
- **THEN** 系统 SHALL NOT 为状态栏等可选交互产出区域

#### Scenario: 关闭或替换列表时恢复鼠标模式
- **WHEN** 已启用鼠标的当前支持列表关闭、被更高优先级 surface 替换或应用退出
- **THEN** 系统 SHALL 禁用其先前启用的鼠标报告；fullscreen 模式 SHALL 降级为基础滚轮与拖选能力而非完全关闭
- **THEN** 后续普通 composer 输入 SHALL NOT 因该列表残留终端鼠标模式而接收鼠标报告
