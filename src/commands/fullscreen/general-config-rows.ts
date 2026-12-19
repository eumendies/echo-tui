/**
 * fullscreen 常规页的行投影：状态栏与沙箱在右栏直接展开，不进入子页面。
 *
 * 行集合由 handler 与渲染层共用，避免动态焦点错位；inline 仍使用
 * `commands/config/state` 的旧行集合，两套 UI 只在数据上共享 GeneralConfigState。
 */
import {STATUS_LINE_SEGMENT_KEYS} from '../../config/app-settings-config';
import {getGeneralConfigGroups, getGeneralConfigRowIds} from '../config/state';

import type {GeneralConfigRowId} from '../config/state';
import type {GeneralConfigState} from '../../types/command';

export type FullscreenGeneralRowId =
  | Exclude<GeneralConfigRowId, 'statusLine' | 'sandbox' | 'historyRenderLineLimit'>
  | `statusline:${typeof STATUS_LINE_SEGMENT_KEYS[number]}`
  | 'sandbox:mode'
  | 'sandbox:network'
  | `sandbox:path:${number}`
  | 'sandbox:addPath';

export type FullscreenGeneralGroup = {
  id: string; // 分组稳定标识。
  label: string; // 分组标题。
  rowIds: FullscreenGeneralRowId[]; // 该组当前实际存在的展开行。
};

const STATUS_LINE_ROW_IDS = STATUS_LINE_SEGMENT_KEYS.map((segment) => `statusline:${segment}` as const);

/** 过滤仅供 inline 使用的预算行，再展开状态栏与沙箱。 */
function expandRows(rowIds: readonly GeneralConfigRowId[], paths: string[]): FullscreenGeneralRowId[] {
  return rowIds.flatMap((rowId): FullscreenGeneralRowId[] => {
    if (rowId === 'historyRenderLineLimit') return [];

    if (rowId === 'statusLine') {
      return [...STATUS_LINE_ROW_IDS];
    }

    if (rowId === 'sandbox') {
      return ['sandbox:mode', 'sandbox:network', ...paths.map((_path, index) => `sandbox:path:${index}` as const), 'sandbox:addPath'];
    }

    return [rowId];
  });
}

/**
 * 当前草稿下的完整行集合：审批模型行随审批模式动态插入，沙箱目录行紧随网络开关。
 */
export function getFullscreenGeneralRowIds(state: Pick<GeneralConfigState, 'draft' | 'sandbox'>): FullscreenGeneralRowId[] {
  return expandRows(getGeneralConfigRowIds(state), state.sandbox?.extraWritablePaths ?? []);
}

/** 分组和焦点使用相同的行投影。 */
export function getFullscreenGeneralGroups(state: Pick<GeneralConfigState, 'draft' | 'sandbox'>): FullscreenGeneralGroup[] {
  const paths = state.sandbox?.extraWritablePaths ?? [];
  return getGeneralConfigGroups(state).map((group) => ({id: group.id, label: group.label, rowIds: expandRows(group.rowIds, paths)}));
}
