/** 瞬时通知的语义等级：决定卡片强调色、图标与驻留时长，不是错误分类。 */
export type NoticeLevel = 'success' | 'info' | 'warning' | 'error';

/**
 * 瞬时通知：只对刚刚发生的一次动作有意义的本地反馈，例如复制结果或 provider 重试。
 *
 * 它不进入 transcript、会话 journal 与 provider 请求，因此没有恢复价值；
 * 需要被后续查阅的事实必须走可追溯记录通道。
 */
export type TransientNotice = {
  level: NoticeLevel; // 语义等级，决定视觉与驻留时长。
  text: string; // 主行文本；超宽按卡片宽度折行并有界截断。
  detail?: string; // 可选补充说明，只在卡片还有行数时绘制。
};
