<div align="center">

# GameUI Studio

**开源 AI 原生游戏 UI 设计编辑器** — 画布设计 → 多游戏引擎代码导出

[![CI](https://github.com/123panbingsen/gameui-studio/actions/workflows/ci.yml/badge.svg)](https://github.com/123panbingsen/gameui-studio/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE) [![TypeScript](https://img.shields.io/badge/TypeScript-strict-blue)](tsconfig.json) [![Node](https://img.shields.io/badge/node-%3E%3D18-green)](package.json)

*Canvas editor → Unity uGUI / Cocos Creator / Godot / Flutter / SwiftUI / Web*

</div>

---

## 为什么是这个项目

「设计稿 → 游戏引擎 UI」这条链路目前要么靠闭源 SaaS，要么靠只有转换功能的小工具。**GameUI Studio 把画布编辑器和多引擎代码导出做成一个 MIT 协议的开源整体**，并内置 MCP（Model Context Protocol）服务器，让外部 AI（Claude Code / Cursor 等）直接读写画布文档。

## 功能

### 多分辨率适配（锚点/约束）
- 14 种锚点预设：九宫格吸附、单轴/全屏拉伸（带边距），属性面板一键设置
- 试玩预览内直接切换 3:4 / 9:16 / 9:19.5 / 16:9 分辨率，锚点元素实时重排，适配问题当场可见
- 6 个导出目标全部产出引擎原生适配代码：uGUI anchors+offsets、Cocos Widget、Godot anchors、Web CSS、Flutter LayoutBuilder、SwiftUI GeometryReader

### 试玩预览与交互
- **交互系统**：任意元素可绑定点击动作（跳转页面 / 显示 / 隐藏 / 切换显隐），属性面板内可视化编辑
- **试玩模式**：顶栏「▶ 预览」全屏运行当前文档——按钮 hover/pressed/disabled 三态换肤、点击跳页、返回上一页，不用导出到引擎即可验证交互流程
- **控件多状态**：按钮可分别覆盖悬停 / 按下 / 禁用态的填充、文字色，演示文档自带可试玩示例

### AI 生成素材（OpenAI 兼容）
- 自配任意 OpenAI 兼容生图服务（火山方舟 / OpenAI / 各类网关）：填 baseURL + API Key + 模型即可，密钥仅存本机浏览器
- 生成结果直接入库资源面板或落到画布；提示词工作台生图阶段的 Image Prompt 可一键发送到生成弹窗

### 资产闭环（切图 / 图集 / 九宫格）
- **切图导出**：文档内全部图片（资源库 + 画布引用，按内容去重）随 zip 落盘 `assets/`，@1x 为原始字节直通，可选 @2x / @3x 重采样档位
- **图集打包**：可选 `atlas/atlas.png + atlas.json`（TexturePacker JSON Hash 兼容），skyline 装箱 + 2 的幂尺寸，帧序确定可复现
- **九宫格**：图片元素四边切边可视化编辑，画布按 9 宫格拉伸所见即所得；导出对应 uGUI `Sliced`、Cocos `SLICED`、Godot `NinePatchRect`、Flutter `centerSlice`、SwiftUI `capInsets`、Web `border-image`
- **清单即契约**：`assets-manifest.json` 记录每个资产的倍率文件、九宫格切边与使用元素，导出代码中的资产路径与之一一对应——代码和美术资产不再两张皮
- 资产管线 IR 同步映射 `nineSlice`（归一化往返 ≤1px）

### 实体-组件场景图地基（ECS-lite，1.3.0）
> 本版是**模型与运行时地基**，暂不暴露 UI 入口；现有编辑器与导出行为不变。

- **实体模型**：`Entity`（id + 组件袋 + parentId + tags）与 8 种组件——`transform`（必有，坐标语义为父级局部）、`shape`（rect/ellipse 可辨识联合）、`sprite`（tint 为叠乘染色）、`text`、`collider`（box/circle 联合）、`script`、`animator`（引用文档级 `AnimationClip`）、`sound`（`channel` 映射引擎音频总线）
- **双解析器**：`resolveEntities` / `resolveElements` 是唯一消费入口；element-native 页面的实体只在内存派生（数组身份 WeakMap memo + `Object.freeze`），永不写盘——旧文档序列化字节级不变
- **单一事实源**：`Page.model` 标记（缺省 `elements`），派生实体带 `legacySource` 实现零拷贝无损投影；`DerivedEntity` / `NativeEntity` 在类型层分家
- **运行时 World**：不可变状态机 + 系统折叠 + 事件双缓冲（`inbox` / `outbox`），触发器语义与系统顺序解耦；`npm run perf` 提供 10k 实体性能基线
- **投影保真清单**：`projectionLoss` 列出实体投影到旧元素模型时表达不了的语义（scale / tint / collider 几何等），供后续转换工具产 TODO 而非静默丢弃

### 编辑器
- Canvas 2D 批渲染（rAF 帧循环 + 脏标记，非 DOM 渲染）
- 页面管理（多页面、重命名、真实缩略图、元素计数）
- 图层面板（显隐 / 锁定 / 拖拽排序）
- 属性面板（按控件类型动态生成表单；多选时显示公共字段）
- 工具：选择 / 抓手 / 矩形 / 椭圆 / 文本 / 图片 / 按钮 / 列表 / 热区
- 多选：Shift 点选、框选、批量拖动与批量属性
- 吸附：8px 网格 + 元素/页面边缘中心的智能参考线
- 排列：6 向对齐、等距分布、层级置顶/置底/上移/下移
- 剪贴板：`Ctrl+C/X/V/A`，粘贴级联偏移
- 行内文本编辑：双击直接编辑，不弹系统框
- 方向键微调 1px / `Shift` 10px，空格临时抓手
- 撤销/重做（有限步快照）、文档 JSON 导入/导出
- 自动保存（防抖写入，刷新恢复）、标尺、指针锚定缩放、网格/轮廓开关
- 中/英双语，语言选择持久化

### 界面与主题
- 设计系统：4px 间距刻度 + 三级字号 + 三档控件高度 + 四档圆角，令牌化 CSS 变量
- 视觉风格对齐 Linear / Raycast：低对比 1px 边框、极淡三层阴影、克制强调色
- 四套主题（暗夜绿 / 日间明亮 / 午夜蓝 / 琥珀夜），`Ctrl+Shift+T` 循环切换，首帧防闪烁，跟随系统偏好

### 导出：两套体系，按需选择

| | 画布直出 | 资产管线（IR） |
|---|---|---|
| 定位 | 把当前页面变成可直接使用的布局代码 | 面向 AI 工作流的中间表示 |
| 目标 | Unity uGUI / Cocos Creator 3.x / Godot 4 / Web / Flutter / SwiftUI | Unity uGUI + Animator、Unreal UMG + AnimBP |
| 适合 | 纯 UI 布局，代码直接进工程 | UI / 角色 / 动画资产，配合提示词与外部 AI |

**画布直出**（每个引擎一个纯函数模块）：

| 目标 | 产物 | 说明 |
|---|---|---|
| Unity uGUI | `.cs` | Canvas/CanvasScaler + Image/Button/TMP_Text，中心锚点坐标 |
| Cocos Creator 3.x | `.ts` | Node + UITransform + Sprite/Label/Button/ScrollView + Layout 循环 |
| Godot 4 | `.tscn` | 合法场景文件：`[node]` 段 + offset 布局 |
| Web | `.html` | 单文件内联样式，转义安全 |
| Flutter | `.dart` | Stack + Positioned + TextButton |
| SwiftUI | `.swift` | ZStack + position + `#Preview` |

**资产管线（IR）**：
- 统一 IR：UI / 角色 / 动作共用一套图层模型，差异由 `part_type` / `slot` / `side` 承载，字段不翻倍
- 校验器：覆盖字段缺失、命名不合规、bbox 越界、父子成环、枚举非法等规则，全部跑完一次性返回
- 画布 ⇄ IR：页面转 IR、IR 回灌画布，往返结构一致；弹窗内可直接看 IR 原文、复制、下载、重建画布
- 缺字段产出 `TODO` 而不是编造数值；支持按选区裁剪子树
- 三阶段提示词工作台：生图 / 解析 / 代码生成三段严格隔离，变量随模式筛选，System 与 User 分开复制、可下载 `.txt`
- 「复制代码生成提示词」：把当前 IR 与所选引擎拼成可直接投喂 LLM 的完整提示词

### 批量导出
导出弹窗的「导出全部页面 (.zip)」把所有页面按目标引擎各生成一份代码，附带 `gameui-doc.json` 源文档与 README，打包为单个 `.zip`（ZIP 写入器零外部依赖，支持文本与图片二进制混排）。开启「包含图片资产」后，zip 内额外产出 `assets/` 切图（@1x 直通 / 可选 @2x @3x）、可选图集 `atlas/` 与 `assets-manifest.json` 清单，且各页代码中的资产引用与包内文件一一对应。

### AI 与 MCP

**AI 助手面板（本地规则引擎，非 LLM）**：生成 UI（关键词 → 主题 → 整页布局）、换肤（全页重配色保布局）、优化布局（网格对齐）。当前为确定性规则实现，接口预留了替换为真实 LLM 的空间。真正的图像生成走「AI 生图」弹窗（用户自配 OpenAI 兼容服务）。

**MCP 服务器（stdio / JSON-RPC 2.0）**：`get_document` / `list_pages` / `get_page` / `export_page` / `get_ir` / `validate_ir` / `emit_code` / `update_element` / `add_element` / `delete_element`。外部 AI 可以读当前页 IR、校验任意 IR、直接生成 Unity / Unreal 代码，无需打开浏览器；修改文档会写回磁盘。

```bash
npm run build:mcp                                    # 打包 CLI → dist-node/gameui-mcp.mjs
node dist-node/gameui-mcp.mjs --doc gameui-doc.json  # 起服务
claude mcp add gameui -- node "$PWD/dist-node/gameui-mcp.mjs" --doc "$PWD/gameui-doc.json"
```

一次最小调用（stdin 每行一个 JSON-RPC 请求）：

```json
{"jsonrpc":"2.0","id":1,"method":"tools/list"}
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"export_page","arguments":{"target":"ugui"}}}
```

其他能力：`--read-only` 只读模式、`--self-test` 协议自检、批量请求、UTF-8 文档；面板内一键复制 Claude Code / Cursor / Claude Desktop 接入配置。

## 快速开始（跨平台）

需要 [Node.js 18+](https://nodejs.org)。

```bash
git clone https://github.com/123panbingsen/gameui-studio.git
cd gameui-studio
npm install
npm run dev        # 开发模式，http://localhost:8643，热更新
```

```bash
npm test           # Vitest 单元测试（模型/几何/patch/吸附/排列/剪贴板/ZIP/导出器/IR/MCP/提示词/AI/场景）
npm run e2e        # CDP 无头浏览器真实交互断言（需先 npm run build 并启动 vite preview）
npm run build      # 生产构建 dist/
npm run typecheck  # tsc --noEmit（strict）
npm run lint       # ESLint flat config
```

不需要任何后端。构建产物是纯静态文件，可直接扔 GitHub Pages。

## Windows 一键启动

不想走命令行的 Windows 用户可用脚本代替「快速开始」的流程：

1. 双击 **`Start.cmd`**：首次自动检查依赖并构建 `dist/`，之后直接启动静态服务并打开浏览器（默认 `http://localhost:8642/`，端口占用自动顺延）。
2. 双击 **`Stop.cmd`** 或关闭启动窗口即可停止服务。
3. **`开发模式.cmd`** 等价于 `npm run dev`（需先 `npm install`）。

端口说明：8643 = vite 开发服务（热更新），8642 = `Start.cmd` 启动的静态服务，跑的是同一份代码。服务端 `server.mjs` 只用 Node 内置模块；运行 PID/端口记录写在 `.runtime/`（已加入 `.gitignore`）。

## 架构

```
src/
├── core/       # 纯模型层（零 DOM 依赖，100% 可单测）
│   ├── types.ts      # 文档 schema（单一事实来源，带版本号）
│   ├── doc.ts        # 不可变文档操作 API + hitTest + 序列化
│   ├── history.ts    # 有限撤销/重做
│   ├── id.ts         # 可注入种子的 ID 生成器
│   ├── geometry.ts   # 各引擎坐标/颜色换算（锚点差异全收敛于此）
│   ├── snap.ts       # 吸附引擎（网格 + 参考线，纯函数）
│   ├── arrange.ts    # 对齐/分布/层级（纯函数）
│   ├── clipboard.ts  # 复制粘贴（id 重写 + 偏移）
│   ├── theme.ts      # 主题定义与纯逻辑（初始/循环/持久化判定）
│   └── storage.ts    # 存储适配器（localStorage → 内存降级）
├── render/     # 渲染与交互
│   ├── renderer.ts   # Canvas 2D 批渲染器（rAF + 脏标记）
│   └── interact.ts   # 交互状态机（纯函数，可单测）
├── exporters/  # 画布直出代码生成器（每个引擎一个纯函数模块）
│   ├── base.ts       # Exporter 接口 + 注册表（插件式扩展）
│   └── ugui/cocos/godot/web/flutter/swiftui.ts
├── ai/         # AI 生图：OpenAI 兼容协议调用 + 配置持久化（密钥仅存本机）
├── scene/      # 试玩预览运行时：交互状态机（纯函数）+ 控件状态样式解析
├── ir/         # 资产管线：IR 类型 / 校验 / 画布适配 / Unity、Unreal 代码生成
│   ├── types.ts      # UI 与角色共用的统一图层模型
│   ├── validate.ts   # 校验规则（字段缺失/命名/bbox 越界/父子成环/枚举等，一次跑完）
│   ├── from-canvas.ts / to-canvas.ts
│   └── emit-unity.ts / emit-unreal.ts
├── ui/         # DOM 面板 + store + 事件绑定 + 行内编辑 + 资产管线/提示词弹窗
├── i18n/       # 中/英词典与切换
│   （ui/theme.ts 负责把主题写到 <html data-theme>）
├── mcp/        # MCP 协议分发器（server.ts）+ 面板数据（bridge.ts）
├── bin/        # MCP CLI 入口（Node stdio）
└── main.ts     # 入口（唯一知道所有模块的地方）
```

提示词包以 Markdown 单一事实来源放在 `docs/prompts/`（全局前缀、生图、解析、代码生成 × 两引擎），构建时 `?raw` 内联，改文案不用改代码。

**分层规则：`core` 不 import `render`/`ui`；`render` 不 import `ui`。** core 和 exporters 是纯函数，可在任何 JS 运行时（Node 脚本、CLI、CI 快照测试）复用——MCP 服务器正是以 headless 方式调用它们，不需要浏览器。

## 调试与自动化

浏览器控制台可用 `window.__gameui.store` 读写文档状态；`tests/e2e.mjs` 通过 CDP 驱动真实点击/拖拽做端到端断言。

## 已知限制

- 画布控件为固定一组：矩形 / 椭圆 / 文本 / 图片 / 按钮 / 列表 / 热区，不支持自定义控件与矢量路径编辑
- 资产管线的代码生成目标目前只有 Unity / Unreal，其余引擎走画布直出
- AI 助手的布局/换肤/优化是本地规则引擎；图像生成需要用户自配 OpenAI 兼容服务
- 不支持导入 Figma / Sketch 等第三方设计稿格式，仅支持本项目文档 JSON 的导入导出

缺失功能模块的分级分析与建设路线见 [docs/module-gaps.md](docs/module-gaps.md)。

## 贡献

见 [CONTRIBUTING.md](CONTRIBUTING.md)。路线图见 [CHANGELOG.md](CHANGELOG.md)。

## License

MIT — 见 [LICENSE](LICENSE)。
