/**
 * JSON Patch 差分（RFC 6902 子集 + 逆操作支持）
 * 用途：撤销栈只存变更而非全量快照，内存与耗时随「改动量」增长，而非文档量。
 *
 * 设计约定：
 * - `remove` 携带被删节点的旧值（`value`），apply 时忽略，invert 时复用。
 * - `replace` 携带旧值（`old`），apply 时忽略，invert 时复用。
 * - 数组操作按逆序生成，使顺序应用时索引不失效。
 */

export type Op =
  | { op: 'add'; path: string; value: unknown }
  | { op: 'remove'; path: string; value: unknown }
  | { op: 'replace'; path: string; value: unknown; old: unknown };

export function escapeToken(s: string): string {
  return s.replace(/~/g, '~0').replace(/\//g, '~1');
}

export function unescapeToken(s: string): string {
  return s.replace(/~1/g, '/').replace(/~0/g, '~');
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    return a.every((v, i) => deepEqual(v, b[i]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    return ka.every((k) => k in b && deepEqual(a[k], b[k]));
  }
  return false;
}

/** 按 JSON Pointer 取子节点（只读；找不到返回 undefined） */
export function get(doc: unknown, path: string): unknown {
  if (path === '') return doc;
  let cur: unknown = doc;
  for (const raw of path.split('/').slice(1)) {
    const key = unescapeToken(raw);
    if (Array.isArray(cur)) {
      const idx = Number(key);
      if (!Number.isInteger(idx)) return undefined;
      cur = cur[idx];
    } else if (isPlainObject(cur)) {
      cur = cur[key];
    } else {
      return undefined;
    }
    if (cur === undefined) return undefined;
  }
  return cur;
}

/** 应用补丁：克隆后按序修改，返回新文档（原文档不变） */
export function apply<T>(doc: T, ops: readonly Op[]): T {
  const root = structuredClone(doc) as Record<string, unknown>;
  for (const o of ops) {
    const parts = o.path.split('/').slice(1).map(unescapeToken);
    const last = parts.pop();
    if (last === undefined) continue;

    let parent: unknown = root;
    for (const key of parts) {
      parent = Array.isArray(parent) ? parent[Number(key)] : (parent as Record<string, unknown>)[key];
      if (parent === undefined) break;
    }
    if (parent === undefined) continue;

    if (Array.isArray(parent)) {
      const idx = Number(last);
      if (o.op === 'add') parent.splice(idx, 0, o.value);
      else if (o.op === 'remove') parent.splice(idx, 1);
      else parent[idx] = o.value;
    } else if (isPlainObject(parent)) {
      if (o.op === 'remove') delete parent[last];
      else parent[last] = o.value;
    }
  }
  return root as T;
}

/** 计算 from → to 的最小补丁 */
export function diff(from: unknown, to: unknown, path = ''): Op[] {
  if (deepEqual(from, to)) return [];

  if (Array.isArray(from) && Array.isArray(to)) {
    const ops: Op[] = [];
    const common = Math.min(from.length, to.length);
    // 先追加新增（尾部追加，索引不受影响），再从后往前删除，保证索引不失效
    for (let i = common; i < to.length; i++) {
      ops.push({ op: 'add', path: `${path}/${i}`, value: to[i] });
    }
    for (let i = from.length - 1; i >= common; i--) {
      ops.push({ op: 'remove', path: `${path}/${i}`, value: from[i] });
    }
    for (let i = common - 1; i >= 0; i--) {
      ops.push(...diff(from[i], to[i], `${path}/${i}`));
    }
    return ops;
  }

  if (isPlainObject(from) && isPlainObject(to)) {
    const ops: Op[] = [];
    for (const key of Object.keys(to)) {
      if (!(key in from)) ops.push({ op: 'add', path: `${path}/${escapeToken(key)}`, value: to[key] });
      else ops.push(...diff(from[key], to[key], `${path}/${escapeToken(key)}`));
    }
    for (const key of Object.keys(from)) {
      if (!(key in to)) ops.push({ op: 'remove', path: `${path}/${escapeToken(key)}`, value: from[key] });
    }
    return ops;
  }

  return [{ op: 'replace', path: path || '', value: to, old: from }];
}

/** 逆补丁：逆序 + 取反（add↔remove，replace 用旧值 old） */
export function invert(ops: readonly Op[]): Op[] {
  const out: Op[] = [];
  for (let i = ops.length - 1; i >= 0; i--) {
    const o = ops[i];
    if (!o) continue;
    if (o.op === 'add') out.push({ op: 'remove', path: o.path, value: o.value });
    else if (o.op === 'remove') out.push({ op: 'add', path: o.path, value: o.value });
    else out.push({ op: 'replace', path: o.path, value: o.old, old: o.value });
  }
  return out;
}

/** 可逆性自检（测试用）：apply(apply(x, ops), invert(ops)) === x */
export function isReversible(x: unknown, ops: readonly Op[]): boolean {
  const y = apply(x, ops);
  const z = apply(y, invert(ops));
  return deepEqual(x, z);
}