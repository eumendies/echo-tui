import { displayWidth } from '../layout';

import type {
  AgentsCommandSurface,
  ChoiceCommandSurface,
  CommandSurface,
  HooksCommandSurface,
  InfoCommandSurface,
  McpCommandSurface,
  MemoryCommandSurface,
  PromptsCommandSurface,
  ResumeCommandSurface,
  SkillsCommandSurface,
  StatusCommandSurface,
  TasksCommandSurface,
  UsageCommandSurface
} from '../../types/command';

/**
 * 由本模块生成提示的 surface 集合。
 *
 * `/config` 不在此列：它的提示随模型/预设/沙箱等子视图排版，由 `config-surface.ts` 就地生成，
 * 引入统一入口只会要求这里复制一份视图分派。
 */
export type HintedCommandSurface = Exclude<CommandSurface, {kind: 'config'}>;

/**
 * 键位提示的派生上下文。
 *
 * 提示本身由 surface 的领域状态决定；只有「当前是否有可滚动内容」属于视口事实，
 * 无法从 surface 读出，因此由 renderer 在排版阶段补充。
 */
export type SurfaceHintContext = {
  diffViewSwitch?: boolean; // 详情是否允许切换 unified/split；只有 `/diff` 使用。
  pannable?: boolean; // 内容是否超出可见窗口；true 时提示需列出翻页与跳转键。
  width?: number; // 提示可用列数，调用方已扣除渲染层保留的末端一列；缺省视为不限宽。
};

/**
 * 按 surface 种类与当前状态生成底部键位提示。
 *
 * 本模块是 command surface 提示文案的唯一来源：handler 不携带文案，键位体系调整只需改这里。
 * 返回值是不含 ANSI 的纯文本，着色与裁剪由各 surface renderer 负责。
 */
export function surfaceHint(surface: HintedCommandSurface, context: SurfaceHintContext = {}): string {
  switch (surface.kind) {
    case 'info':
      return infoHint(surface);
    case 'select':
      return 'Enter 选择 · Up/Down 移动 · Esc 取消';
    case 'scale':
    case 'effort':
      return 'Enter 应用 · ←/→ 调整 · Esc 取消';
    case 'confirm':
      // confirm 的可见操作行由 renderConfirmSurface 着色拼装；此处提供等价纯文本以保持入口完备。
      return `Enter ${surface.confirmLabel} · Esc ${surface.cancelLabel}`;
    case 'resume':
      return resumeHint(surface);
    case 'copy':
      return copyHint(context.pannable === true, context.width);
    case 'file_picker':
      return '鼠标悬停/点击 · ↑↓ 移动 · → 预览/进入目录 · ← 返回 · Space 选择 · Enter 插入 · Esc 取消';
    case 'diff':
      return diffHint(context.diffViewSwitch === true, context.width);
    case 'btw':
      return 'Esc 返回主会话';
    case 'choice':
      return choiceHint(surface);
    case 'context':
      return '上下文占用详情 · 按任意键关闭';
    case 'memory':
      return memoryHint(surface, context.pannable === true);
    case 'mcp':
      return mcpHint(surface);
    case 'agents':
      return agentsHint(surface);
    case 'hooks':
      return hooksHint(surface, context.width);
    case 'tasks':
      return tasksHint(surface, context.width);
    case 'skills':
      return skillsHint(surface, context.width);
    case 'prompts':
      return promptsHint(surface, context.width);
    case 'status':
      return statusHint(surface);
    case 'usage':
      return usageHintFor(surface.view, context.pannable === true);
  }
}

/**
 * copy 面板的提示：分页只在内容溢出时出现，窄终端按列数逐级收起次要动作。
 *
 * 候选串从「全量」排到「只留主操作」，取第一条放得下的；最窄一档仍保留退出键。
 */
function copyHint(pannable: boolean, width = Number.POSITIVE_INFINITY): string {
  const candidates = pannable
    ? [
      '↑↓ 移动/滚动 · →/Tab 预览 · ← 列表 · Space 选择 · Enter 复制 · PgUp/PgDn 翻页 · Esc 取消',
      '↑↓ 移动/滚动 · Space 选择 · Enter 复制 · PgUp/PgDn 翻页 · Tab 预览 · Esc 取消',
      '↑↓ 移动/滚动 · Space 选择 · Enter 复制 · PgUp/PgDn 翻页 · Esc 取消'
    ]
    : ['↑↓ 移动/滚动 · →/Tab 预览 · ← 列表 · Space 选择 · Enter 复制 · Esc 取消'];

  // 共用的逐级降级尾巴：先收起换栏，再收起选择说明，最后只留四个主操作键。
  return [...candidates,
    '↑↓ 移动/滚动 · Space 选择 · Enter 复制 · Tab 预览 · Esc 取消',
    '↑↓ 移动/滚动 · Space 选择 · Enter 复制 · Esc 取消',
    '↑↓ 移动 · Space · Enter · Esc'
  ].find((hint) => displayWidth(hint) <= width) ?? 'Esc 取消';
}

/**
 * `/diff` 的提示：视图切换只在详情能并排时出现，窄终端按列数收起切换说明。
 */
function diffHint(canSwitch: boolean, width = Number.POSITIVE_INFINITY): string {
  const candidates = canSwitch
    ? ['↑↓ 选择/滚动 · ←→ 切换焦点 · v 视图 · Enter/Esc 关闭', '↑↓ 选择/滚动 · v 视图 · Enter/Esc 关闭']
    : ['↑↓ 选择/滚动 · ←→ 切换焦点 · Enter/Esc 关闭'];

  return [...candidates, '↑↓ 滚动 · Enter/Esc 关闭', 'Enter/Esc 关闭'].find((hint) => displayWidth(hint) <= width) ?? 'Enter/Esc 关闭';
}

/**
 * 信息面板的提示由「退出键位」决定：Esc、Enter/Esc、取消进行中的动作，或尚不可退出。
 */
function infoHint(surface: InfoCommandSurface): string {
  switch (surface.dismissal) {
    case 'pending':
      return '请稍候';
    case 'cancel':
      return 'Esc 取消';
    case 'enter-or-esc':
      return 'Enter/Esc 关闭';
    case undefined:
    case 'esc':
      return 'Esc 关闭';
  }
}

/**
 * 双栏会话浏览器：Enter 的业务语义与删除能力由 action 区分。
 */
function resumeHint(surface: ResumeCommandSurface): string {
  return surface.action === 'reference'
    ? '↑↓ 选择/滚动 · →/Tab 预览 · ← 列表 · Enter 引用 · Esc 取消'
    : '↑↓ 选择/滚动 · →/Tab 预览 · ← 列表 · Enter 恢复 · d 删除 · Esc 取消';
}

/**
 * 通用选择卡片的提示：keymap 声明该卡片接受的交互形态，焦点落在行内输入时左右键改为移光标。
 */
function choiceHint(surface: ChoiceCommandSurface): string {
  const hint = baseChoiceHint(surface);
  // 校验未通过属于领域状态而非键位；渲染层决定把它们拼在同一行，避免挤占卡片正文。
  return surface.validationMessage ? `${hint} · ${surface.validationMessage}` : hint;
}

function baseChoiceHint(surface: ChoiceCommandSurface): string {
  switch (surface.keymap) {
    case 'snooze':
      return '↑/↓ 移动 · Enter 确认 · Esc 稍后提醒';
    case 'prompt-input':
      return 'Enter 确认 · Backspace 删除 · Esc 取消';
    case 'submit':
      return '←/→ 切换问题 · Enter 提交 · Esc 取消';
    case 'questions': {
      const focused = surface.options[surface.focusedIndex];
      if (focused?.inlineInput) {
        return '←/→ 移动光标 · Up/Down 离开 Other · Enter 确认 · Esc 取消';
      }

      const tabHint = surface.tabs ? '←/→ 切换问题 · ' : '';
      return surface.selectionMode === 'multiple'
        ? `鼠标悬停/点击 · ${tabHint}Space 选择/取消 · Enter 确认 · Up/Down 移动 · Esc 取消`
        : `鼠标悬停/点击 · ${tabHint}Enter 确认 · Up/Down 选择 · Esc 取消`;
    }
    case undefined:
      return '鼠标悬停/点击 · ↑/↓ 移动 · Enter 确认 · Esc 取消';
    case 'confirm':
      // `i` 只属于审批的全宽面板；按 variant 判断，避免其他 confirm 卡片误提示。
      return surface.variant === 'permission-surface'
        ? '鼠标悬停/点击 · ↑/↓ 移动 · Enter 确认 · i 查看完整 · Esc 取消'
        : '鼠标悬停/点击 · ↑/↓ 移动 · Enter 确认 · Esc 取消';
  }
}

/**
 * memory 面板：编辑态与确认态是模态，其余按 section 区分可用动作。
 */
function memoryHint(surface: MemoryCommandSurface, pannable = false): string {
  if (surface.mode === 'edit') {
    return surface.catalogForm
      ? '↑/↓ 切换字段 · Enter 保存 · Ctrl+J 换行 · Esc 取消'
      : '编辑 memory · Enter 保存 · Ctrl+J 换行 · Esc 取消';
  }

  if (surface.mode === 'deleteConfirm') {
    return '↑/↓ 选择 · Enter 确认 · Esc 取消';
  }

  if (surface.section === 'types') {
    return '↑/↓ 选择 · Enter 打开 · Esc 关闭';
  }

  if (surface.section === 'user-detail' || surface.section === 'item-detail') {
    return `↑/↓ 选择 · Enter/Space 激活${pannable ? ' · PgUp/PgDn 正文' : ''} · Esc 返回`;
  }

  return '↑/↓ 选择 · Enter 打开 · Space 启停 · Esc 返回';
}

/**
 * mcp 面板：行内编辑优先于视图语义，其余按 view 区分。
 */
function mcpHint(surface: McpCommandSurface): string {
  if (surface.editing) {
    return 'Enter 提交 · Esc 取消';
  }

  switch (surface.view) {
    case 'overview':
      return 'Space 启停 · Enter 进入/新增/保存 · Esc 退出';
    case 'server':
      return 'Space 启停 · Enter 编辑/进入 · Esc 返回';
    case 'entries':
      return 'd 删除条目 · Enter 编辑/新增 · Esc 返回';
    case 'entryDetail':
      return 'd 清空密钥值 · Enter 编辑 · Esc 返回';
    case 'inventory':
      return '只读浏览 · Esc 返回';
    case 'discardConfirm':
    case 'deleteConfirm':
      return '↑/↓ 选择 · Enter 确认 · Esc 取消';
    case 'error':
      return 'Enter/Esc 返回';
  }
}

/**
 * agents 面板：行内字段编辑优先；详情页在存在未保存启停草稿时前置状态说明。
 */
function agentsHint(surface: AgentsCommandSurface): string {
  if (surface.editField) {
    return '输入字段 · Enter 应用 · Esc 取消字段编辑';
  }

  switch (surface.mode) {
    case 'instructions':
      return '编辑 instructions · Ctrl+J 换行 · Enter/Esc 返回表单';
    case 'tools':
    case 'skills':
      return '↑/↓ 选择 · Space 多选 · Enter 激活可见选项 · Esc 返回表单';
    case 'confirm':
      return '↑/↓ 选择 · Enter 激活 · Esc 取消并保留草稿';
    case 'form':
      return '↑/↓ 选择 · Enter 激活 · ←/→ 调整策略 · Esc 取消不保存';
    case 'detail':
      return `${surface.unsavedEnablement ? '未保存 · ' : ''}↑/↓ 选择 · Enter/Space/←/→ 切换开关 · 保存后生效 · Esc 取消返回`;
    case 'list':
      return 'Tab/Shift+Tab 切换范围 · ↑/↓ 选择 · Enter 打开 · Esc 关闭';
  }
}

/**
 * hooks 面板：行内编辑优先于层级；事件列表只能查看 Hook。
 *
 * 整屏页面把可用列数传进来，此时按宽度逐级收起次要动作；inline 卡片不给宽度，
 * 仍得到完整提示（卡片自己按内宽裁剪），因此两处的可见输出都不会被对方约束。
 */
function hooksHint(surface: HooksCommandSurface, width = Number.POSITIVE_INFINITY): string {
  const candidates = candidatesFor(surface);
  return candidates.find((hint) => displayWidth(hint) <= width) ?? candidates[candidates.length - 1];
}

/** 提示候选串：从全量排到只留主操作，取第一条放得下的。 */
function candidatesFor(surface: HooksCommandSurface): string[] {
  if (surface.mode === 'events') {
    return [
      '↑/↓ 选择事件 · Enter 查看 Hook · Esc 关闭',
      '↑/↓ 选择 · Enter 查看 · Esc 关闭',
      '↑/↓ 选择 · Enter 查看',
      'Esc 关闭'
    ];
  }

  if (surface.editTarget === 'command') {
    return [
      '编辑命令 · ←/→ 移动光标 · Enter 确认 · Esc 返回',
      '编辑命令 · Enter 确认 · Esc 返回',
      'Enter 确认 · Esc 取消'
    ];
  }

  if (surface.editTarget === 'timeoutMs') {
    return ['编辑超时时间 · Enter 确认 · Esc 返回', 'Enter 确认 · Esc 取消'];
  }

  if (surface.mode === 'entryDetail') {
    // 命令正文折行后靠左右键纵向滚动阅读，首行才宣传该键位。
    return surface.detailIndex === 0
      ? [
          '↑/↓ 移动 · ←/→ 查看命令 · Enter 编辑 · Esc 返回',
          '↑/↓ 移动 · ←/→ 滚动 · Enter 编辑 · Esc',
          '↑/↓ 移动 · Enter 编辑 · Esc 返回',
          'Enter 编辑 · Esc 返回'
        ]
      : [
          '↑/↓ 移动 · Enter 编辑/执行/保存 · Esc 返回',
          '↑/↓ 移动 · Enter 执行 · Esc 返回',
          'Enter 执行 · Esc 返回'
        ];
  }

  return [
    '↑/↓ 选择 · Enter 查看/执行 · d 删除 · t 测试 · Esc 返回',
    '↑/↓ 选择 · Enter 执行 · d 删除 · t 测试 · Esc',
    'Enter 执行 · d 删除 · t 测试 · Esc',
    'd 删除 · t 测试 · Esc',
    'Esc 返回'
  ];
}

/**
 * tasks 面板：列表、详情与停止确认三层键位互不相同。
 *
 * 整屏页面把可用列数传进来，此时按宽度逐级收起说明与次要动作；inline 卡片不给宽度，
 * 仍得到完整提示（卡片自己按内宽裁剪）。
 */
function tasksHint(surface: TasksCommandSurface, width = Number.POSITIVE_INFINITY): string {
  const candidates = surface.mode === 'list'
    ? ['↑↓ 选择 · Enter 查看 · r 刷新 · Esc 关闭', '↑↓ 选择 · Enter 查看 · Esc 关闭', 'Enter 查看 · Esc 关闭', 'Esc 关闭']
    : surface.mode === 'detail'
      ? ['r 刷新 · s 停止(仅运行中) · Esc 返回', 'r 刷新 · s 停止 · Esc 返回', 's 停止 · Esc 返回', 'Esc 返回']
      : ['Enter 确认停止 · Esc 取消', 'Enter 确认 · Esc 取消', 'Esc 取消'];

  return candidates.find((hint) => displayWidth(hint) <= width) ?? candidates[candidates.length - 1];
}

/**
 * skills 面板：提示需说明当前字段，因为左右键语义随字段切换。
 *
 * 整屏页面把可用列数传进来，此时按宽度逐级收起说明与次要动作；inline 卡片不给宽度，
 * 仍得到完整提示（卡片自己按内宽裁剪），因此两处的可见输出都不会被对方约束。
 */
function skillsHint(surface: SkillsCommandSurface, width = Number.POSITIVE_INFINITY): string {
  const field = surface.activeField === 'model' ? '模型' : 'effort';
  const candidates = [
    `当前字段 ${field} · Tab 切换 · ←/→ 调整 (仅限slash调用) · Space 启停 · Enter 保存 · Esc 取消`,
    `当前字段 ${field} · Tab 切换 · ←/→ 调整 · Space 启停 · Enter 保存 · Esc 取消`,
    `Tab 切换 · ←/→ 调整 · Space 启停 · Enter 保存 · Esc 取消`,
    `Tab 切换 · Space 启停 · Enter 保存 · Esc 取消`,
    `Space 启停 · Enter 保存 · Esc 取消`,
    `Enter 保存 · Esc 取消`
  ];

  return candidates.find((hint) => displayWidth(hint) <= width) ?? 'Esc 取消';
}

/**
 * status 面板：Tab 切页；详情页与 fullscreen 概览页都可滚动。
 */
function promptsHint(surface: PromptsCommandSurface, width = Number.POSITIVE_INFINITY): string {
  if (surface.mode === 'list') {
    const candidates = ['↑/↓ 选择 · Enter 打开 · Esc 关闭', '↑/↓ 选择 · Enter 打开 · Esc', 'Enter 打开 · Esc'];
    return candidates.find((hint) => displayWidth(hint) <= width) ?? 'Esc';
  }

  if (surface.mode === 'deleteConfirm') {
    const candidates = ['↑/↓ 选择 · Enter 确认 · Esc 返回', '↑/↓ 选择 · Enter 确认 · Esc', 'Enter · Esc'];
    return candidates.find((hint) => displayWidth(hint) <= width) ?? 'Esc';
  }

  if (surface.draft?.editField) {
    const candidates = [
      ...(surface.draft.editField === 'body' ? [['Ctrl+J', '换行']] : []),
      ['Enter', '应用'],
      ['Esc', '取消编辑']
    ];
    const full = candidates.map(([name, label]) => `${name} ${label}`).join(' · ');
    const short = candidates.map(([name]) => name).join(' · ');
    return [full, short, 'Esc'].find((hint) => displayWidth(hint) <= width) ?? 'Esc';
  }

  const candidates = ['↑/↓ 选择 · Enter 编辑/激活 · Esc 返回', '↑/↓ 选择 · Enter 激活 · Esc', 'Enter · Esc'];
  return candidates.find((hint) => displayWidth(hint) <= width) ?? 'Esc';
}

/**
 * status 面板：Tab 切页；详情页与 fullscreen 概览页都可滚动。
 */
function statusHint(surface: StatusCommandSurface): string {
  return surface.page === 'overview'
    ? 'Tab / Shift+Tab 切页 · r 刷新 · Esc / Enter / q 关闭'
    : 'Tab / Shift+Tab 切页 · ↑/↓ 滚动 · r 刷新 · Esc / Enter / q 关闭';
}

/**
 * usage 面板的提示；pannable 由视口决定，是最宽行预算与显示文案的共同来源。
 */
export function usageHintFor(view: UsageCommandSurface['view'], pannable: boolean): string {
  if (view === 'dayModels') {
    return pannable
      ? '↑/↓ 滚动 · PgUp/PgDn 翻页 · Home/End 跳转 · Esc/Backspace 返回日期 · q 关闭'
      : 'Esc/Backspace 返回日期 · q 关闭';
  }

  return pannable
    ? '↑/↓ 选择 · PgUp/PgDn 翻页 · Home/End 跳转 · Enter 查看模型 · Esc/q 关闭'
    : '↑/↓ 选择 · Enter 查看模型 · Esc/q 关闭';
}
