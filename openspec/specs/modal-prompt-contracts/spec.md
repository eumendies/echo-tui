# modal-prompt-contracts Specification

## Purpose
TBD - created by archiving change refactor-modal-prompt-layer. Update Purpose after archive.
## Requirements
### Requirement: 阻塞式提示面板暴露统一输入端口
系统 SHALL 以 `ModalPromptPort` 描述阻塞式提示面板的输入能力：活跃判定、footer surface 投影与键盘事件处理。工具审批、用户问题、文件选择与启动更新四类面板 SHALL 满足同一端口。端口 SHALL NOT 包含渲染层类型（如鼠标 target、指针区域）或输入仲裁链位置字段（如消费者 id、modal 标记）。

#### Scenario: 四类提示面板满足同一端口
- **WHEN** 组合根把工具审批、用户问题、文件选择或启动更新接入输入仲裁链
- **THEN** 每个面板 SHALL 直接提供活跃判定、surface 投影与键盘处理三个能力
- **THEN** 组合根 SHALL NOT 为每个面板分别重复编写这三个能力的转发闭包
- **THEN** 消费者 id 与 modal 标记 SHALL 由组合根提供，面板类 SHALL NOT 感知自己在链路中的位置

#### Scenario: 无 surface 的浮层不冒充提示面板
- **WHEN** 一个交互对象只接管键盘、不向 footer 投影 `CommandSurface`
- **THEN** 它 SHALL NOT 被要求实现 surface 投影
- **THEN** 它 MAY 以独立消费者条目接入，且 SHALL NOT 为满足端口伪造空面板

### Requirement: 输入仲裁链只依赖端口
`ActiveInputRoutingOptions` 与 `ActiveInputResolver` SHALL 只依赖 `ModalPromptPort` 与各面板的窄领域能力，SHALL NOT 导入具体面板类。渲染层指针目标到面板领域方法的映射 SHALL 位于组合根，面板类 SHALL NOT 导入或接收渲染层指针类型。

#### Scenario: resolver 不导入具体面板类
- **WHEN** 开发者阅读输入仲裁模块
- **THEN** 该模块 SHALL NOT 出现具体提示面板类的 import
- **THEN** 面板的指针能力 SHALL 以窄领域方法名出现在选项类型中，而不是完整面板类型

#### Scenario: 指针 target 映射留在组合根
- **WHEN** 鼠标命中一个选择项或文件选择条目目标
- **THEN** 渲染层 target 到面板领域方法的翻译 SHALL 由组合根完成
- **THEN** `src/app/modal/` 下的模块 SHALL NOT 依赖指针协议类型

#### Scenario: 输入优先级不因端口化改变
- **WHEN** 多个提示面板同时活跃
- **THEN** 解析顺序 SHALL 保持用户问题、工具审批、文件选择、启动更新、status line 浮层、subagent 视图、活跃 command session、会话引用准备、本地 surface、model tuning、普通 composer
- **THEN** 高优先级面板关闭后 SHALL 直接回落到仍活跃的次高优先级消费者

