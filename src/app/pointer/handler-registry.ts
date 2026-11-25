import type {PointerHandler} from '../../types/pointer';

/**
 * 指针处理器注册表：精确 id 优先，其次按注册顺序尝试 `matches`。
 *
 * 精确匹配覆盖固定 owner（如 `viewport`）；`matches` 覆盖无法枚举的稳定身份
 * （如当前 command session），并让"该 owner 是否仍可执行"这件事只有一处判断。
 */
class PointerHandlerRegistry {
  private readonly handlers: PointerHandler[] = [];

  /** 注册处理器并返回注销函数；重复 id 覆盖前一个，避免测试或热重载残留。 */
  register(handler: PointerHandler): () => void {
    const existing = this.handlers.findIndex((candidate) => candidate.id === handler.id);
    if (existing >= 0) {
      this.handlers[existing] = handler;
    } else {
      this.handlers.push(handler);
    }

    return () => {
      const index = this.handlers.indexOf(handler);
      if (index >= 0) this.handlers.splice(index, 1);
    };
  }

  /** 解析 owner 对应的处理器；未注册或匹配规则不认同时返回 null。 */
  resolve(owner: string): PointerHandler | null {
    const exact = this.handlers.find((handler) => handler.id === owner);
    if (exact) return exact;

    return this.handlers.find((handler) => handler.matches?.(owner)) || null;
  }
}

function createPointerHandlerRegistry(): PointerHandlerRegistry {
  return new PointerHandlerRegistry();
}

export {
  PointerHandlerRegistry,
  createPointerHandlerRegistry
};
