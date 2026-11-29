## ADDED Requirements

### Requirement: 未声明滚轮能力的 modal 不阻断视口滚轮
用户问题消费者 SHALL 继续保持最高输入优先级并消费其键盘语义，但当它没有声明 footer 滚轮能力时，fullscreen 的 transcript 视口滚轮 SHALL 仍可被 input resolver/pointer 路由命中。系统 SHALL NOT 把 `getPointerConsumer()` 返回的 choice 消费者当作必须接管所有 wheel 的消费者；只有实际声明了 wheel target 的 footer 区域才拥有优先级。modal 关闭或被取消后，路由 SHALL 恢复原有视口与 composer 行为，不保留临时 wheel 权限。

#### Scenario: 用户问题 modal 无 footer wheel
- **WHEN** fullscreen question panel 活跃且用户问题消费者未声明 footer 滚轮能力
- **THEN** 滚轮落在 transcript 区域 SHALL 命中 fullscreen 视口
- **THEN** resolver SHALL NOT 因 modal 优先级丢弃该视口滚轮

#### Scenario: modal 关闭后恢复
- **WHEN** 用户问题 panel 关闭
- **THEN** 视口滚轮与原有 pointer 消费者路由 SHALL 恢复正常
- **THEN** 系统 SHALL NOT 保留仅供 modal 使用的临时滚轮状态
