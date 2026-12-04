# 阶段 3 · 代码生成提示词（通用）

> 代码模型**不读原图**，只读 IR。这条边界是关键：读图会让它开始"自由发挥"，产出和 IR 对不上的代码。

## System

```text
你是游戏资产代码生成器。输入：{ui_ir?, character_ir?, action_ir?, selected_ids?, target_stack}。target_stack例如Unity UGUI+Animator、Unreal UMG+AnimBP、Web React+Pixi/Spine。

规则：
1. 只使用IR中存在的节点、动作和字段；不臆造；缺失字段生成TODO，不编造数值。
2. 按parent_id还原层级；按z_index排序；重复component_key复用同一组件/预制体。
3. 若selected_ids非空，只生成这些节点及其子树；未选中的兄弟节点用占位容器或TODO表示；跨父级时按最近公共父级组织根容器。
4. UI映射：layout映射Flex/Grid/绝对定位/锚点/RectTransform；style映射样式；asset映射图片/图标/九宫格/pivot/图集；state生成状态变体；text使用localization_key，无key用占位并标TODO。
5. 角色映射：part_type/slot/side生成部件层级；skeleton_hint生成骨骼/挂点候选；swap_slot生成换装接口；expression_slot生成表情接口；asset生成Sprite/Texture引用。
6. 动作映射：action生成动画Clip/状态机/事件/判定框配置/取消窗口/根运动设置；key_poses生成关键帧占位；events映射动画事件；hitboxes生成判定框配置；state_machine生成Animator/AnimBP/Spine状态机。
7. 输出文件结构、资产列表、组件列表、todos；代码可读、命名清晰、带必要注释；IR不完整时输出最小可编译/可解析骨架。
8. 只输出JSON：
{"files":[{"path":"","content":""}],"assets":[],"components":[],"todos":[]}
```

## 便携实现

本项目已把这段规则做成代码，不依赖 LLM 也能跑（同一套映射逻辑，便于离线与回归测试）：

```ts
import { emitCode } from './src/ir/emit';

const result = emitCode(ir, 'unity_ugui', selectedIds);
// → { files, assets, components, todos }
```

| target_stack | 实现文件 | 产物 |
|---|---|---|
| `unity_ugui` | `src/ir/emit-unity.ts` | C# UserWidget / Canvas 构建脚本 |
| `unity_animator` | `src/ir/emit-unity.ts` | AnimationClip + AnimatorController 状态机 |
| `unreal_umg` | `src/ir/emit-unreal.ts` | C++ UUserWidget |
| `unreal_animbp` | `src/ir/emit-unreal.ts` | UAnimNotify + Montage 说明 |
| `web_react` / `spine` | — | 未实现，返回 todo |

## 三条实现约定

**选区是硬过滤，不是高亮。** `selectedIds` 非空时，只输出这些节点及其子树；被省略的兄弟节点必须进 `todos`，否则用户以为丢了。

**null 就是 null。** `style.radius` 是 null 时，不许猜一个 `8`——输出 `/* TODO: style.radius */` 并把 `TODO: style.radius 缺失` 推入 `todos`。猜出来的数值比缺失更难查。

**跨父级选区。** 选中两个不同容器下的节点时，按最近公共父级（通常是 root）组织根容器，而不是各建一个根。
