# 贡献指南

感谢你考虑贡献 GameUI Studio！

## 开发环境

```bash
npm install
npm run dev        # 启动开发服务器
npm test           # 跑测试（提交前必须全绿）
npm run typecheck  # strict 模式类型检查（提交前必须零错误）
npm run lint       # ESLint
```

## 架构铁律

1. **`core/` 零 DOM 依赖** — 不得 import `render/`、`ui/`、任何 `window`/`document` 类型。这是它能在 Node/CI 里跑单测的前提。
2. **`exporters/` 纯函数** — 每个导出器签名固定为 `(page: Page) => ExportResult`，不碰 DOM、不弹窗、不下载。UI 行为在 `ui/dialogs.ts`。
3. **所有文档变更走 `ui/store.ts` 的方法** — 保证历史（undo/redo）与通知的一致性。直接改 `store.doc.pages[i].elements[j].x` 会绕过 history。
4. **运行时系统只整体替换，绝不原地改** — `runtime/` 的 System 是 `World → World` 纯函数：改实体/组件一律展开新建（`{ ...e, components: { ...e.components, ... } }`），禁止 `entity.components.transform.x = 1` 这类原地写。这是回放/时间旅行与深冻结防御测试（`tests/world.spec.ts`）的前提。
5. **每页面单一事实源，永不双写** — 页面数据由 `Page.model` 标记（缺省 `'elements'`）：消费端一律走 `resolveEntities` / `resolveElements`（`core/scene-graph.ts`），element-native 页面的派生实体只在内存（WeakMap memo），永不写盘；不直接读裸字段。
6. **新控件类型**：在 `core/types.ts` 加 Element 接口 + `ELEMENT_META` 默认值 → 在 6 个导出器各加一个 case → 在 `render/renderer.ts` 加绘制分支 → 在 `ui/panels.ts` 加属性表单 → 测试覆盖（`tests/doc.spec.ts` + `tests/exporters.spec.ts`）。
7. **新导出目标**：实现 `Exporter` 接口（`src/exporters/base.ts`）→ 在 `index.ts` 注册 → 加快照测试。

## 提交规范

Conventional Commits：`feat:` / `fix:` / `docs:` / `refactor:` / `test:` / `chore:`

## PR 检查清单

- [ ] `npm test` 全绿（新功能必须带测试）
- [ ] `npm run typecheck` 零错误
- [ ] `npm run lint` 零警告
- [ ] 新增 UI 字符串不硬编码在多个地方
- [ ] 文档同步更新（README 表格 / CHANGELOG）

## 路线图（欢迎认领）

- [ ] PSD 导入（ag-psd）
- [ ] 组件/母版系统（实例 + override）
- [x] 多选 / 吸附 / 排列 / 剪贴板 / 自动保存（0.2.0）
- [ ] yjs CRDT 多人协作
- [ ] 真实 MCP WebSocket server（@modelcontextprotocol/sdk）
- [ ] 导出器：Godot .tscn 带 Theme 资源、Unity .prefab 二进制
- [ ] Canvas 虚拟化（万级元素）
- [ ] 撤销栈压缩（结构共享替代全量 JSON 快照）
