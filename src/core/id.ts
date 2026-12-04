/**
 * 单调递增 ID 生成器（可注入种子 → 测试可复现）
 * 格式：{prefix}_{counter}_{rand4}
 */
export class IdGen {
  private counter = 0;
  constructor(private readonly rand: () => number = Math.random) {}

  next(prefix: string): string {
    this.counter += 1;
    const rand = Math.floor(this.rand() * 0xffff)
      .toString(36)
      .slice(0, 4)
      .padStart(4, '0');
    return `${prefix}_${this.counter}_${rand}`;
  }

  get count(): number {
    return this.counter;
  }
}

/** 全局默认实例 */
export const idGen = new IdGen();
