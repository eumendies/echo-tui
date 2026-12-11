## REMOVED Requirements

### Requirement: /hooks command 支持长 command 横向查看
**Reason**: 终端中的单行横向滑动无法让用户一眼看全长命令，且该能力要求为单行展示维护一套独立偏移与十余处重置状态。改为按可用宽度折行展示后，信息完整性只增不减，同时消除一类「偏移 + 重置」状态。

**Migration**: entry detail 的 command 值改为按可用内容宽度折行显示完整命令；`Left`/`Right` 在非编辑态不再改变可见窗口，在编辑态仍只移动编辑光标。系统不再提供横向查看位置，因此也不存在「切换上下文时重置横向查看位置」的语义。
