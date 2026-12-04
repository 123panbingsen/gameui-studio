# 阶段 3 · Unreal 字段映射版

> `target_stack = Unreal UMG + AnimBlueprint`。UMG 的槽位模型比 UGUI 更"容器化"，映射方式完全不同。

## 你把这段替换进 System 的第 4/5/6 条

```text
4. UI映射（Unreal UMG）：
- 层级：parent_id → UWidget::AddChild / UPanelWidget::AddChild；z_index → UPanelSlot 顺序（UMG 无显式 z，靠插入顺序）
- 结构：根用 UCanvasPanel；子节点用 UCanvasPanelSlot，SetAnchors(FAnchors(0,0))、SetOffsets(FMargin(Left,Top,W,H))
  Left = bbox.x * canvasW，Top = bbox.y * canvasH，W/H = bbox.w * canvasW / bbox.h * canvasH
  （UMG 的 CanvasPanelSlot 是左上原点，与 IR bbox 一致，无需翻转）
- layout.display=flex → UHorizontalBox / UVerticalBox + FSlateChildSize；grid → UUniformGridPanel + GridSlot
  gap → USizeBox 或 Slot Padding；padding → FMargin(left, top, right, bottom)
- style.fill → UImage::SetColorAndOpacity(FLinearColor)；opacity → SetRenderOpacity
- style.radius → UBorder 的 Brush 需九宫格贴图；无贴图时用 UImage + DrawAs=Box，推 todo
- style.stroke → UBorder::SetBrushColor 或 overlay 一张描边图
- asset.nineSlice → DrawAs = ESlateBrushDrawType::Box，Margin = FMargin(l,t,r,b)
- asset.pivot → UWidget::SetRenderTransformPivot(FVector2D)（UMG 也是左上原点，直接映射）
- type=text → UTextBlock，SetText(FText::FromStringKey("<localization_key>"))；无 key 用 FText::FromString("TODO_TEXT")
- type=button → UButton + 内部 UTextBlock；state 变体用 UButtonStyle 的 Normal/Hovered/Pressed/Disabled 四个 FSlateBrush
- type=bar/progress_bar → UProgressBar，Percent 绑定；fillDirection 用 UProgressBar::BarFillType
  left_to_right→LeftToRight，right_to_left→RightToLeft，bottom_to_top→BottomToTop，top_to_bottom→TopToBottom
- type=input → UEditableTextBox；type=list → UScrollBox + 子项；type=joystick → UUserWidget 自定义占位，推 todo
- type=minimap → UImage + SceneCapture2D 说明注释

5. 角色映射（Unreal）：
- part_type → USceneComponent 层级节点 "Part_<part_type>"；slot → USkeletalMeshComponent 挂点 "Slot_<slot>"
- skeleton_hint.boneName → 骨骼名，用 SkeletalMesh 的 Bone Tree 对应；parentBone → SetupAttachment
- side=left/right → 节点命名加 _L/_R（UE 命名惯例大写）
- swap_slot → 生成 UDataAsset 的 TSoftObjectPtr<USkeletalMesh> 字段 + 换装函数
- expression_slot → UMaterialInstanceDynamic 的参数接口 SetExpression(FName Slot, UTexture2D*)
- asset.transparent=true → 材质 Blend Mode = Translucent

6. 动作映射（Unreal AnimBP）：
- action → UAnimMontage（有 root_motion 或需要分段打断）或 UAnimSequence（纯循环）
- key_poses → AnimSequence 的 Notify 占位 + 关键姿势注释（UE 关键帧由动画数据决定，代码只生成骨架）
- events → UAnimNotify 子类：每个 eventType 生成一个 Notify 类，NotifyName = eventName
  attack_start/hit_frame/attack_end 生成 AnimNotify_AttackPhase；
  sound 生成 AnimNotify_PlaySound；effect 生成 AnimNotify_SpawnEffect；
  combo_window_open/close 生成 AnimNotify_ComboWindow
- hitboxes → 生成 UAnimNotify_Hitbox 类，字段 timeStart/timeEnd/shape/bbox/damageType，
  在 NotifyBegin/NotifyEnd 里开关碰撞体
- cancel_window → 生成 UComboComponent 的 CanCancelTo(FName State) 逻辑
- state_machine → AnimBP 状态机：每个 fromState→toState 生成一条 Transition，condition 转成 UAnimBPTransition 的 bool/float 参数名（含 "speed"→float，含 "is"/"bool"→bool）
- root_motion=true → AnimMontage 的 bEnableRootMotionTranslation/Rotation = true
```

## 产出的代码形状

```cpp
// GameUIFromIR.h — 由 GameUI Studio 资产管线生成
#pragma once
#include "CoreMinimal.h"
#include "Blueprint/UserWidget.h"
#include "GameUIFromIR.generated.h"

UCLASS()
class GAMEUI_API UGameUIFromIR : public UUserWidget
{
    GENERATED_BODY()
public:
    virtual void NativeConstruct() override;

    UPROPERTY(meta = (BindWidget)) UCanvasPanel* RootCanvas;
    UPROPERTY(meta = (BindWidget)) UButton* BtnConfirm;
    UPROPERTY(meta = (BindWidget)) UTextBlock* TxtConfirm;
};
```

```cpp
// GameUIFromIR.cpp
void UGameUIFromIR::NativeConstruct()
{
    Super::NativeConstruct();

    // ui_btn_confirm_default  button
    BtnConfirm->SetColorAndOpacity(FLinearColor(0.133f, 0.773f, 0.369f, 1.0f));
    // UMG 无原生圆角，需九宫格 Brush
    // TODO: style.radius
    if (auto* Slot = Cast<UCanvasPanelSlot>(BtnConfirm->Slot))
    {
        Slot->SetAnchors(FAnchors(0.f, 0.f));
        Slot->SetOffsets(FMargin(0.f, 120.f, 240.f, 64.f));
    }
    TxtConfirm->SetText(FText::FromStringKey(TEXT("ui.btn.confirm")));
}
```

## Unreal 特有陷阱

**没有 z_index。** UMG 靠插入顺序决定层级，`z_index` 必须转成 AddChild 的调用顺序——排序错了图层会整片遮挡，而且运行时看不出来是"顺序问题"。

**CanvasPanelSlot 的 Offsets 是 (Left, Top, W, H)，不是 (Left, Top, Right, Bottom)。** 这是 FMargin 在 CanvasPanel 下的特殊语义，写错会得到"位置对但尺寸全错"的诡异结果。

**localization_key 要走 FText::FromStringKey。** 用 `FText::FromString` 会绕开本地化系统，多语言直接失效，且不会报错。

**AnimNotify 是类，不是事件字符串。** Unity 里 `AnimationEvent.functionName` 是个字符串；UE 必须生成 UAnimNotify 子类。这是两套引擎在动作事件上最容易被忽略的差异。
