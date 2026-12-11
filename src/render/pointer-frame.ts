import type {PointerClickTarget, PointerFrame, PointerRegion, PointerWheelTarget} from '../types/pointer';

type PointerFrameSource = {
  version: number; // 本帧渲染版本。
  footerCursorRow: number; // 光标在 footer 内的 0-based 行。
  footerCursorColumn: number; // 光标在 footer 内的 0-based 列。
  footerTopStable: boolean; // footer 顶部是否未移动。
  footerTopRow?: number; // fullscreen 提供的 footer 屏幕绝对首行。
  regions: PointerRegion[]; // 生产方已带 owner 与 space 的完整区域。
};

/** 区域身份所需的最小信息：显式判别联合，避免 Pick 把联合压平后无法按 kind 收窄。 */
type PointerRegionIdentity =
  | {owner: string; kind: 'click'; target: PointerClickTarget}
  | {owner: string; kind: 'wheel'; target: PointerWheelTarget};

/**
 * 把生产方给出的完整区域包装成版本化帧。
 *
 * 本函数不解析任何语义：身份由布局/控件产出方补齐，坐标空间写在区域自身上，
 * 因此帧构造与 footer 布局、fullscreen 窗口都不存在形状耦合。
 */
function createPointerFrame(source: PointerFrameSource): PointerFrame {
  return {
    version: source.version,
    footerCursorRow: source.footerCursorRow,
    footerCursorColumn: source.footerCursorColumn,
    footerTopStable: source.footerTopStable,
    ...(source.footerTopRow === undefined ? {} : {footerTopRow: source.footerTopRow}),
    regions: source.regions
  };
}

/**
 * 区域身份 = owner + 语义目标。
 *
 * 同一元素跨帧保持稳定，因此它同时是 hover 去重键与渲染层判断高亮的依据：
 * 路由层与 fullscreen 渲染层必须共用这一份派生，避免键格式出现两份实现。
 */
function createPointerRegionKey(region: PointerRegionIdentity): string {
  if (region.kind === 'wheel') {
    return `${region.owner}:wheel:${region.target.pane}`;
  }

  const target = region.target;
  if (target.kind === 'command') {
    // 领域标识型的 target 用 id 区分；下标型 target 仍用 index。
    const identity = 'id' in target.target
      ? target.target.id
      : 'index' in target.target
        ? target.target.index
        : target.target.page;
    return `${region.owner}:command:${target.target.kind}:${identity}`;
  }

  if (target.kind === 'composer') {
    return `${region.owner}:composer:${target.control}`;
  }

  if (target.kind === 'popover') {
    return `${region.owner}:popover:${target.action}:${target.action === 'select' ? target.index : ''}`;
  }

  if (target.kind === 'notice') {
    return `${region.owner}:notice:${target.instance}`;
  }

  if (target.kind === 'tab') {
    // 标签身份参与键：同一动作在不同槽位上必须能区分 hover。
    return `${region.owner}:tab:${target.action}:${target.id || ''}`;
  }

  return `${region.owner}:transcript:${target.action}:${target.key || ''}`;
}

export {
  createPointerFrame,
  createPointerRegionKey
};

export type {
  PointerFrameSource
};
