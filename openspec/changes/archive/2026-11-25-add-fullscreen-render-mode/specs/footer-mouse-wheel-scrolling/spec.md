## MODIFIED Requirements

### Requirement: 滚轮沿用当前鼠标能力及终端原生滚动边界
系统 SHALL 仅在 `ui.mouseInteractionEnabled` 为 true、TTY 可用且当前 active consumer 声明右栏滚轮能力时处理对应区域的滚轮报告。启用 tracking 期间落在左栏、单列列表、面板外、标题、边框和分隔线的滚轮 SHALL 被忽略，系统 SHALL NOT 尝试转交或回放宿主原生 scrollback。设置关闭、非 TTY/headless、unsupported surface（包括 `/effort`）及列表关闭时 SHALL 保持既有键盘和终端原生滚动路径。fullscreen 模式下，未命中任何 footer 滚轮区域的滚轮报告 SHALL 按 `fullscreen-transcript-viewport` 滚动会话窗口视口，而不是被忽略。

#### Scenario: 鼠标开启但滚轮命中左栏或面板外
- **WHEN** inline 模式下受支持 footer 开启 tracking 且滚轮落在右侧 wheel region 之外
- **THEN** 系统 SHALL 不改变列表、预览、composer 或 transcript
- **THEN** 系统 SHALL NOT 伪造宿主 scrollback 滚动

#### Scenario: fullscreen 模式面板外滚轮滚动会话
- **WHEN** fullscreen 模式开启鼠标交互且滚轮落在会话窗口而非任何 footer 滚轮区域
- **THEN** 系统 SHALL 按会话视口语义滚动已提交内容
- **THEN** 系统 SHALL NOT 改变当前 surface 的选中项、焦点或会话状态

#### Scenario: 关闭设置恢复原生路径
- **WHEN** 用户关闭 UI 鼠标交互或关闭支持的列表
- **THEN** 系统 SHALL 禁用对应鼠标 tracking 并清除滚轮区域与校准
- **THEN** 用户 SHALL 能按宿主终端既有方式使用原生 scrollback
