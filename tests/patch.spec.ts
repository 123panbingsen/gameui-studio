import { describe, it, expect } from 'vitest';
import { apply, diff, escapeToken, get, invert, isReversible, unescapeToken } from '../src/core/patch';
import type { Op } from '../src/core/patch';

describe('patch', () => {
  it('escape/unescape 互逆', () => {
    expect(escapeToken('a/b~c')).toBe('a~1b~0c');
    expect(unescapeToken('a~1b~0c')).toBe('a/b~c');
  });

  it('get 按 JSON Pointer 取值', () => {
    const doc = { a: { b: [1, { c: 2 }] } };
    expect(get(doc, '')).toBe(doc);
    expect(get(doc, '/a/b/1/c')).toBe(2);
    expect(get(doc, '/a/b/5')).toBeUndefined();
    expect(get(doc, '/missing')).toBeUndefined();
  });

  it('apply 克隆后修改，原文档不变', () => {
    const doc = { a: 1, b: { c: 2 } };
    const next = apply(doc, [{ op: 'replace', path: '/a', value: 9, old: 1 }]) as typeof doc;
    expect(next).toEqual({ a: 9, b: { c: 2 } });
    expect(doc.a).toBe(1); // 原文档未变
    expect(next.b).not.toBe(doc.b); // 未碰的分支也克隆了
  });

  it('apply 数组 add/remove/replace', () => {
    type Doc = { items: string[] };
    const doc: Doc = { items: ['a', 'b', 'c'] };
    const n1 = apply(doc, [{ op: 'add', path: '/items/1', value: 'x' }]);
    expect(n1.items).toEqual(['a', 'x', 'b', 'c']);
    const n2 = apply(n1, [{ op: 'remove', path: '/items/2', value: 'b' }]);
    expect(n2.items).toEqual(['a', 'x', 'c']);
    const n3 = apply(n2, [{ op: 'replace', path: '/items/0', value: 'z', old: 'a' }]);
    expect(n3.items).toEqual(['z', 'x', 'c']);
  });

  it('diff 只输出变更', () => {
    const from = { a: 1, b: 2, c: [1, 2] };
    const to = { a: 9, d: 3, c: [1, 3] };
    const ops = diff(from, to);
    const opsByPath = new Map(ops.map((o) => [o.path, o]));
    expect(opsByPath.get('/a')).toEqual({ op: 'replace', path: '/a', value: 9, old: 1 });
    expect(opsByPath.get('/d')).toEqual({ op: 'add', path: '/d', value: 3 });
    expect(opsByPath.get('/c/1')).toEqual({ op: 'replace', path: '/c/1', value: 3, old: 2 });
    expect(opsByPath.get('/b')).toEqual({ op: 'remove', path: '/b', value: 2 });
  });

  it('diff 相同内容返回空', () => {
    const doc = { a: 1, b: [1, 2] };
    expect(diff(doc, doc)).toEqual([]);
  });

  it('invert 逆序取反', () => {
    const ops: Op[] = [
      { op: 'add', path: '/x', value: 1 },
      { op: 'replace', path: '/y', value: 2, old: 0 },
      { op: 'remove', path: '/z', value: 3 },
    ];
    const inv = invert(ops);
    expect(inv[0]).toEqual({ op: 'add', path: '/z', value: 3 });
    expect(inv[1]).toEqual({ op: 'replace', path: '/y', value: 0, old: 2 });
    expect(inv[2]).toEqual({ op: 'remove', path: '/x', value: 1 });
  });

  it('isReversible 往返相等', () => {
    const doc = { a: { b: [1, 2, 3] }, c: 'x' };
    const ops = diff(doc, { a: { b: [1, 9, 3] }, c: 'y', d: true });
    expect(isReversible(doc, ops)).toBe(true);
  });
});
