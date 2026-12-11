import {surfaceFocusIds, type SurfaceContent} from './item';

/**
 * command surface 的选中标识约定。
 *
 * 适用边界：
 * - 存在分组、动态过滤、可删除实体或多层 focus 域的 surface 使用领域标识（`selectedId`）。
 *   标识值来自实体自身（会话 id、消息 id、文件 path、行 id），集合刷新后仍指向同一实体。
 * - 候选数组在一次 session 内稳定、且不存在分组的简单列表继续使用数值下标（`selectedIndex`）。
 *   不为纯形式统一而增加 id 映射层。
 */
export type SurfaceEntityId = string;

/**
 * 把领域选中标识解析为候选数组下标。
 *
 * 标识对应的实体已不在集合中时回落到首个候选，作为删除或过滤后的稳定边界值；
 * 空集合恒返回 0，调用方仍需自行判空后再取实体。
 * 解析只读取传入的集合，不依赖任何外部状态，因此 command 与 render 两层可以共用同一口径。
 */
export function resolveSelectionIndex<T>(
  items: readonly T[],
  getId: (item: T) => SurfaceEntityId,
  selectedId: SurfaceEntityId | undefined
): number {
  if (items.length === 0) {
    return 0;
  }

  const index = items.findIndex((item) => getId(item) === selectedId);
  return index >= 0 ? index : 0;
}

/**
 * 逆操作：取出指定下标的实体标识，用于导航后写回选中标识。
 * 下标越界时回落到首个候选，与 resolveSelectionIndex 的边界口径一致。
 */
export function selectionIdAt<T>(
  items: readonly T[],
  getId: (item: T) => SurfaceEntityId,
  index: number
): SurfaceEntityId | undefined {
  if (items.length === 0) {
    return undefined;
  }

  const bounded = Math.min(Math.max(0, Math.trunc(index) || 0), items.length - 1);
  return getId(items[bounded]);
}

/**
 * 把「可能已失效的选中标识」归一化为集合中实际存在的标识。
 * 集合非空但标识已消失时回落到首个候选；空集合返回空串，作为无选中项的稳定边界值。
 */
export function resolveSelectionId<T>(
  items: readonly T[],
  getId: (item: T) => SurfaceEntityId,
  selectedId: SurfaceEntityId | undefined,
  index: number = resolveSelectionIndex(items, getId, selectedId)
): SurfaceEntityId {
  return selectionIdAt(items, getId, index) ?? '';
}

/** 内容集合的项 id 本身就是领域标识，解析时按字符串直接比较。 */
const focusIdOf = (id: SurfaceEntityId): SurfaceEntityId => id;

/**
 * 把选中标识归一化为内容集合中实际存在的项 id；失效时落到首项，空集合返回空串。
 * `/memory`、`/mcp`、`/agents` 的焦点解析共用这一个口径。
 */
export function resolveFocusId(content: SurfaceContent, selectedId: SurfaceEntityId): string {
  return resolveSelectionId(surfaceFocusIds(content), focusIdOf, selectedId);
}

/**
 * 在内容集合的可聚焦项之间移动 delta 步；越界时停在边界项。
 * 集合为空时原样返回选中标识，调用方不需要额外判空。
 */
export function moveFocusId(content: SurfaceContent, selectedId: SurfaceEntityId, delta: number): string {
  const ids = surfaceFocusIds(content);
  const index = resolveSelectionIndex(ids, focusIdOf, selectedId);
  return selectionIdAt(ids, focusIdOf, index + delta) ?? selectedId;
}
