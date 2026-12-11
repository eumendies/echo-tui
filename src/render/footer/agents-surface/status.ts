/**
 * `/agents` 的领域值到可见文案的本地化。
 *
 * command 层只提供 `active`、`shadowed`、`project` 这类领域取值；状态标签、符号、
 * 语气与范围统计文案都在这里生成，卡片与整屏页面因此共用同一套词汇。
 */
import { normalizeSingleLineText } from '../cells';

import type { AgentsCommandSurface, SurfaceBadge } from '../../../types/command';

export type StatusProjection = {
  label: string; // 不依赖颜色即可识别的短状态文本。
  marker: string; // 状态的冗余视觉符号。
  token: 'success' | 'warning' | 'danger' | 'muted'; // 状态对应的主题语气。
};

/** command 层给出的提示行：系统提示、错误与成功反馈，顺序即显示顺序。 */
export type AgentsMessage = {
  text: string; // 待显示的提示文本，渲染前统一清洗。
  token: 'danger' | 'success' | 'warning'; // 语气：错误、成功反馈、系统提示。
};

/** 收集 `/agents` 的提示行；卡片与整屏页面共用同一顺序与语气。 */
export function collectAgentsMessages(surface: AgentsCommandSurface): AgentsMessage[] {
  return [
    ...(surface.notice ? [{text: surface.notice, token: 'warning' as const}] : []),
    ...(surface.error ? [{text: surface.error, token: 'danger' as const}] : []),
    ...(surface.feedback ? [{text: surface.feedback, token: 'success' as const}] : [])
  ];
}

/** 未知状态回落到清洗后的原始文本，不把它误报成任何已知状态。 */
export function resolveStatus(status: string | undefined): StatusProjection {
  if (status === 'active') return {label: '生效', marker: '●', token: 'success'};
  if (status === 'shadowed') return {label: '被覆盖', marker: '◐', token: 'warning'};
  if (status === 'invalid') return {label: '无效', marker: '!', token: 'danger'};
  if (status === 'reserved') return {label: '保留', marker: '!', token: 'warning'};
  if (status === 'diagnostic') return {label: '诊断', marker: '!', token: 'warning'};
  if (status === 'stale') return {label: '不可用', marker: '!', token: 'warning'};
  const label = normalizeSingleLineText(status || '未知');
  return {label, marker: '?', token: 'warning'};
}

export function formatSource(sourceKind: string | undefined): string {
  return sourceKind === 'builtin' ? '内置' : sourceKind === 'project' ? '项目' : sourceKind === 'user' ? '用户' : '未知来源';
}

export function formatCapability(capability: string | undefined): string {
  return capability === 'readonly' ? '只读' : capability === 'general' ? '通用' : '';
}

/** 附加标记按维度本地化；取值未知时回落到原始值，不吞掉领域事实。 */
export function formatBadge(badge: SurfaceBadge): string {
  if (badge.kind === 'source') return formatSource(badge.value);
  if (badge.kind === 'capability') return formatCapability(badge.value);
  return badge.value === 'enabled' ? '启用' : badge.value === 'disabled' ? '停用' : '启停不可用';
}

/** 顶栏统计只描述启用候选而非当前可调用；配置异常时不发布有效启停数量。 */
export function formatStats(surface: AgentsCommandSurface): string {
  const stats = surface.stats;
  if (!stats) return '';
  if (stats.unavailable) return `配置异常 · 委派不可用 · ${stats.issueCount} 异常`;
  return `${stats.enabledCount !== undefined ? `${stats.enabledCount} 启用候选 · ${stats.disabledCount ?? 0} 停用` : `${stats.agentCount} Agent`}${stats.issueCount > 0 ? ` · ${stats.issueCount} 异常` : ''}`;
}
