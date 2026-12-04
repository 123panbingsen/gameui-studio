/**
 * 差分式撤销/重做 — 栈里存 JSON Patch 而非全量快照
 * 内存/耗时随「改动量」增长，与文档体积解耦；reset 后从当前状态起算。
 */
import type { Op } from './patch';
import { apply, diff, invert } from './patch';

interface Entry {
  /** state[i] → state[i+1] 的补丁 */
  ops: Op[];
  /** 该补丁作用前的文档引用（仅用于 canUndo 边界判断与调试） */
  label: string;
}

export class History<S extends object> {
  private entries: Entry[] = [];
  /** 当前状态在 entries 中的下标：state[i] 由 entries[0..i-1] 依次作用得到 */
  private index = 0;
  private current: S;

  constructor(
    initial: S,
    private readonly limit = 80,
  ) {
    this.current = initial;
  }

  get size(): number {
    return this.entries.length;
  }

  get canUndo(): boolean {
    return this.index > 0;
  }

  get canRedo(): boolean {
    return this.index < this.entries.length;
  }

  /** 当前状态（只读引用） */
  get state(): S {
    return this.current;
  }

  reset(state: S): void {
    this.entries = [];
    this.index = 0;
    this.current = state;
  }

  /** 记录一次变更；无实际差异时忽略 */
  push(next: S, label = ''): void {
    const ops = diff(this.current, next);
    if (ops.length === 0) {
      this.current = next;
      return;
    }
    this.entries = this.entries.slice(0, this.index);
    this.entries.push({ ops, label });
    if (this.entries.length > this.limit) this.entries.shift();
    this.index = this.entries.length;
    this.current = next;
  }

  undo(): S | null {
    if (!this.canUndo) return null;
    const entry = this.entries[this.index - 1];
    if (!entry) return null;
    this.current = apply(this.current, invert(entry.ops));
    this.index -= 1;
    return this.current;
  }

  redo(): S | null {
    if (!this.canRedo) return null;
    const entry = this.entries[this.index];
    if (!entry) return null;
    this.current = apply(this.current, entry.ops);
    this.index += 1;
    return this.current;
  }

  /** 补丁统计（调试/内存评估用） */
  stats(): { entries: number; ops: number; index: number } {
    return {
      entries: this.entries.length,
      ops: this.entries.reduce((n, e) => n + e.ops.length, 0),
      index: this.index,
    };
  }
}