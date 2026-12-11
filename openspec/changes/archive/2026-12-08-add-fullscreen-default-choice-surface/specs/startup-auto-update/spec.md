## MODIFIED Requirements

### Requirement: 更新提示 surface
可提示状态且呈现门控满足时，系统 SHALL 以 choice surface 呈现更新提示，包含中文标题（如「更新可用」）、当前版本与最新版本说明、按序排列的三个选项 `立即更新`、`稍后提醒`、`忽略此版本` 及各自描述，以及键位提示。默认键盘焦点 SHALL 位于「稍后提醒」（提示为自动弹出，避免误触 Enter 直接触发退出与全局安装）。↑/↓ SHALL 移动焦点，Enter SHALL 确认当前选项，Esc SHALL 等同「稍后提醒」。提示 SHALL 不写入 transcript，SHALL NOT 切换 alternate screen，SHALL 使用既有 footer surface 与 ANSI 渲染机制。呈现形态 SHALL 由渲染后端决定：inline 后端 SHALL 使用既有 choice card，fullscreen 后端 SHALL 使用全宽贴底 surface；fullscreen 形态 SHALL NOT 渲染圆角边框，SHALL NOT 占用 footer 首行「回到底部」槽位，SHALL 保留上方 transcript，且三个选项及其描述 SHALL 继续可见。

#### Scenario: 提示内容与选项
- **WHEN** 可提示状态就绪且呈现门控满足
- **THEN** footer SHALL 显示 choice surface 而不是 composer
- **THEN** surface SHALL 显示标题、当前版本与最新版本说明、三个中文选项与描述、键位提示

#### Scenario: fullscreen 提示形态
- **WHEN** fullscreen 后端呈现更新提示
- **THEN** TUI SHALL 渲染全宽贴底 surface 而不是圆角 choice card
- **THEN** surface SHALL 保留上方会话窗口，并显示三个选项及其描述
- **THEN** surface SHALL NOT 占用 footer 首行「回到底部」槽位

#### Scenario: 默认焦点与键位
- **WHEN** 更新提示出现
- **THEN** 默认键盘焦点 SHALL 位于「稍后提醒」
- **THEN** ↑/↓ SHALL 在选项间移动焦点，Enter SHALL 确认当前选项，Esc SHALL 触发与「稍后提醒」相同的决策

#### Scenario: 提示不写 transcript
- **WHEN** 更新提示出现、移动焦点或关闭
- **THEN** transcript SHALL NOT 新增任何记录
