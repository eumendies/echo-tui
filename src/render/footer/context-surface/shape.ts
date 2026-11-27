/**
 * token 数与 context 分类的单一来源：`/context` 面板、fullscreen `ctx` 浮层与 `/usage` 家族共用。
 *
 * 这里只做「segment → 层级分类 / 主题 token / 紧凑数字」的纯计算，不感知渲染宽度、
 * 行预算或终端输出，因此各渲染器不会各养一份分类常量或一份 humanizer。
 */
import type {FooterTheme} from '../../../config/theme-config';
import type {ContextUsage, ContextUsageSegment, ContextUsageSegmentCategory} from '../../../types/agent';

const SEGMENT_LABELS: Record<ContextUsageSegmentCategory, string> = {
  system: '系统提示词',
  memory: 'Memory',
  skills: 'Skills',
  tools: '工具',
  messages: '消息',
  reasoning: '推理'
};

/** 顶层分类顺序；投影中的 system 已聚合 memory 与 skills。 */
const TOP_LEVEL_CATEGORIES: readonly ContextUsageSegmentCategory[] = ['system', 'tools', 'messages', 'reasoning'];

/** 只作为系统提示词子项展示的分类，不参与顶层聚合。 */
const SYSTEM_PROMPT_CHILD_CATEGORIES: readonly ContextUsageSegmentCategory[] = ['memory', 'skills'];

type ContextUsageProjection = {
  contextWindow: number; // 归一化后的窗口大小，恒为非负有限数。
  usedTokens: number; // 归一化后的已用 token，恒为非负有限数。
  topLevelSegments: ContextUsageSegment[]; // 只含非零顶层分类。
  systemPromptChildren: ContextUsageSegment[]; // 只含非零的系统提示词子项。
};

/**
 * 把互斥的 usage segment 投影为「系统提示词包含 Memory / Skills」的层级结构。
 *
 * 聚合值只存在于投影结果里，不回写 usage：`/context` 面板与 `ctx` 浮层都读同一份，
 * 因此两处的分类 token 与百分比必然一致。
 */
function createContextUsageProjection(usage: ContextUsage): ContextUsageProjection {
  const tokensByCategory = new Map<ContextUsageSegmentCategory, number>();

  for (const segment of usage.segments || []) {
    tokensByCategory.set(segment.category, (tokensByCategory.get(segment.category) || 0) + Math.max(0, segment.tokens));
  }

  const tokenCount = (category: ContextUsageSegmentCategory): number => tokensByCategory.get(category) || 0;
  const systemPromptTokens = tokenCount('system') + tokenCount('memory') + tokenCount('skills');
  const systemPromptSegment: ContextUsageSegment = {category: 'system', tokens: systemPromptTokens};
  const topLevelSegments: ContextUsageSegment[] = [
    systemPromptSegment,
    ...TOP_LEVEL_CATEGORIES.slice(1).map((category): ContextUsageSegment => ({category, tokens: tokenCount(category)}))
  ].filter((segment) => segment.tokens > 0);
  const systemPromptChildren = SYSTEM_PROMPT_CHILD_CATEGORIES
    .map((category): ContextUsageSegment => ({category, tokens: tokenCount(category)}))
    .filter((segment) => segment.tokens > 0);

  return {
    contextWindow: normalizeTokens(usage.contextWindow),
    usedTokens: normalizeTokens(usage.usedTokens),
    topLevelSegments,
    systemPromptChildren
  };
}

/** 分类对应的主题颜色 token；未知分类回退到 warning，与 `/context` 面板的既有配色一致。 */
function contextSegmentToken(category: ContextUsageSegmentCategory): keyof FooterTheme['colors'] {
  if (category === 'system') {
    return 'accent';
  }

  if (category === 'memory') {
    return 'warning';
  }

  if (category === 'skills') {
    return 'plan';
  }

  if (category === 'tools') {
    return 'success';
  }

  if (category === 'messages') {
    return 'accentStrong';
  }

  return 'warning';
}

/** 把 token 数压成紧凑展示文本（`8K` / `1.5K` / `2M`），非法值按 0 处理。 */
function humanizeTokens(tokens: number): string {
  const value = normalizeTokens(tokens);

  if (value < 1000) {
    return String(value);
  }

  if (value < 1_000_000) {
    const compact = value / 1000;
    return compact >= 100 || Number.isInteger(compact) ? `${compact.toFixed(0)}K` : `${compact.toFixed(1)}K`;
  }

  const compact = value / 1_000_000;
  return Number.isInteger(compact) ? `${compact.toFixed(0)}M` : `${compact.toFixed(1)}M`;
}

function normalizeTokens(tokens: number): number {
  return Math.max(0, Math.round(Number.isFinite(tokens) ? tokens : 0));
}

export {
  SEGMENT_LABELS,
  contextSegmentToken,
  createContextUsageProjection,
  humanizeTokens
};

export type {ContextUsageProjection};
