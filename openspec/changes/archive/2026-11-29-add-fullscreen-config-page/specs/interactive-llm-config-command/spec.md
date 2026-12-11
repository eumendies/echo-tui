## MODIFIED Requirements

### Requirement: 终端交互与清理
配置中心 SHALL 使用现有 ANSI 控制序列、主 UI footer redraw（inline）或 fullscreen 整帧绘制（fullscreen）与 stdin raw mode 能力实现交互；配置 surface 自身 SHALL NOT 切换 alternate screen，终端屏幕模式由渲染后端统一管理。退出、取消、保存、Ctrl+C 或异常结束时，系统 SHALL 遵循主 UI 的终端清理路径恢复 raw mode、光标和 ANSI 样式。

#### Scenario: inline 不使用 alternate screen
- **WHEN** inline 后端打开 `/config`
- **THEN** 系统 SHALL NOT 因配置面板进入或离开 terminal alternate screen
- **THEN** 面板 SHALL 通过主 UI footer command surface redraw 呈现

#### Scenario: fullscreen 使用整屏页面
- **WHEN** fullscreen 后端打开 `/config`
- **THEN** 系统 SHALL 在既有 alternate screen 中以整屏页面呈现配置中心
- **THEN** 配置 surface 自身 SHALL NOT 再次切换屏幕模式

#### Scenario: 基础键盘操作
- **WHEN** 配置面板处于列表、详情或文本编辑状态
- **THEN** 系统 SHALL 支持方向键移动、Enter 激活或提交、Esc 返回或取消和 Ctrl+C 退出
- **THEN** 文本编辑 SHALL 支持普通可打印字符、Backspace 和中文字符输入

#### Scenario: 显式保存选项
- **WHEN** 用户在 provider 列表页或 provider 详情页移动到保存选项
- **AND** 用户按 Enter
- **THEN** 配置面板 SHALL 执行保存前校验和配置写入

#### Scenario: 退出恢复终端
- **WHEN** 主 UI 保存、取消 `/config` 或被 Ctrl+C 中断
- **THEN** 系统 SHALL 恢复终端 raw mode 状态、显示光标并重置 ANSI 样式
- **THEN** 后续 shell 输入 SHALL 不受配置面板影响
