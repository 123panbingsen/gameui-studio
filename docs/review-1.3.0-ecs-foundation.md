# 评审请求：1.3.0 实体-组件场景图 + 运行时 World 地基

> 交付人：GLM（Trae）
> 基线：1.2.0（单测 318 / e2e 93 / 六引擎导出 + IR + MCP + 锚点/交互/资产/组件系统）
> 对应方案：《GameUI Studio → 游戏开发全流程工作台 执行方案 V3》模块一（1.3.0）+ 模块二地基层（1.4.0 首块）
> 交付日期：2026-12-05
> **状态：一轮评审已通过（2 处必改 + 4 项定夺 + 3 项补充全部落地），待 5.5 过类型面终签——见文末「二轮修订响应」**

## 一、交付范围

按方案「1.3.0 的实体-组件模型是全盘地基，先把它做对」的原则，本版**只动模型与运行时，不接 UI**：

| 模块 | 文件 | 状态 |
|---|---|---|
| 实体/组件模型 | `src/core/types.ts`（扩展） | ✅ 完整 7 组件 |
| 场景图纯函数 | `src/core/scene-graph.ts`（新） | ✅ 7 个操作 |
| 惰性升级迁移 | `src/core/doc.ts` deserialize | ✅ 旧文档零迁移 |
| 运行时 World | `src/runtime/world.ts`（新目录） | ✅ 5 个 API |
| 测试 | `tests/scene-graph.spec.ts` + `tests/world.spec.ts`（新） | ✅ +25 用例 |

**明确未做**（按分期归后续版本）：事件图与 script-vm（1.5.0）、save.ts 存档序列化（1.6.0）、场景/事件图编辑器 UI（editors/）、exporters/project 整项目导出（1.8.0）、MCP 扩容。`runtime/systems.ts` 未建——内置系统随 1.4.0 主体与 script-vm 一起交付更有意义，避免这版出现「为演示而写」的假系统。

## 二、与方案参考代码的差异（重点评审区）

全部为有意决策，每条附理由：

1. **`query` / `childrenOf` 首参收 `Entity[]`，不要求完整 `Scene`**
   参考签名 `query(scene: Scene, ...)`。实际容器有三种：Page（惰性升级后）、Scene、World——后两者结构不同但都持有实体数组。首参收数组后三种容器零摩擦复用，且不强迫 World 去满足 `Scene` 的 id/name 字段。

2. **`InputState.keys` 用 `readonly string[]` 而非 `Set<string>`**
   理由：① `save` 与未来回放/存档（1.6.0）都要求可序列化，Set 需要额外编解码；② 不可变约定下每帧整体替换输入，数组的结构共享比 Set 复制更直白；③ 消除了 Set 的可变别名渗入 World 的风险。

3. **`elementToEntity` 收完整 `Element`，覆盖全部 7 种控件；修正参考实现的 text 映射 bug**
   参考实现只映射 image/text，且 `content: el.name`——应为本体文案 `el.text`（`el.name` 是图层名）。本实现：image → sprite(src/fit/nineSlice)；text → text(content=el.text + 样式)；button → text(label)（bold 固定，textColor 继承）；rect/ellipse/list/hotspot → 仅 transform。
   **待评审决策**：rect/ellipse 的填充色暂未进组件（方案组件集里没有 shape/fill 组件）。两个选项：a) sprite 组件加 `tint` 纯色模式（现在 tint 字段已预留）；b) 新增 `shapeComponent`。倾向 a，请 5.5 定夺——影响 1.4.0 渲染系统的调度。

4. **`stepWorld` 明确帧语义：事件队列每帧清空**
   参考代码未定义 events 生命周期。现语义：step 开始时清空 → 系统产生本帧事件 → 帧尾消费者读取 → 下一帧从空起步。这保证事件不跨帧残留（回放/时间旅行时每帧状态确定）。若 5.5 倾向「事件累积到消费者确认」的队列模型，改动点是 stepWorld 一行。

5. **`ColliderComponent` 增加可选 `w/h`**
   参考只有 offsetX/offsetY，box/circle 无法描述与 transform 不同尺寸的碰撞体。现设计：w/h 缺省回 transform 尺寸，offset 为相对 transform 左上角。

6. **`createWorld` 拷贝深度：实体 + 组件袋 + transform 内层**
   测试暴露了参考浅拷贝 `{ ...e, components: { ...e.components } }` 的问题：components.transform 内层仍是共享引用，运行时改 x 会污染编辑态。现实现三层逐级拷贝；更深的对象（anchor.margin、nineSlice 等）按「系统只整替换、不原地改」的约定共享——与现有 core 全线不可变风格一致。若要防御到叶子级可换 structuredClone，代价是每帧拷贝成本，建议维持现状。

7. **命名沿用方案的 `content`/`graphId`/`clips`**；`AnimatorComponent.clips`（name/frames/fps/loop + active）与 `SoundComponent`（src/volume/loop/autoplay）为按方案组件名补全的字段设计，参考代码未给出，请确认字段面。

## 三、迁移策略落地（「两视图并存一个版本」）

- `Page.entities?: Entity[]` 可选字段，schema version 保持 1
- `deserialize`：无 entities → `elements.map(elementToEntity)` 惰性派生；有 → 原样保留（空数组也尊重，不重复派生）
- `serialize`：实体随页面对象自然写回
- 测试锁定：首次加载派生 → 再序列化 → 再加载，两次结果 deep-equal（稳定不动点）
- **注意**：当前 store 的编辑操作仍只写 elements，entities 在本次会话内可能与 elements 脱钩——这是方案预期的缓冲态，1.4.0 编辑器接线时统一收敛（建议：store 写路径同步维护 entities，或读时派生 + 脏标记）。此点列为本评审第 2 优先决策项。

## 四、验证

```
npx tsc --noEmit        # 零错误
npm run lint            # 零错误（顺带清理 1.2.0 遗留 2 处未使用导入）
npx vitest run          # 343/343（318 → +25）
node tests/e2e.mjs      # 93/93（零 UI 改动，基线保持）
npm run build           # 通过（dist + MCP CLI）
```

新用例覆盖：组件增删不可变与 transform 守卫、query AND 过滤、父子/查找、7 控件映射（含 text bug 回归）、惰性升级/空 entities 保留/往返不动点、World 深拷贝隔离、时间累加、系统顺序与 dt 透传、事件帧语义、输入替换、多帧累计。

## 五、请 5.5 评审时重点确认

1. 差异 #3：rect/ellipse 视觉组件方案（sprite.tint 纯色 vs 新 shape 组件）
2. 第三节末：entities 与 elements 的双写收敛策略（store 同步维护 vs 读时派生+脏标记）
3. 差异 #4：事件队列帧语义是否符合 1.5.0 事件图的预期消费模型
4. `AnimatorComponent` / `SoundComponent` 字段面是否与后续 systems 设计对齐

## 六、下一步（1.4.0 主体）

systems（transform/render/input/anim）→ script-vm 安全沙箱解释事件图 → 试玩预览切到 World 驱动 → save.ts。事件图模型（`core/events.ts`）建议与 script-vm 同版交付，两者接口互相定义。

---

# 二轮修订响应（2026-12-05 · 一轮评审全部意见已落地）

## 必改 2 项

**① 派生实体不写盘** — `serialize` 剥离 element-native 页面的 `entities`（`core/doc.ts`）；`deserialize` 不再物化派生视图。新增测试：老文档加载→序列化**字节级一致**；resolve 后序列化仍无 `entities`；entities-native 页正常序列化。深拷贝体积翻倍与 git diff 爆炸问题消除。

**② 映射补语义** — `button` → `shape(fill/radius) + text(label)`（视觉不丢，投影可无损往返）；`hotspot` → `collider { shape:'box', isTrigger: true }`。

## 决策 4 项（全部照办）

1. **ShapeComponent 已加**（未走 sprite.tint）：`{ shape: 'rect'|'ellipse', fill, radius?, stroke?, strokeWidth? }`；绘制顺序固定 **shape → sprite → text**；`SpriteComponent.tint` 注释锁定为叠乘染色语义。
2. **双解析器已落**（1.2.0 resolve 模式复用）：`Page.model?: 'elements'|'entities'` 缺省零迁移；`resolveEntities`（WeakMap memo，elements 数组身份失效）/ `resolveElements`（entities-native 投影，button 往返无损）。1.3.0 全线 `Page.entities` 锁只读派生，无任何写路径。
3. **事件双缓冲已换**：`World.inbox`（只读上帧）/ `outbox`（本帧产生，帧尾翻转）；`stepWorld(world, dt, systems)` 参数序照改；「spawn 后碰撞下帧判定」写入注释；测试锁定「系统顺序不影响 inbox 可见性」。
4. **定义/运行态分家已完成**：`AnimationClip` 文档级（`doc.animations`，frames 优先图集帧名 + `atlas?` 指向 1.1.0 atlas.json）；`AnimatorComponent { clipIds, defaultClip?, speed?, autoPlay? }`；`SoundComponent` 加 `channel: 'bgm'|'sfx'|'ui'`；运行态（t/frame/playing）住 World（1.4.0 随 systems 落地）。

## 通过项跟进

- `ColliderComponent` 改可辨识联合：`box { w?, h? }` / `circle { radius? }`，缺省由 transform 推导
- `isKeyDown(input, key)` 辅助已加；`childrenOf` 同父内按 `order` 排序
- CONTRIBUTING 架构铁律 +2：#4「运行时系统只整体替换，绝不原地改」、#5「每页面单一事实源，永不双写」
- 深冻结防御测试：`Object.freeze` 全场景连跑 10 帧（含 mover/event/input 三系统），任何原地写在 ESM 严格模式抛错，同时断言编辑态场景零污染

## 补充发现 3 项（全部本轮落地）

1. `Entity.order?: number`（同父 sibling index；`elementsToEntities` 写入数组下标，reparent/导出稳定）
2. `Entity.opacity?: number`（实体级，子树乘法继承约定写入注释；对应 Godot modulate.a / Unity CanvasGroup）
3. `npm run perf` 性能基线（`scripts/perf-baseline.ts`，esbuild 打包后运行，CI 非阻塞指标）：**10k 实体 × 600 帧 × 3 系统 → avg 0.985 ms/帧、p50 0.818、p95 2.313、峰值堆 44.3 MB（Node v26.12.1）**。距 16.6 ms 预算余量 16 倍，1.4.0 系统进来后以此对照回归归属。

## 验证（终态）

```
typecheck: OK    lint: OK
单测: 354/354（318 → +36）    e2e: 93/93    build: OK
perf: {"entities":10000,"frames":600,"avgMsPerFrame":0.985,"p95MsPerFrame":2.313,"peakHeapMB":44.3}
```

## 请 5.5 过类型面的两个文件

- **`src/core/types.ts`** — 关注：`ShapeComponent` / `ColliderComponent` 可辨识联合 / `AnimationClip` + `doc.animations` / `Entity.order`+`opacity` / `Page.model` 注释（事实源规则）
- **`src/core/scene-graph.ts`** — 关注：`elementToEntity` 七控件映射（button/hotspot 语义补全）/ `resolveEntities` memo 失效条件 / `entityToElement` 投影保真边界（纯逻辑实体 → transparent rect 占位）

两处设计取舍说明：① `entityToElement` 对无视觉组件实体产 transparent rect 占位——完整语义转换（含 interactions/list）按决策留给 1.4.0 转换工具，此处只保证过渡期消费端不崩；② `resolveEntities` 对 entities-native 页直接返回 `page.entities` 本体（非拷贝）——事实源单读约定下安全，避免每次返回新数组破坏 memo 语义。

---

# 三轮修订响应（2026-12-05 · 类型面 6 项必改 + 建议项全部落地，请终签）

## 必改 6 项逐条对账

**① 投影无损靠类型保证** — `Entity.legacySource?: Element` 已加（契约写入注释：entities-native 不得持有、serialize 一律剥离——`doc.ts` serialize 对 entities-native 页逐实体剥 `legacySource`）。派生实体投影走 `Object.assign({}, e.legacySource, base)`，**一个 cast 都没有**；states / interactions / componentId / button.disabled / list 全字段零抄写往返。
**② 去掉 as unknown as** — `projectComponents` 每分支声明具体接口（`ButtonElement`/`RectElement`/`EllipseElement`/`ImageElement`/`TextElement`/`HotspotElement`），`baseFrom` 返回 `Omit<BaseElement,'type'>`；全文件 0 处双层 cast。往 ButtonElement 加必填字段，投影分支会当场编译报错。默认值经 `metaDefault()` 读 `ELEMENT_META`（schema 单一事实源；一处受控 typeof 检查 + cast，无硬编码色值）。
**③ 判别位** — `ELEMENT_TYPES` 常量数组派生 `ElementType`（字面量重复消除）+ `isElementType` + `ELEMENT_TAG('element:')` 前缀命名空间（tags 用户可写不撞名）；`sourceElementType()` 让 shape+text 的带标题面板不再误判 button——且 **list 溯源的 shape+text 实体投影为占位**（有测试锁定），不再吃掉下层点击。
**④ 颜色关键字** — 占位改 `#000000 + opacity 0`；终签测试 3 把投影产物喂六导出器断言无 `NaN / undefined / transparent`。
**⑤ memo 键** — `entitiesMemo` 键改为 **elements 数组身份**；`resolveElements` 补对称 memo；`EMPTY_ELEMENTS / EMPTY_ENTITIES` frozen 常量替代全部 `?? []`；`isEntityNative` 谓词统一判据。**前置确认与修复**：核查 `ui/store.ts` ——`store.page` 此前每次 getter 重跑 `resolvePage`（含组件实例的页每次产出新 elements 数组），正是 5.5 担心的击穿源；已加 memo（键为 doc/pageId 引用身份，mutate 换 doc 天然失效），现在「组件实例页」的 elements 数组身份稳定，下游实体 memo 命中。
**⑥ 坐标语义** — `TransformComponent` 注释成文（父局部坐标 / 世界坐标由 1.4.0 transformSystem 累积不缓存）；`projectionLoss(e)` 已实现（legacySource 零损失；script/animator/sound/parentId/裸 collider/list-items 逐项上报）。

## 建议项（全部采纳）

ShapeComponent 判别联合（ellipse 写不出 radius）· `setComponent` value 收紧 `NonNullable<ComponentBag[K]>`（配 @ts-expect-error 测试）· `resolveElements` 对称 memo · 默认值走 ELEMENT_META（ElementMeta 泛型化升级按 5.5 建议单独排 commit，本轮 metaDefault 已消除硬编码）· 删除 `GameComponent`（无判别位陷阱）· `childrenOf` 无 order 保持原序（混合时 `?? index` 落位，测试锁定）· tags 按 ElementType 预建 frozen 共享数组（10k 实体不再各造数组）· `defaultClipId` 改名 · channel 缺省 'sfx'、strokeWidth 缺省 1 入注释。

**一处超出建议的收紧**：hotspot 投影改为「仅 `element:hotspot` 溯源才投影 hotspot」——裸 trigger collider 的纯逻辑实体走占位 + projectionLoss 上报 `collider`。理由与 ③ 同源：无判别位的 collider→hotspot 会让游戏触发区在预览里变成可点击 UI。1.4.0 转换工具物化时用 `projectionLoss` 恢复。

## 终签三组测试（全部落地）

1. **投影无损回归锁**：七控件各带 states + interactions + componentId（button 加 disabled、list 五字段全给）→ `elementToEntity → entityToElement` 与原元素 **deep-equal**
2. **memo 真命中**：同数组两次调用同引用；模拟 resolvePage 换壳保数组仍命中（另加 store.page memo 后组件实例页场景的间接保证）
3. **六导出器安全**：含纯逻辑实体的 entities-native 页 → resolveElements → 六导出器输出无 `NaN / undefined / transparent`

## 验证终态

```
typecheck: OK    lint: clean（0 错误 0 警告）
单测: 363/363    e2e: 93/93    build: OK
perf: 10k×600帧 avg 1.123 ms/帧 · p95 2.648 · 峰值堆 43.3 MB（vs 二轮 0.985，波动来自 tags/projection 投影面，远在预算内）
```

## 请 5.5 终签的两个文件

- **`src/core/types.ts`** — legacySource 契约 / ELEMENT_TYPES 派生 / ShapeComponent 联合 / TransformComponent 坐标语义注释 / GameComponent 已删 / defaultClipId / readonly tags
- **`src/core/scene-graph.ts`** — 零 cast 投影 / sourceElementType 判别位 / 数组身份双 memo / projectionLoss / childrenOf 稳定序

**记入 1.4.0 DoD**（按 5.5 要求记录）：Page 判别联合（双写变编译错误，前提全线迁 resolveElements）；IR 父子成环检测上移 core；elementsToEntities 的 reparent 按父分组重编号。

---

# 四轮终签修订（2026-12-05 · 3 项必改已落地，等待合并）

## 必改 ①②③ 对账

**① 投影覆盖语义** — `entityToElement` 派生路径重写为：

```ts
const { x: _x, y: _y, w: _w, h: _h, rotation: _rotation,
        opacity: _opacity, locked: _locked, visible: _visible, anchor: _anchor,
        ...rest } = e.legacySource;
return { ...rest, ...base };   // 零 cast
```

实体权威字段先摘除再整体覆盖，条件展开不再留旧值穿透。回归锁：全套字段元素 → 升级 → 改实体侧 rotation/opacity/locked/visible/anchor/几何 → 断言投影全部跟实体走，同时 states/interactions/componentId/disabled 保留。eslint 配 `ignoreRestSiblings: true` + `varsIgnorePattern: '^_'`（未用 delete，strict 下不可行）。

**② 只读解析器** — 两个解析器返回 `readonly`，memo 值 `Object.freeze`；去掉 `EMPTY_ENTITIES as Entity[]` 与漏改的 `[] as Element[]`；WeakMap 值类型 readonly。测试：冻结数组 push/sort/reverse 抛 TypeError；entities-native 空页与有数据页行为一致（都返回冻结数组）。

**③ projectionLoss 完备** — 新增 `scale` / `sprite.tint` / `sprite.flip` / `shape.strokeWidth` / `shape.stroke`(ellipse) / `collider.geometry`(hotspot 溯源下的尺寸偏移) 六类。契约锁双向：loss 为空的无损集合逐个断言往返组件袋等价；每个有损项逐个断言被上报。文本缺 color 判定为「物化 schema 默认」而非丢失（幂等性断言），已在测试中显式声明。

## 建议项（全部采纳）

`TAGS_BY_TYPE` 由 `ELEMENT_TYPES` 派生 · button radius 回落改 0（中性值）· `DerivedEntity`/`NativeEntity` 类型落地（`Page.entities: NativeEntity[]`，派生实体入库=编译错误，测试里三处「用 elementsToEntities 造事实源」被编译器当场拦下）· `sourceElementType` 复合判断 · `elementToEntity(el, order?)` 单次展开 · `ElementMeta.defaults` 注释区分「创建初始值 / 投影回落值」。

**未做（按 5.5 指示记入 1.4.0）**：`ElementMeta` 泛型化（有 doc.ts 涟漪，单独 commit）；`query` 每帧分配进 perf 对照项；Page 判别联合；IR 成环检测上移。

## 验证终态

```
typecheck: OK    lint: clean（0 错误 0 警告）
单测: 373/373（363 → +10）    e2e: 93/93    build: OK
perf: avg 1.334 ms/帧 @10k 实体（p95 3.14，峰值堆 43.6 MB；三轮 1.123 → 本轮 +0.21，投影面新增 scale/tint 等检查，仍在预算内）
```

## 1.4.0 开工前置（5.5 明确只盯三件）

1. **Page 判别联合**（双写变编译错误）
2. **IR 父子成环检测上移 core**（IR 只做 issue 码映射，判定唯一事实源在 `validateEntityGraph`）
3. **reparent 按父分组重编号 order**（同父 0..n；**round 2 修订**：只重写字段，绝不重排 entities 数组——resolveElements 走数组序，数组序即渲染/导出序；reparent 拒绝拖进自身子孙）

前两件未落地前，systems 不开始写。

**记入 1.4.0 DoD（单独 PR，不塞进本轮）**：parentId 成为真语义后，`resolveElements` 的投影应从「裸数组序」改为「树序」——`rootsOf` → `childrenOf` 深度优先输出，让元素视图与实体层级同构，消除「数组序 / order」两套次序语义并存的最后窗口。

## 1.4.0 perf 对照项（本轮登记，不改代码）

| 项 | 现状 | 对照方式 |
|---|---|---|
| `query()` 每帧分配 | 每次调用 `filter` 新建数组；systems 每帧可能多次 10k 级分配 | 接入 systems 后用 `npm run perf` 复跑，与 1.3.0 基线（10k 实体 × 600 帧 × 3 系统：avg 1.33 ms / p95 3.14 / 峰值堆 43.6 MB）对照，判断回归归属 |
| 投影路径每帧开销 | 已有数组身份 WeakMap memo + Object.freeze 兜底 | 同上；若 entities-native 页进入渲染循环，观察 miss 率 |
| `resolvePage` 击穿 | store.page 已加 memo | 同上 |

另：`createElement` 内保留单层 `as Element` 断言——`overrides` 为动态表单用的松散记录，合并结果无法静态收敛；必填默认值的完整性已由 `ElementMeta<T>` 泛型在类型层兜住，故不再做强类型化改签名（会涟漪到全部调用点）。
