## MODIFIED Requirements

### Requirement: 全局配置与自动更新
用户配置、主题与全局模型默认值 SHALL 为进程级共享。配置变化时系统 SHALL 把新的配置快照广播到所有标签的运行时，并刷新各自的模型缓存、渲染偏好与失效的 context usage；SHALL NOT 只刷新活动标签。自动更新提示 SHALL 仅在所有标签都空闲时呈现，包括没有任何标签正在运行 assistant turn、shell、pending 消息、引用准备、审批、提问、文件选择、命令面板、subagent 视图、BTW 会话或模型调节。任一标签忙碌时，更新提示 SHALL 保持待命并在后续重试。

#### Scenario: 配置变化刷新所有标签
- **WHEN** 用户通过 `/config` 修改模型或状态栏设置并保存
- **THEN** 所有标签 SHALL 读取到新的配置快照
- **THEN** 受影响的标签 SHALL 刷新自己的模型与渲染状态

#### Scenario: 其他标签忙碌时延迟更新提示
- **WHEN** 标签 A 空闲、标签 B 正在运行 assistant turn，且发现新版本
- **THEN** 系统 SHALL NOT 呈现更新提示
- **THEN** 标签 B 结束且所有标签空闲后，系统 SHALL 再尝试呈现

#### Scenario: 所有标签空闲时呈现
- **WHEN** 所有标签均无进行中的请求、shell、提示、命令面板或草稿
- **THEN** 系统 SHALL 允许呈现更新提示
- **THEN** 更新提示 SHALL 继续按既定输入优先级参与路由
