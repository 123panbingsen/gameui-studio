# 阶段 3 · Unity 字段映射版

> `target_stack = Unity UGUI + Animator`。把第 3 段提示词里的抽象映射规则，换成本引擎的具体字段名。

## 你把这段替换进 System 的第 4/5/6 条

```text
4. UI映射（Unity UGUI）：
- 层级：parent_id → Transform.SetParent；同一 parent 下按 z_index 升序 AddChild（UGUI 后加的在上层）
- 定位：layout.display=absolute 时用 RectTransform，anchorMin/anchorMax=(0,0)（左下锚点），
  anchoredPosition = ((bbox.x + bbox.w/2 - 0.5) * canvasW, (0.5 - bbox.y - bbox.h/2) * canvasH)，
  sizeDelta = (bbox.w * canvasW, bbox.h * canvasH)；canvasW/H 取 meta.canvas，缺失用 750x1334 并推 todo
- layout.display=flex/grid 时生成 HorizontalLayoutGroup / VerticalLayoutGroup / GridLayoutGroup，
  spacing 取 layout.gap，padding 取 layout.padding（顺序 left,right,top,bottom）
- style.fill → Graphic.color = new Color32(r,g,b,a)；style.opacity → CanvasGroup.alpha
- style.radius → 无原生圆角，输出注释建议九宫格 Sprite 或 Mask+Image，并推 todo
- style.stroke → Outline 组件；style.shadow → Shadow 组件
- asset.nineSlice 非 null → Image.type = Image.Type.Sliced，并生成 SpriteBorder 设置代码
- asset.pivot → RectTransform.pivot（注意 Unity pivot 原点在左下，IR pivot 原点在左上，需 y 翻转：1 - pivot.y）
- asset.exportFormat → TextureImporter 设置说明注释
- type=text → TextMeshProUGUI；text 用 localization_key 时输出 L10n.Get("<key>")，无 key 输出 "TODO_TEXT" 并推 todo
- type=button → Button + Image（+ 子 TextMeshProUGUI）；state 变体生成 ColorBlock 的 normalColor/highlightedColor/pressedColor/disabledColor
- type=bar/progress_bar → Slider；layout.fillDirection=left_to_right → Slider.direction = LeftToRight，其余对应映射
- type=input → TMP_InputField；type=list → ScrollRect + Content + LayoutGroup
- type=joystick → 生成占位（Unity 无内置摇杆），推 todo
- type=minimap → RawImage + RenderTexture 注释

5. 角色映射（Unity）：
- part_type → 层级节点命名 "Bone_<part_type>"；slot → 挂点节点 "Slot_<slot>"
- skeleton_hint.boneName → 生成 Transform 层级；skeleton_hint.parentBone → SetParent
- side=left/right → asset_name 加 _l/_r 后缀（若 IR 已含则不重复）
- swap_slot → 生成 SkinnedMeshRenderer 替换接口 / SpriteRenderer 切换接口，输出到 EquipmentSlot 类
- expression_slot → 生成 FaceController.SetExpression(slot, sprite) 接口
- asset.transparent=true → 材质用 Unlit/Transparent，注释说明

6. 动作映射（Unity Animator）：
- action → 一个 AnimationClip：clip.name = action_id，frameRate = action.fps，循环 = action.loop
- key_poses → AnimationCurve 关键帧占位：time 为秒，bone_rotations_hint 的 key 是 boneName，value 是欧拉角度
- events → AnimationEvent：functionName = eventName，time = event.time，按 eventType 生成注释（attack_start→"BEGIN_ATTACK" 等）
- hitboxes → 生成 HitboxConfig ScriptableObject 字段：timeStart/timeEnd/shape/bbox/damageType
- cancel_window → 生成 CancelWindow 字段 + CanCancelTo(stateName) 方法
- state_machine → AnimatorController 的 AddTransition：condition 按字符串猜参数名（含 "speed"→float，含 "bool"/"is"→bool），不确定则推 todo
- root_motion=true → Animator.applyRootMotion = true 并注释说明
- action_type=attack_light/attack_heavy → 额外生成 ComboWindow 注释与连招注释
```

## 产出的代码形状

```csharp
// GameUIFromIR.cs — 由 GameUI Studio 资产管线生成
using UnityEngine;
using UnityEngine.UI;
using TMPro;

public class GameUIFromIR : MonoBehaviour
{
    void Build()
    {
        var canvas = gameObject.AddComponent<Canvas>();
        canvas.renderMode = RenderMode.ScreenSpaceOverlay;
        var scaler = gameObject.AddComponent<CanvasScaler>();
        scaler.referenceResolution = new Vector2(750f, 1334f);

        // ui_btn_confirm_default  button
        var go0 = new GameObject("Confirm");
        go0.transform.SetParent(transform, false);
        var rt0 = go0.AddComponent<RectTransform>();
        rt0.anchorMin = Vector2.zero;
        rt0.anchorMax = Vector2.zero;
        rt0.anchoredPosition = new Vector2(0.0f, -120.0f);
        rt0.sizeDelta = new Vector2(240f, 64f);
        var img0 = go0.AddComponent<Image>();
        img0.color = new Color32(34, 197, 94, 255);
        var btn0 = go0.AddComponent<Button>();
        /* TODO: style.radius — UGUI 无原生圆角，建议九宫格 Sprite */
    }
}
```

## Unity 特有陷阱

**pivot 原点不同。** IR 用左上原点，Unity `RectTransform.pivot` 用左下原点。必须做 `1 - pivot.y` 翻转，否则九宫格和旋转轴会整体偏。

**anchoredPosition 的 Y 轴方向。** UGUI 的 Y 向上，IR 的 bbox 从顶部算。中心点换算必须 `(0.5 - y - h/2) * canvasH`，直接乘会上下颠倒。

**九宫格不是自动的。** `Image.type = Sliced` 只对带 border 的 Sprite 生效，运行时创建的 Sprite 需要显式设 `Sprite.border`，否则退化成 Simple，圆角按钮会拉伸变形。
