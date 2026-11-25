import type {FooterHitRegion, FooterLayout, FooterWheelRegion} from '../types/render';
import type {PointerFrame, PointerRegion} from '../types/pointer';

type PointerFrameSource = {
  version: number; // 本帧渲染版本。
  footerCursorRow: number; // 光标在 footer 内的 0-based 行。
  footerCursorColumn: number; // 光标在 footer 内的 0-based 列。
  footerTopStable: boolean; // footer 顶部是否未移动。
  footerTopRow?: number; // fullscreen 提供的 footer 屏幕绝对首行。
  layout: FooterLayout; // 本帧布局。
  screenRegions?: PointerRegion[]; // 屏幕绝对坐标区域。
};

/**
 * 把 footer 布局上的候选区域转换成带归属身份的指针区域。
 *
 * 布局层只描述"哪里、点什么"（`target` + 范围），身份由调用方给出：
 * 没有当前 consumer 时不产出可执行区域，与改造前"无 interactionId 即不可执行"一致。
 */
function createPointerFrame(source: PointerFrameSource): PointerFrame {
  const interactionId = source.layout.pointerOwner || '';
  const footerRegions: PointerRegion[] = [];

  if (interactionId !== '') {
    for (const region of source.layout.hitRegions || []) {
      footerRegions.push(createRegion(interactionId, {kind: 'command', target: region.target}, region, 'select'));
    }

    for (const region of source.layout.wheelRegions || []) {
      footerRegions.push(createRegion(interactionId, {kind: 'wheel', pane: region.pane}, region));
    }
  }

  return {
    version: source.version,
    footerCursorRow: source.footerCursorRow,
    footerCursorColumn: source.footerCursorColumn,
    footerTopStable: source.footerTopStable,
    ...(source.footerTopRow === undefined ? {} : {footerTopRow: source.footerTopRow}),
    footerRegions,
    screenRegions: source.screenRegions || []
  };
}

function createRegion(
  owner: string,
  target: PointerRegion['target'],
  bounds: FooterHitRegion | FooterWheelRegion,
  hover?: PointerRegion['hover']
): PointerRegion {
  return {
    owner,
    target,
    rowStart: bounds.rowStart,
    rowEnd: bounds.rowEnd,
    columnStart: bounds.columnStart,
    columnEnd: bounds.columnEnd,
    ...(hover === undefined ? {} : {hover})
  };
}

export {
  createPointerFrame
};

export type {
  PointerFrameSource
};
