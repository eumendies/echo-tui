import type {TabPointerAction} from '../types/pointer';

/** 标签条带与浮层共用的语义 owner，不依赖具体绘制层。 */
const TAB_BAR_OWNER = 'tab-bar';

/** 已解析的标签 hover 语义；入口类动作的身份为空串。 */
type TabHoverTarget = {
  action: TabPointerAction; // 标签条带或浮层中的被悬停动作。
  id: string; // 动作对应的标签身份；入口没有身份。
};

/** 从指针路由产生的稳定区域身份读取标签语义；非标签区域返回 null。 */
function parseTabHoverTarget(hoveredRegionId: string | undefined): TabHoverTarget | null {
  if (!hoveredRegionId) return null;
  const parts = hoveredRegionId.split(':');
  return parts.length === 4 && parts[0] === TAB_BAR_OWNER && parts[1] === 'tab'
    ? {action: parts[2] as TabPointerAction, id: parts[3]}
    : null;
}

export {TAB_BAR_OWNER, parseTabHoverTarget};
export type {TabHoverTarget};
