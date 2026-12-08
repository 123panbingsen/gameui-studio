# Changelog

本项目遵循 [Semantic Versioning](https://semver.org/)。

## [Unreleased] — 1.4.0 systems（开发中）

### Added
- 系统流水线固定顺序 **input → script（1.5.0 留空）→ animator → transform → collision**；本版 `defaultSystems()` 返回四个，script 位置只有注释不建空壳
- `World.transforms` 每帧派生（不序列化）：`w/h` 恒正且已含累积 scale，`sx/sy`（1|-1）只表达镜像；anchor 在父局部空间解析（margin 随父链 scale 放大）
- `advanceFixedStep`：帧循环入口 dt 钳制 0.1s（丢弃不补帧）+ 1/60 固定步累加，返回 `steps`（回放只重放整数步）
- `inputSystem` / `animatorSystem`（运行态住 World，定义只读）/ `collisionSystem`（数组序配对、对称双向事件、只写 outbox）
- 渲染器实体路径（shape → sprite → text 直读 transforms，scale/tint/flip 不再被投影丢弃）；实体页预览切 World 驱动
- 树序投影：`resolveElements` 对实体页按 rootsOf → childrenOf DFS 输出

### 性能基线（Node v26.12.1，10k 实体，安静机器）
- `transformSystem` 3.6–3.8 ms/帧（修复树序遍历 O(n²) 前为 405 ms/帧）
- `collisionSystem` O(n²)：N=100/500/1000/2000 → 0.2–0.4 / 0.8–1.4 / 2.7–2.9 / 10.4–11.3 ms；**16ms 预算对应 N≈2500–3000**
- 1.5.0 空间索引 TODO：均匀网格分桶后必须按实体数组下标排序再配对，否则桶序依赖坐标、逐帧确定性丢失

## [1.3.0] — 2026-12-05 · 实体-组件场景图 + 运行时 World 地基（全流程工作台 1/8）

按《GameUI Studio → 游戏开发全流程工作台执行方案》落地模块一（1.3.0 场景图）与模块二的地基层（1.4.0 World）。本版只动模型与运行时，不接 UI——先把地基做对：旧 Element 视图原样保留，实体视图并存一个版本，事件图/数据表/导出全部后续建在它上面。

### Added

**实体-组件场景图（ECS-lite，`src/core/scene-graph.ts`）**
- **模型（`src/core/types.ts`）**：`Entity`（id + name + parentId 扁平引用 + components 组件袋 + tags/locked/visible）与 7 种组件——`transform`（必有，锚点复用现有 `AnchorConstraint`）、`sprite`（src/fit/tint/nineSlice 复用 1.1.0 九宫格）、`text`、`collider`（box/circle，w/h 缺省回 transform 尺寸）、`script`（指向 1.5.0 事件图）、`animator`（帧动画剪辑）、`sound`；组件用可辨识键的组合而非继承，零 any
- **纯函数操作**：`setComponent` / `removeComponent`（transform 不可移除）/ `query`（按组件键 AND 过滤，系统调度入口）/ `childrenOf` / `findEntity` / `elementToEntity` / `elementsToEntities`，全部不可变
- **旧文档零迁移**：`Page.entities` 可选字段；`deserialize` 时无 entities 则按 `elementToEntity` 惰性派生（tags 记录原 ElementType 溯源），有则原样保留；再序列化后两视图稳定并存

**运行时 World（`src/runtime/world.ts`，新目录）**
- `World`（entities + time + input + events + save）/ `InputState` / `GameEvent` / `System`（World→World 纯函数）
- `createWorld(scene)`：实体与组件袋逐层拷贝（transform 内层独立），编辑区修改不渗入运行时
- `stepWorld(world, systems, dt)`：时间累加 → 事件队列帧首清空 → 系统按注册顺序折叠；`withInput` / `pushEvent` 不可变辅助

### Changed
- `deserialize` 派生实体视图；往返稳定性测试更新为「首次派生、再次往返不变」
- 清理 1.2.0 遗留的两处未使用导入（store.ts / components.spec.ts）

### 评审修订（2026-12-05，5.5 评审四项定夺 + 两处必改 + 三项补充，全部落地）

**决策 1 · ShapeComponent**：新增 `shape` 组件（`shape: 'rect' | 'ellipse'` + fill/radius/stroke/strokeWidth），不走 sprite.tint（tint 保持叠乘染色语义）；绘制顺序固定 **shape → sprite → text**，三者可共存。button = shape(fill/radius) + text(label) 语义完整，椭圆在 uGUI/Godot 无原生节点，导出端产 TODO。
**决策 2 · 单一事实源（最高优先）**：`Page.model?: 'elements' | 'entities'`（缺省 elements，零迁移）；`resolveEntities` / `resolveElements` 双解析器（`core/scene-graph.ts`）——element-native 页面的实体只在内存（WeakMap memo，按 elements 数组身份失效），**永不写盘**；消费端不读裸字段。
**决策 3 · 事件双缓冲**：`World.inbox`（上帧事件，只读）/ `outbox`（本帧产生，帧尾翻转）；触发器语义与系统顺序解耦，统一 1 帧延迟（spawn 后碰撞下帧判定，标准做法）；`stepWorld` 参数序 `(world, dt, systems)`。
**决策 4 · 定义与运行时状态分家**：`AnimationClip` 提升为文档级（`doc.animations`，帧名优先消费 1.1.0 图集）；`AnimatorComponent` 只留 clipIds/defaultClip/speed/autoPlay；`SoundComponent` 增 `channel: 'bgm'|'sfx'|'ui'`（导出映射 Unity AudioMixerGroup / Godot audio bus）；t/frame/playing 等运行态住 World。
**必改①**：serialize 剥离 element-native 页的派生 entities——存量文档保存后字节不变（git diff 不爆炸）；新增字节级一致测试。
**必改②**：button 投影补 shape(fill/radius)；hotspot → `collider { isTrigger: true }`（可被 1.4.0 点击检测直接消费）。
**通过项跟进**：`ColliderComponent` 改可辨识联合（box.w/h、circle.radius）；`isKeyDown` 辅助；CONTRIBUTING 铁律 +4/+5（系统只整体替换 / 单一事实源）；深冻结防御测试（freeze 场景连跑 10 帧，原地写即抛错）。
**补充发现**：`Entity.order`（同父 sibling index，reparent 稳定）与 `Entity.opacity`（实体级，子树乘法继承，对应 Godot modulate.a / Unity CanvasGroup）；`npm run perf` 性能基线（10k 实体 × 600 帧 × 3 系统：avg 0.985 ms/帧、p95 2.31 ms、峰值堆 44.3 MB，Node v26.12.1）。

### Tests
- 单测 318 → **354**（+36：组件映射含 shape/collider 联合/button 语义完整/hotspot 触发器 12、双解析器与不写盘铁律 8、实体投影往返 4、双缓冲帧语义与深冻结防御 9、序列化字节稳定 3）
- e2e 93/93 保持（零 UI 改动）；typecheck / lint 零错误；`npm run perf` 基线入库

### 类型面修订（2026-12-05 三轮，5.5 六项必改 + 建议项全部落地，待终签）

**必改①② · 投影无损靠类型保证**：`Entity.legacySource?: Element`（派生视图零拷贝携带原始元素，契约：entities-native 页不得持有、serialize 一律剥离）；`entityToElement` 对派生实体以原始元素作底 `Object.assign({}, legacySource, base)`——states / interactions / componentId / button.disabled / list 全字段零抄写往返；纯组件实体投影改为**逐分支声明具体接口**（ButtonElement/RectElement/…），全文件零 `as unknown as`。
**必改③ · 溯源判别位**：`ELEMENT_TYPES` 常量数组派生 `ElementType` + `isElementType` 守卫 + `ELEMENT_TAG('element:')` 命名空间前缀；`sourceElementType` 消除 shape+text 的「带标题面板误判为按钮」。
**必改④ · 占位不走颜色关键字**：纯逻辑实体投影为 `#000000 + opacity 0`（六导出器颜色换算只认 hex）；新增「投影产物喂六导出器断言无 NaN/undefined/transparent」测试。
**必改⑤ · memo 键修正**：`entitiesMemo` 改为 **elements 数组身份**（WeakMap<readonly Element[], Entity[]>），resolvePage 换壳不击穿；`resolveElements` 补对称 memo；`EMPTY_ELEMENTS/EMPTY_ENTITIES` 模块级常量替代散落的 `?? []`；`isEntityNative` 统一判据。**前置修复**：`store.page` getter 加 memo（此前每次访问重跑 resolvePage，含组件实例的页每次产出新数组，会击穿下游一切身份缓存）。
**必改⑥ · 坐标语义成文**：`TransformComponent` 注释锁定 x/y 为父实体局部坐标、世界坐标由 1.4.0 transformSystem 累积不缓存；新增 `projectionLoss(e)` 投影保真度清单（供转换工具/MCP/导出产 TODO）。

**建议项**：`ShapeComponent` 改可辨识联合（ellipse 无 radius）；`setComponent` value 收紧 `NonNullable<ComponentBag[K]>`（清组件只许 removeComponent）；`childrenOf` 无 order 保持原序不被重排；tags 按 ElementType 预建 frozen 共享数组；`defaultClip` → `defaultClipId`；channel 缺省 'sfx'、strokeWidth 缺省 1 写入注释；删除无判别位的 `GameComponent` 联合；hotspot 投影收紧为「仅带 element:hotspot 溯源」（裸 collider 纯逻辑实体走占位，语义进 projectionLoss）。

**终签三组测试**：投影无损（七控件 × states/interactions/componentId deep-equal 回归锁）、memo 真命中（同数组两次调用 + 换壳保数组）、六导出器输出无 NaN/undefined/transparent。

**记入 1.4.0 DoD**：Page 改判别联合（双写变编译错误，前提是全线迁到 resolveElements）；IR 校验器父子成环检测上移 core 共享。

### 终签修订（四轮，2026-12-05 · 3 项必改 + 建议项，已合并 1.3.0）

**必改① · 投影覆盖语义**：`entityToElement` 派生路径改为「rest 解构摘掉实体权威字段（x/y/w/h/rotation/opacity/locked/visible/anchor）→ 整体展开覆盖」。此前 `Object.assign` 对条件展开缺失的键不覆盖，导致 visible 改 true 后仍投影 false、解锁仍 locked、rotation 转回 0 仍旋转、anchor 清掉后复活——1.4.0 编辑器接线首日即会静默炸。全路径仍零 cast（联合上展开自动分发）。配套 eslint `ignoreRestSiblings` + `varsIgnorePattern`。
**必改② · 解析器只读化**：`resolveEntities` / `resolveElements` 返回 `readonly`，memo 值 `Object.freeze`（「只读派生」从注释变运行时事实）；去掉 `EMPTY_ENTITIES as Entity[]` 伪装与漏改的 `[] as Element[]`，统一走 frozen 常量；WeakMap 值类型同步 readonly。消费端误做 `.sort()/.reverse()/.push()` 当场 TypeError 而非污染缓存。
**必改③ · projectionLoss 完备**：补 6 类「元素模型无对应字段」的丢失项——`scale`（transformSystem 一写就会被投影静默吃掉）、`sprite.tint`、`sprite.flip`、`shape.strokeWidth`、`shape.stroke`（ellipse）、`collider.geometry`（hotspot 溯源下的尺寸/偏移）。并确立契约：**loss 为空 ⟺ 投影可无损表达**（双向测试锁定）。

**建议项**：`TAGS_BY_TYPE` 改由 `ELEMENT_TYPES` 派生（新增控件不会静默漏标签）；button 投影 `radius` 回落改中性值 **0**（原 meta 默认 10 会凭空造圆角），`ElementMeta.defaults` 注释明确「创建初始值 ≠ 投影回落值」；新增 `DerivedEntity` / `NativeEntity` 类型，`Page.entities` 收紧为 `NativeEntity[]`——派生实体冒充事实源、半迁移带 legacySource 入库全部变**编译错误**；`sourceElementType` 改「前缀 + 类型合法」复合判断（用户写 `element:boss` 不再让溯源失效）；`elementToEntity` 增加 order 参数，`elementsToEntities` 省掉一次整对象展开。

**终签新增测试**（+10）：实体权威性锁（rotation/opacity/locked/visible/anchor/几何逐项跟实体走、非权威字段保留）、projectionLoss 完备性契约（无损集合正向等价 + 有损项逐条命中 + 文本缺色属「物化」非「丢失」）、只读解析器（冻结后 push/sort/reverse 抛 TypeError，含空页面共享数组行为一致）。

### 紧随修订（五轮，2026-12-05 · ElementMeta 泛型化 + 1.4.0 perf 对照登记）

- **`ElementMeta<T>` 泛型化**：`defaults` 从 `Record<string, unknown>` 升为 `Omit<Extract<Element, { type: T }>, keyof BaseElement>`，`ELEMENT_META` 用映射类型 `{ [T in ElementType]: ElementMeta<T> }`。控件新增必填字段而漏配默认值 → **编译错误**（配 `@ts-expect-error` 反向闸门测试）。`scene-graph` 删除 `metaDefault` 的 typeof 技巧，改为直接读取两个具名颜色常量（schema 单一事实源，零 cast）；button 投影 `radius` 回落正式改为中性值 **0**。
- **1.4.0 perf 对照项登记**（本轮不改代码，按评审意见记入下一版对照）：`query()` 每次调用新建数组——systems 每帧按组件查询会产生多次 10k 级分配，接入 1.4.0 时与 `npm run perf` 基线（10k 实体 avg 1.33 ms/帧 / p95 3.14 / 峰值堆 43.6 MB）对照归属；同期评估 `resolvePage` 与投影路径的每帧开销（当前已有数组身份 memo 兜底）。

## [1.2.0] — 2026-12-04 · 组件复用（符号系统）

针对 [docs/module-gaps.md](docs/module-gaps.md) 第一梯队 #4 的落地：一个按钮样式改一处、全站实例即时生效——「符号 + 实例覆盖」的 Figma 式复用落到本项目的扁平文档模型。

### Added

**数据模型与解析**
- **`src/core/types.ts`**：`GameUIDoc.components`（`ComponentDef { id, name, template }`，旧文档缺省为空、零迁移）+ `BaseElement.componentId` 实例标记
- **`src/core/resolve.ts`（新）**：合并语义与放置/身份/行为字段边界（id/name/几何/anchor/interactions/locked/visible 恒为实例本地）：
  - `resolveElement` / `resolvePage`：实例物化为完整元素，渲染/导出/预览零改动消费；无组件页返回原引用零开销
  - `instancesOfComponent`（跨页实例清单）、`instanceOverrides`（相对模板的覆盖差异）
- **`src/core/doc.ts` 组件操作全家桶**：`createComponentFrom`（首个实例同步剥离样式，模板从第一天即传播）、`updateComponent`、`syncInstanceToComponent`（覆盖沉回基线）、`detachInstance`（物化脱离保留快照）、`resetInstanceOverrides`（整体替换而非浅合并，正确清除旧覆盖）、`deleteComponent`（先物化全部实例再删定义）、`createComponentInstance`（几何缺省取模板尺寸）
- 序列化携带 `components` 往返；旧文档（无字段）反序列化兼容

**编辑器接线**
- `store.page` 返回解析页（面板/导出/IR 自动生效），`store.rawPage` 供落盘与序列化；复制/删除走 raw 防样式物化入档
- 组件动作 API：`createComponentFromSelection` / `syncSelectedToComponent` / `detachSelectedFromComponent` / `resetSelectedOverrides` / `renameComponent` / `removeComponent` / `placeComponent` / `instanceCount`
- 属性面板「组件」区：实例显示所属组件 + 实例数 + 同步/复位/脱离；普通元素显示「创建组件」
- 右侧栏新增「组件库」面板：列表（名称 + 实例数）、双击落画布、单击选中首个实例、✕ 删除（实例物化保留）
- i18n 中英全量词条（`props.comp.*` / `comp.*` / `panel.components`）

**消费端物化**
- MCP：`get_page` / `export_page` / `get_ir` / `apply_ir`（from-canvas 路径）统一走解析页，外部 AI 看到的是物化后的完整元素
- 试玩预览 `currentElements` 物化，实例在预览中呈现模板样式

### Fixed
- `resolveElement` 丢失实例 `componentId` 回填（属性面板无法识别实例的根因）

### Tests
- 单测 307 → **318**（+11：创建/解析/实例化/同步/复位/脱离/删除/序列化往返/旧文档兼容/覆盖差异）
- e2e 86 → **93**（+7：创建入口、实例操作区、组件库列表、样式剥离验证、脱离物化、双击放置、解析样式来源）


## [1.1.0] — 2026-12-04 · 资产闭环（切图 / 图集 / 九宫格）

针对 [docs/module-gaps.md](docs/module-gaps.md) 第一梯队 #3 的落地：导出的代码与美术资产不再两张皮——zip 里带真实图片文件，代码引用与之对应，画布端九宫格所见即所得。

### Added

**资产模型与收集**
- **`src/core/assets.ts`**：`collectImageAssets(doc)` 把资源库 + 各页 `image.src` 按内容去重（首个出现命名，`usedBy` 累计，九宫格取首个使用元素）；纯手写 base64 解码器（浏览器 / Node / jsdom 行为一致）；data URL 解析出原始字节，外部 URL 只进清单（`external` 标记）
- **`ImageElement.nineSlice`**：四边切边可选字段（`left/top/right/bottom` px），旧文档零迁移
- **`assets-manifest.json`**：每个资产的倍率文件、九宫格切边、使用元素、图集引用——导出代码与包内资产的契约文档

**ZIP 二进制支持**
- `src/core/zip.ts` 条目支持 `text` / `data` 二选一：PNG 字节入包、CRC/尺寸记录正确、与文本条目混排（单文件下载仍为纯文本）

**切图与图集（`src/exporters/assets.ts`）**
- **切图**：@1x 恒为原始字节直通（零解码）；@2x / @3x 走注入式 IO（浏览器实现 canvas 高质量重采样，失败档位静默跳过）
- **图集**：skyline 装箱（不变量保证零重叠、POT 尺寸、帧序按 slug 排序确定可快照）；`atlas.json` 为 TexturePacker JSON Hash 兼容子集，帧内携带九宫格切边
- 缩放 / 合成均为注入式 IO，纯函数部分（装箱 / 命名 / 清单）全量单测

**六导出器资产引用 + 九宫格导出（ctx 注入，向后兼容）**
- 导出器新增可选 `ExportContext`：zip 流程构造 src → 包内路径映射；无 ctx 时保持旧输出（Web 单文件继续内联 data URL）
- **Web**：`src="assets/foo.png"` + `srcset` 多倍率；九宫格走 CSS `border-image`（slice 与 width 均为上右下左序）
- **uGUI**：`Image.Type.Sliced` + borders 注释与 sprite 装载 TODO；**Cocos**：`Sprite.Type.SLICED` + spriteFrame 装载提示
- **Godot**：`[ext_resource Texture2D]` 按路径去重 + `texture = ExtResource(...)`；九宫格元素产出 `NinePatchRect` + `patch_margin_*`
- **Flutter**：`Image.asset` + `fit` 映射 + `centerSlice`；**SwiftUI**：`Image(slug).resizable()` + `capInsets`

**画布端（WYSIWYG）**
- **渲染器修复 `fit`**：此前 `cover / contain` 被当作 `fill` 拉伸；现在按源/目标矩形正确裁切与留白居中
- **九宫格渲染**：3×3 分区绘制（四角原样、四边单向拉伸、中心双向拉伸），目标切边夹取半宽防中心负值，与引擎 sliced sprite 行为一致
- **属性面板**：图片元素新增「九宫格」编辑区（四边切边输入，全零即关闭）

**IR 管线同步**
- `from-canvas`：图片元素 `asset.nineSlice` 归一化（bbox 比例、4 位小数，超框留 null）+ `exportFormat: PNG` / `scales: [1]`
- `to-canvas`：`nineSlice` 归一化乘回像素并圆整，画布 ⇄ IR 往返误差 ≤1px

**导出弹窗**
- 新增资产选项行：包含图片资产（默认开）/ @2x @3x 倍率 / 打包图集；zip 产出 `assets/` + 可选 `atlas/` + `assets-manifest.json`，README 说明资产布局

### Tests
- 单测 274 → **307**（+33：资产收集/清单 12、zip 二进制 2、切图档位 3、图集装箱 4、六导出器资产引用与九宫格 9、IR 双向映射 5…）
- e2e 79 → **86**（+7：资产双击落画布、九宫格面板编辑写模、导出弹窗资产选项、zip 资产计数 toast）

## [1.0.0] — 2026-12-03 · 锚点/约束 + AI 生成素材 + 试玩预览 + 交互系统

针对 [docs/module-gaps.md](docs/module-gaps.md) 第一梯队与「一人游戏设计工作台」方向的首轮落地。

### Added

**锚点/约束系统（多分辨率适配）**
- **锚点模型**：元素新增可选 `anchor` 字段（14 种预设：九宫格吸附、单轴拉伸、全屏拉伸，stretch 预设带 L/T/R/B 边距），可选字段追加，旧文档零迁移
- **几何层** `anchoredBox()` / `anchorExtents()`：把设计稿坐标映射到任意运行时尺寸——start/end/center 轴保持像素偏移、stretch 轴按边距拉伸；设计稿尺寸下与原位置重合
- **6 导出器锚点适配**：Unity uGUI（anchorMin/Max + offsetMin/Max，Y 向上换算）、Cocos（Widget `isAlign*` + 边距/中心偏移）、Godot（显式 `anchor_*` + `offset_*`）、Web（按边 + `calc(50%±)` 定位，拉伸轴免固定宽度）、Flutter（LayoutBuilder + 边距/中心表达式）、SwiftUI（GeometryReader + geo 尺寸计算）；无锚点元素输出与旧版完全一致
- **预览分辨率切换**：试玩预览顶栏 3:4 / 9:16 / 9:19.5 / 16:9 预设，锚点元素实时按 `anchoredBox` 映射渲染，直观验证适配效果；未锚点元素保持设计稿坐标，适配问题一目了然
- 属性面板新增「锚点」编辑区（预设下拉 + stretch 边距）
- 演示文档背景/顶栏预置 stretch 锚点

**AI 生成素材（OpenAI 兼容协议）**
- **`src/ai/` 模块**：`generateImages()` 走 `POST {baseURL}/images/generations`，兼容 `b64_json` 与 `url` 两种响应形态（url 自动下载转 dataURL），错误按 401/404/400/网络/超时分类并附服务端可读信息，AbortController 120s 超时
- **AI 生图弹窗** `src/ui/ai-modal.ts`：AI 面板「🎨 AI 生图」入口——自配 baseURL / API Key / 模型（仅存本机 localStorage），提示词 + 尺寸 + 数量生成，结果逐张「入库」或「入库并落画布」，支持一键全部入库
- **工作台直连**：三阶段提示词工作台生图阶段新增「发送到 AI 生图 →」，把拼装好的 Image Prompt 直接带入生成弹窗
- `store.addAssets()`：本地导入与 AI 生成共用的批量入库入口（不可变更新 + `lastImport` 落位）

**试玩预览（场景与交互）**
- **交互模型**：元素新增 `interactions`（点击动作序列：`navigate` 跳页 / `show` / `hide` / `toggle` 显隐）与 `states`（hover / pressed / disabled 外观覆盖），均为可选字段，旧文档零迁移
- **预览运行时** `src/scene/runtime.ts`：纯函数状态机——当前页 + 跳转历史栈 + 显隐覆盖表，不可变贯穿；`handleClick` 按序执行动作，目标不存在自动忽略
- **状态样式解析** `src/scene/states.ts`：`resolveStateStyle()` 跨类型安全合并基础样式与状态覆盖，disabled 按钮强制按禁用态解析
- **试玩模式** `src/ui/preview.ts`：顶栏「▶ 预览」全屏遮罩——干净渲染（无网格/标尺/选中框，热区不可见），可点击元素指针反馈 + 按下换肤，点击执行动作即时跳页/显隐，返回上一页，Esc 退出，滚轮缩放
- **属性面板交互编辑**：动作类型下拉 + 目标选择（页面 / 当前页元素），增删改即时生效
- **演示文档预置交互**：「开始游戏」按钮自带跳转 Shop 页动作与 hover/pressed 换肤，开箱即可试玩

### Tests
- 单测 217 → **274**（+36：AI 模块 16、场景运行时/状态解析 20；+21：锚点几何与 6 导出器）
- e2e 60 → **79**（+19：属性面板锚点/状态/交互区、预览跳页/返回/退出、预览分辨率切换、AI 弹窗配置持久化、mock 生图入库）

## [0.9.0] — 2026-12-03 · 三阶段提示词工作台 + 资产管线接入 MCP

### Added
- **提示词工作台弹窗** `src/ui/prompt-modal.ts`：生图 / 解析 / 代码生成三阶段严格隔离，阶段内再按 `GEN_MODE`（UI / 角色 / 动作）筛选变量；System 与 User 分开复制，可下载 `.txt`
- **提示词解析层** `src/ui/prompt-workbench.ts`：从 `docs/prompts/*.md` 的 fenced block 提取章节、变量表与缺参清单，模板改动不用动代码
- **IR → 提示词**：资产管线弹窗新增「复制代码生成提示词」，把当前 IR 原文与所选目标栈拼成可直接投喂 LLM 的完整提示词（System + User）
- **MCP 资产管线三工具**：`get_ir`（页面转 IR 并附校验摘要）、`validate_ir`（校验任意 IR，返回全部问题）、`emit_code`（由页面或给定 IR 生成 Unity / Unreal 代码，支持 `selectedIds` 裁剪）
- MCP 工具数 7 → **10**，工具表仍是单一事实源，MCP 面板与 CLI 自检自动同步

### Fixed
- **样式表补全**：`src/style.css` 此前只剩提示词工作台片段，编辑器骨架、四套主题令牌、面板 / 弹窗 / 悬浮面板样式全部缺失，界面退化为无样式 DOM。本次按设计令牌重建整套样式（`--bg0..3` / `--txt` 三阶 / `--acc` / 语义色 / 间距与动效），四主题共用一套语义变量
- `[hidden]` 被组件 `display` 规则覆盖的问题（生图阶段误显示 IR JSON 与参考图字段）
- 生图模板解析：UI / 角色 / 动作模式现在各自显示对应内容，字段随模式筛选，不再串段
- Unity / Unreal 代码映射按目标栈筛选，代码阶段预填当前 IR，不再要求手动粘贴
- 图层可见 / 锁定与状态栏开关改用单色字形，去掉彩色 emoji 图标

### Tests
- 单测 198 → **217**（+19：提示词工作台 9、MCP 资产管线 10）
- e2e 51 → **60**（+9：工作台入口、阶段切换、模式筛选、引擎映射、关闭、IR 弹窗提示词入口、主题令牌注入）

## [0.8.0] — 2026-12-03 · 资产管线 IR（三阶段提示词包落地）

### Added
- **提示词包落盘** `docs/prompts/`：`00-global`（system 前缀与三条边界）、`01-generate`（生图硬约束与模式变量）、`02-parse`（统一 IR 信封与 UI/角色/动作分支规则）、`03-codegen`（通用映射）+ `03-codegen-unity` / `03-codegen-unreal`（引擎字段映射版）
- **IR 类型层** `src/ir/types.ts`：UI 与角色共用一套 layer 字段（28 个），差异由 `part_type`/`slot`/`side` 承载，字段总数不翻倍
- **IR 校验器** `src/ir/validate.ts` + `schema.ts`：18 类错误码（字段缺失、命名不合规、bbox 越界、父节点不存在、父子成环、root 约定、枚举非法、nineSlice 超框、pivot 越界、uncertain 与 confidence 矛盾等），全部规则跑完再返回
- **画布 ⇄ IR 双向适配** `from-canvas.ts` / `to-canvas.ts`：归一化 4 位小数、越界 clamp、中文名退化为「类型+序号」可读名
- **IR → 代码映射** `emit-unity.ts` / `emit-unreal.ts` / `emit.ts`：`unity_ugui`、`unity_animator`、`unreal_umg`、`unreal_animbp` 四目标；选区过滤带后代闭包 + 祖先容器 + 跨父级回落到 root 容器
- **UI 入口**：文件菜单「资产管线：IR / 代码生成…」弹窗（校验状态、四目标实时预览、复制/下载 IR、IR 导回画布）+「从 IR 导入到画布」
- **管线自检脚本** `scripts/pipeline-check.ts`：画布 → IR → 校验 → 四目标 → 往返 → 未实现目标，一条命令跑完

### Changed
- emit 的 todo 全部改用 `asset_name` 而非图层 id，并把「省略未选中节点」聚合截断（原来一行拼 25 个 id）
- `style.radius=0` 不再推「需要九宫格」todo（无圆角的层不需要）

### Tests
- 单测 125 → **198**（+73：校验器 25、适配器 25、代码生成 23）
- e2e 43 → **51**（+8：菜单入口、弹窗、校验通过、四目标、Unreal 切换、IR 合法性与命名、导回画布）


## [0.7.0] — 2026-12-03 · 导入能力修复

### Fixed
- **顶栏「导入」只能选 JSON**：`accept` 写死为 `.json`，图片根本选不到。改为统一导入入口 `image/*,.json,application/json`，按 MIME/扩展名自动分发——图片进资源库并落到画布，JSON 导入文档并切换
- **FileList 被提前清空**：`assetInput.value = ''` 会连带失效 FileList，导致文件还没读就被丢掉。改为先拷贝成数组再重置 input
- 资源面板的 ＋ 与顶栏「导入」共用同一入口，但 ＋ 只入库不落画布，避免误触铺满画布

### Added
- **从系统直接拖图片到画布**：拖入即在该位置生成图片元素（不只是拖内部资源卡片）
- `store.lastImport` 记录本次导入的新资源，供 UI 精确落位，不再靠猜

### Tests
- e2e 39 → **43**（新增：顶栏导入入资源库、顶栏导入落画布、画布拖入文件、导入 JSON 切换文档）
- 单测 125/125


## [0.6.0] — 2026-12-03 · 整体一致性打磨

### Added
- **演示文档重做**：从 5 个占位元素升级为 26 个元素的完整游戏主界面（状态栏、主标题区、徽标、主视觉卡、三张功能卡、主按钮、页脚），阴影/圆角/层级俱全，首屏即有设计感
- **属性面板页面模式**：未选中元素时不再显示空提示，改为页面设置（名称 / 宽 / 高 / 背景色 / 元素数 / 选中数），可直接改页面尺寸与底色
- `store.updatePage()` —— 页面属性的不可变更新入口

### Changed
- **顶栏分组**：撤销/重做、缩放控制、MCP/主题/语言各合成一个 pill 容器，导入/保存改为图标按钮，视觉噪音显著下降
- 顶栏按钮从 13 个散装控件收敛为 7 组
- 图层行高 26→24px，26 个元素的演示文档也能完整浏览

### Fixed
- **元素溢出画板**：画布渲染增加了页面范围裁剪（`ctx.clip()`），光晕等装饰元素不再盖到画板外
- save/restore 配对经审计确认平衡（88↔213、109↔132、116↔129），标尺在 restore 之后单独绘制

### Tests
- 单测 **125/125**（按新演示文档结构更新断言：元素数、命中测试、导出尺寸/圆角）
- e2e **39/39**


## [0.5.0] — 2026-12-03 · 界面重设计

### Changed（设计系统重做）
- 全面重写 `style.css`：引入 4px 间距刻度（`--sp-1..8`）、字号层级（10.5/11.5/12.5/13）、控件高度三档（22/26/30）、圆角四档（4/6/8/12）
- 视觉语言对齐 Linear / Raycast / Vercel 的克制风格：**去掉所有 700+ 字重**，边框降为 1px 低对比，阴影改为三层极淡（sm/md/lg），强调色仅用于状态与主操作
- 顶栏 44→40px、按钮 26px 高、工具按钮 30px、面板头 30px、图层面板行高 26px —— 整体密度提升约 25%
- 图层显隐/锁定按钮改为常态半透明、悬停全亮（原来 hover 才出现，容易找不到）
- 排列工具改为 6 列单行网格，图标区 24px
- 页面缩略图加底衬与描边，深色页卡在深色面板上也可辨认
- 画布页卡增加真实投影（`shadowBlur 28`）与 1px 描边，形成浮起层次
- 弹窗/右键菜单/主题选择器统一 `pop-in` 与 `modal-in` 微动效
- Toast 改为胶囊形，上移避免遮挡画布内容

### Fixed
- 状态栏左上角显示原始 key `status.page`（词典缺词条且与画布角标重复）→ 改为纯页面尺寸信息
- 画布角标与状态栏信息重复展示

### Verified
- typecheck / lint 零错误，单测 **125/125**，e2e **39/39**
- 四套主题（暗夜绿 / 日间明亮 / 午夜蓝 / 琥珀夜）逐一截图确认


## [0.4.0] — 2026-12-03

### Added
- **真实 MCP 服务器**：`src/mcp/server.ts` 协议分发器（JSON-RPC 2.0 子集 + MCP `initialize`/`tools/list`/`tools/call`），运行时无关、纯函数、可单测
- **Node stdio CLI**：`bin/gameui-mcp.ts` → `dist-node/gameui-mcp.mjs`，支持 `--doc` / `--read-only` / `--self-test`、批量请求、UTF-8 文档写回
- MCP 工具从 4 个扩到 **7 个**：新增 `get_page` / `add_element` / `delete_element`
- MCP 面板改造成真实接入指引：Claude Code / Cursor / Claude Desktop 三种配置片段，一键复制，工具清单弹窗
- **批量 ZIP 导出**：`src/core/zip.ts` 自研 store 模式 ZIP 写入器（CRC32 + 本地头/中央目录/EOCD，零依赖），导出全部页面 + 源文档 + README

### Verified
- MCP CLI 真实 stdio 会话：`initialize` → `add_element` → 文件落盘（元素真写入 JSON）
- 浏览器导出的 ZIP 用 Windows `Expand-Archive` 原生解压成功，中文内容与嵌套路径完好

### Tests
- 单测 93 → **125**（新增 32：MCP 协议层/工具/只读、ZIP 结构/CRC/解压回读、MCP 面板配方）
- e2e 32 → **39**（新增 ZIP 按钮、MCP 面板打开/配方/命令块/工具数/日志/关闭）


## [0.3.0] — 2026-12-02

### Added
- **界面主题切换**：4 套主题（暗夜绿 / 日间明亮 / 午夜蓝 / 琥珀夜），顶栏 ◐ 弹出选择器（色块预览 + 当前标记）
- 主题令牌化：把散落的硬编码色收敛为 `--on-acc` / `--danger-*` / `--canvas-bg` / `--code-fg` / `--ring` / `--grad-*` 等变量，四套主题各自覆盖
- `color-scheme` 随主题切换，原生输入控件与滚动条同步
- 首帧前置主题（内联 bootstrap 脚本）避免刷新闪烁；首次访问跟随 `prefers-color-scheme`
- `Ctrl+Shift+T` 循环主题；选择持久化到存储适配器
- 画布强调色、选中框、悬浮框、热区、标尺均读取主题令牌，换肤后画布即时同步
- `core/theme.ts` 纯逻辑（`isThemeId` / `readStoredTheme` / `resolveInitialTheme` / `nextThemeId`）+ `ui/theme.ts` 落地层

### Tests
- 单测 74 → **81**（新增 7 项主题逻辑用例）
- e2e 19 → **27**（新增主题选择器、令牌生效、持久化、刷新保持、快捷键循环）

### Added（本轮）
- **状态栏**：缩放滑块（8%–400%）、预设快捷、光标坐标、选中计数，网格/标尺/吸附开关
- **右键菜单**：剪切/复制/粘贴/删除/副本、置顶/置底/上移/下移、锁定/显隐、6 向对齐与分布（空白处只粘贴）
- **Alt 拖拽复制**：拖拽时按 Alt 复制元素并选中副本
- **Shift 等比缩放**：拖拽角点时按 Shift 保持宽高比
- **图层筛选**：按元素名称/类型过滤图层列表
- **属性拖拽微调**：拖拽数值标签即可改数值（Figma 式 scrub）

### Changed
- **撤销栈由全量 JSON 快照改为 JSON Patch 差分**：内存与耗时随「改动量」增长，与文档体积解耦（`core/patch.ts` + `core/history.ts`）

### Tests
- 单测 81 → **93**（新增 12 项：patch 差分/反转、历史差分、状态栏、右键菜单、alt 复制、筛选）
- e2e 27 → **32**（新增：缩放滑块、右键菜单、Alt 复制、图层筛选、Shift 等比缩放）

## [0.2.0] — 2026-12-02

### Fixed（0.1.0 的真实缺陷）
- **画布不刷新**：`Renderer.render()` 早退于 `dirty` 标志，而 `store.requestRender()` 从不置脏——缩放、切页、AI 生成后画面停留在首帧。现在渲染循环统一 `markDirty()`。
- **绘制提交丢失**：窗口级 `mouseup` 依赖 canvas 的 `lastEvent`，指针离开画布再松手会丢坐标。改为直接使用 `mouseup` 事件坐标。
- **布局错位**：网格从 4 列改为 3 列后子项仍引用旧列号，左栏抢占 `1fr`、画布被压到 268px。
- **拖拽卡顿**：每次 `mousemove` 都重建整棵图层/属性 DOM。拆出 `notifyTransform()`，拖拽路径只重绘画布。
- **无图片入口**：TS 重写时丢失了资源面板，图片工具只能画占位框。资源面板回归并支持拖入画布。

### Added
- **多选**：Shift 点选、空白处框选（marquee）、批量拖动、批量属性、批量删除
- **吸附系统**：8px 网格吸附 + 兄弟元素/页面边缘与中心的智能参考线（品红虚线），拖拽结束自动收起
- **排列工具**：6 向对齐、水平/垂直等距分布、置顶/置底/上移/下移一层
- **剪贴板**：Ctrl+C/X/V/A，粘贴带级联偏移并重写 id
- **方向键微调**：1px / Shift+10px
- **行内文本编辑**：双击画布文本直接编辑（替换原生 `prompt`），Enter 提交、Esc 取消
- **图层拖拽排序** + 锁定/可见状态按钮
- **页面缩略图**：用离屏 canvas 绘制真实缩略图与元素计数
- **自动保存**：600ms 防抖写入存储适配器（localStorage → 内存降级），刷新恢复会话
- **i18n**：中/英双语，`[data-i18n]` 静态填充 + `t()` 动态取词，语言选择持久化
- **导出弹窗升级**：代码实时预览、行数/语言标记、一键复制到剪贴板
- **标尺**：画布顶部/左侧按 zoom 自适应刻度（50/100/200）
- **存储适配器**：`core/storage.ts` 注入式实现，测试与隐私模式均不依赖 DOM
- **调试句柄**：`window.__gameui.{store,renderer}` 供控制台与自动化使用

### Tests
- 单测 38 → **74**（新增 snap / arrange / clipboard / store 多选与持久化）
- 新增 **CDP e2e**：`tests/e2e.mjs` 驱动无头 Chrome 做 19 项真实交互断言（绘制、撤销、多选、层级、语言、导出、资源导入、刷新恢复），已接入 CI

## [0.1.0] — 2026-12-02

### Added
- Canvas 2D 批渲染编辑器（rAF 帧循环 + 脏标记调度）
- 多页面 / 图层 / 属性面板，9 种控件工具
- 撤销/重做（80 步），文档 JSON 导入导出
- 六引擎代码导出：Unity uGUI(.cs) / Cocos Creator 3.x(.ts) / Godot 4(.tscn) / Web(.html) / Flutter(.dart) / SwiftUI(.swift)
- AI 助手面板（本地规则引擎：布局生成 / 换肤 / 网格优化）
- MCP 工具面 schema（get_document / list_pages / export_page / update_element）
- Vitest 用例 + GitHub Actions CI + Pages 部署
