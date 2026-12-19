## MODIFIED Requirements

### Requirement: 历史重绘预算配置
系统 SHALL 仅在实际运行 inline 后端时于 `/config` 的“常规”Tab 提供“历史重绘预算”设置，持久化字段 SHALL 为 `ui.historyRenderLineLimit`，默认值 SHALL 为 `1000`。有效值 SHALL 仅为 `500`、`1000`、`2000`、`5000`、`10000` 和 `0`，其中 `0` SHALL 显示为“不限”；缺失、非数值、非整数或不在档位集合内的值 SHALL 独立回退默认值。该设置 SHALL 只影响 inline 主会话历史重绘，不影响模型上下文。inline 模式下实际可回看范围 SHALL 由宿主终端 scrollback 上限决定；fullscreen 主会话 SHALL 允许按需滚动到更早的可用历史，不受重绘预算或展示缓存容量限制。

#### Scenario: 显示与调节预算档位
- **WHEN** 用户在常规页选中历史重绘预算并按 Left 或 Right
- **THEN** 草稿 SHALL 在 500、1,000、2,000、5,000、10,000 行和不限的有序档位间移动，到两端时保持当前值
- **THEN** 页面 SHALL 展示当前行数或“不限”，并用单行 hint 说明控制恢复会话时渲染的消息行数、不影响模型上下文，回看仍受宿主终端限制
- **THEN** hint SHALL NOT 展开软预算、完整块或超限等实现细节

#### Scenario: 全屏保留 inline 设置
- **WHEN** 用户在全屏常规页切换渲染模式草稿或保存其他设置
- **THEN** 历史重绘预算 SHALL NOT 出现在常规页或焦点顺序中
- **THEN** 已配置的有效 inline 预算 SHALL 保留，包含 `0`

#### Scenario: 可回看上限与渲染预算独立
- **WHEN** 应用输出超过当前终端滚动历史或全屏展示缓存容量，包括用户选择不限预算的情况
- **THEN** inline 模式下实际可回看的范围 SHALL 仍受终端滚动历史配置限制，应用 SHALL NOT 因预算设置而修改该配置
- **THEN** fullscreen 主会话 SHALL 仍可滚动到缓存以外的有效可见历史
- **THEN** 预算和缓存容量 SHALL NOT 与窗口高度混淆，窗口高度只决定一屏可见行数

#### Scenario: 草稿与运行时隔离
- **WHEN** 用户修改历史重绘预算但尚未保存，或确认放弃草稿
- **THEN** 系统 SHALL NOT 修改配置文件或已生效的预算
- **THEN** 切换 Tab SHALL 保留未保存草稿，关闭时 SHALL 沿用统一 dirty 保护

#### Scenario: 保存预算保留其他配置
- **WHEN** 用户激活“保存常规设置”且草稿有效
- **THEN** 系统 SHALL 原子写入 `ui.historyRenderLineLimit`，保留其他 UI 字段和未知配置
- **THEN** 常规页 SHALL 更新 dirty 基线、显示保存反馈并保持打开

#### Scenario: 无效配置独立回退
- **WHEN** 配置字段缺失或为 `"1000"`、`750`、负数、小数、null 等非法值
- **THEN** 系统 SHALL 只将该字段回退为 1,000 行，不影响其他有效设置

#### Scenario: 零值明确表示不限
- **WHEN** 配置字段为数值 `0`
- **THEN** inline SHALL 使用不限，SHALL NOT 因 falsy 判断回退默认值

#### Scenario: 无效草稿不得写入
- **WHEN** 保存时历史预算草稿不属于有效档位集合
- **THEN** 配置中心 SHALL 显示可理解的校验错误且 SHALL NOT 写入配置文件
