/**
 * IR → Unreal 代码生成器
 *
 * - emitUnrealUmg    : C++ UUserWidget（CanvasPanelSlot::SetAnchors / SetOffsets 绝对定位）
 * - emitUnrealAnimbp : UAnimNotify 类骨架 + Montage / Notify 说明 + 状态机注释
 *
 * 选区过滤与布局换算复用 emit-unity.ts 的共享实现（同一套语义）。
 * IR 里为 null 的字段不编造：输出 /* TODO: field *​/ 占位并在 todos 里登记。
 */

import type { CodegenResult, IrAction, IrDoc, IrLayer } from './types';
import { escString, parseHex } from '../core/geometry';
import {
  buildForest,
  canvasOf,
  docClassName,
  docRoots,
  fmt,
  makeIdentPool,
  pascalAscii,
  pxRect,
  selectIrLayers,
  type LayerNode,
} from './emit-unity';

type UmgKind = 'canvas' | 'button' | 'text' | 'image';

const UMG_TYPE: Record<UmgKind, string> = {
  canvas: 'UCanvasPanel',
  button: 'UButton',
  text: 'UTextBlock',
  image: 'UImage',
};

function umgKind(layer: IrLayer, hasChildren: boolean): UmgKind {
  switch (layer.type) {
    case 'text':
    case 'label':
      return 'text';
    case 'button':
      return 'button';
    default:
      return hasChildren ? 'canvas' : 'image';
  }
}

function unrealHex(hex: string): string {
  const { r, g, b, a } = parseHex(hex);
  const to2 = (value: number): string => value.toString(16).padStart(2, '0').toUpperCase();
  return `${to2(r)}${to2(g)}${to2(b)}${to2(Math.round(a * 255))}`;
}

function colorExpression(layer: IrLayer, addTodo: (msg: string) => void): string {
  const fill = layer.style.fill;
  if (fill !== null && fill.length > 0) {
    return `FLinearColor(FColor::FromHex(TEXT("${unrealHex(fill)}")))`;
  }
  addTodo(`TODO: ${layer.asset_name} 的 style.fill 缺失（代码中以 FLinearColor::Magenta 占位，不表示设计值）`);
  return 'FLinearColor::Magenta /* TODO: style.fill 缺失 */';
}

function textLines(target: string, layer: IrLayer, addTodo: (msg: string) => void): string[] {
  const lines: string[] = [];
  const key = layer.localization_key;
  if (key !== null && key.length > 0) {
    lines.push(`        ${target}->SetText(FText::FromStringKey(TEXT("${escString(key, '"')}"))); // localization_key=${key}`);
    return lines;
  }
  addTodo(`TODO: ${layer.asset_name} 的 localization_key 缺失（已回退原文/占位，不编造 key）`);
  if (layer.text !== null && layer.text.length > 0) {
    lines.push(`        ${target}->SetText(FText::FromString(TEXT("${escString(layer.text, '"')}"))); /* TODO: localization_key */`);
    return lines;
  }
  lines.push('        /* TODO: localization_key & text 均缺失 —— 未设置文案 */');
  return lines;
}

function radiusLines(layer: IrLayer, addTodo: (msg: string) => void): string[] {
  const lines: string[] = [];
  const radius = layer.style.radius;
  if (radius !== null && Number.isFinite(radius)) {
    lines.push(`        // style.radius=${fmt(radius)} —— UMG 无圆角属性：改走 UBorder / 圆角材质`);
    addTodo(`TODO: ${layer.asset_name} 的 style.radius=${fmt(radius)} 需要 UBorder 或圆角材质`);
  } else {
    lines.push('        /* TODO: style.radius 缺失 —— 未推测圆角 */');
    addTodo(`TODO: ${layer.asset_name} 的 style.radius 缺失`);
  }
  const nine = layer.asset.nineSlice;
  if (nine !== null) {
    lines.push(`        // asset.nineSlice: L=${nine.left} T=${nine.top} R=${nine.right} B=${nine.bottom} —— 需 Box 画刷九宫格`);
    addTodo(
      `TODO: ${layer.asset_name} 的 asset.nineSlice 需要九宫格 Box 画刷（border L${nine.left} T${nine.top} R${nine.right} B${nine.bottom}）`,
    );
  }
  return lines;
}

/** IR → Unreal UMG C++ UUserWidget 头文件 */
export function emitUnrealUmg(ir: IrDoc, selectedIds?: readonly string[]): CodegenResult {
  const todos: string[] = [];
  const assets: string[] = [];
  const components: string[] = [];

  const addTodo = (msg: string): void => {
    if (!todos.includes(msg)) todos.push(msg);
  };
  const addComponent = (name: string): void => {
    if (!components.includes(name)) components.push(name);
  };
  const addAsset = (name: string): void => {
    if (!assets.includes(name)) assets.push(name);
  };

  const cls = docClassName(ir);
  const { canvas, todo: canvasTodo } = canvasOf(ir);
  if (canvasTodo !== null) addTodo(canvasTodo);

  const selection = selectIrLayers(ir, selectedIds);
  if (selection.filtered) {
    if (selection.omitted.length > 0) {
      const nameOf = (id: string): string => ir.layers.find((l) => l.id === id)?.asset_name ?? id;
      const shown = selection.omitted.slice(0, 6).map(nameOf);
      const rest = selection.omitted.length - shown.length;
      addTodo(
        `TODO: 选区过滤省略 ${selection.omitted.length} 个未选中节点：${shown.join(', ')}${
          rest > 0 ? ` 等 ${rest} 个` : ''
        }（未生成代码）`,
      );
    }
    if (selection.crossParent) {
      addTodo('TODO: 选区跨多个父级，生成代码统一用 CanvasRoot 作为容器');
    }
  }

  const layers = selection.filtered ? selection.kept : [...ir.layers];
  const roots = selection.filtered ? selection.roots : docRoots(layers);
  const forest = buildForest(layers, roots);

  addComponent('UCanvasPanel');
  addComponent('UCanvasPanelSlot');

  const pool = makeIdentPool();
  const blocks: string[] = [];
  blocks.push('        if (WidgetTree == nullptr)');
  blocks.push('        {');
  blocks.push('            return;');
  blocks.push('        }');
  blocks.push('');
  blocks.push('        RootCanvas = WidgetTree->ConstructWidget<UCanvasPanel>(UCanvasPanel::StaticClass(), TEXT("CanvasRoot"));');
  blocks.push('        WidgetTree->RootWidget = RootCanvas;');
  blocks.push('');

  const walk = (node: LayerNode, parentVar: string): void => {
    const layer = node.layer;
    const kind = umgKind(layer, node.children.length > 0);
    const ident = pool(layer.id, 'widget');
    const varName = `W_${ident}`;
    const slotName = `S_${ident}`;
    const widgetType = UMG_TYPE[kind];

    blocks.push(
      `        // ${layer.asset_name} — type=${layer.type} role=${layer.role} z=${layer.z_index}` +
        (layer.uncertain ? '（uncertain：需人工复核）' : ''),
    );
    blocks.push(`        ${widgetType}* ${varName} = WidgetTree->ConstructWidget<${widgetType}>(${widgetType}::StaticClass(), TEXT("${ident}"));`);
    blocks.push(`        if (UCanvasPanelSlot* ${slotName} = ${parentVar}->AddChildToCanvas(${varName}))`);
    blocks.push('        {');
    blocks.push(`            ${slotName}->SetAnchors(FAnchors(0.0f, 0.0f, 0.0f, 0.0f));`);
    blocks.push(`            ${slotName}->SetAlignment(FVector2D(0.0f, 0.0f));`);
    const rect = pxRect(layer.bbox, canvas);
    if (rect !== null) {
      blocks.push(
        `            ${slotName}->SetOffsets(FMargin(${fmt(rect.x)}f, ${fmt(rect.y)}f, ${fmt(rect.w)}f, ${fmt(rect.h)}f));`,
      );
    } else {
      blocks.push('            /* TODO: bbox 缺失或非法 —— 未设置 FMargin 偏移 */');
      addTodo(`TODO: ${layer.asset_name} 的 bbox 缺失或非法`);
    }
    blocks.push('        }');

    addComponent(widgetType);
    switch (kind) {
      case 'text': {
        for (const line of textLines(varName, layer, addTodo)) blocks.push(line);
        break;
      }
      case 'button': {
        blocks.push(`        ${varName}->SetBackgroundColor(${colorExpression(layer, addTodo)});`);
        if (layer.localization_key !== null || (layer.text !== null && layer.text.length > 0)) {
          const labelVar = `L_${ident}`;
          blocks.push(`        UTextBlock* ${labelVar} = WidgetTree->ConstructWidget<UTextBlock>(UTextBlock::StaticClass(), TEXT("${ident}_label"));`);
          blocks.push(`        ${varName}->AddChild(${labelVar});`);
          for (const line of textLines(labelVar, layer, addTodo)) blocks.push(line);
          addComponent('UTextBlock');
        }
        for (const line of radiusLines(layer, addTodo)) blocks.push(line);
        break;
      }
      case 'canvas': {
        const fill = layer.style.fill;
        if (fill !== null && fill.length > 0) {
          const backgroundVar = `B_${ident}`;
          const backgroundSlot = `SB_${ident}`;
          blocks.push(`        UImage* ${backgroundVar} = WidgetTree->ConstructWidget<UImage>(UImage::StaticClass(), TEXT("${ident}_bg"));`);
          blocks.push(`        if (UCanvasPanelSlot* ${backgroundSlot} = ${varName}->AddChildToCanvas(${backgroundVar}))`);
          blocks.push('        {');
          blocks.push(`            ${backgroundSlot}->SetAnchors(FAnchors(0.0f, 0.0f, 1.0f, 1.0f));`);
          blocks.push(`            ${backgroundSlot}->SetOffsets(FMargin(0.0f));`);
          blocks.push('        }');
          blocks.push(`        ${backgroundVar}->SetColorAndOpacity(${colorExpression(layer, addTodo)});`);
          addComponent('UImage');
        } else {
          blocks.push('        // 容器且 style.fill 为 null —— 不生成背景 UImage，避免臆造颜色');
        }
        for (const line of radiusLines(layer, addTodo)) blocks.push(line);
        break;
      }
      default: {
        blocks.push(`        ${varName}->SetColorAndOpacity(${colorExpression(layer, addTodo)});`);
        for (const line of radiusLines(layer, addTodo)) blocks.push(line);
        if (layer.asset_name.length > 0) addAsset(`${layer.asset_name}.png`);
        break;
      }
    }

    if (node.children.length > 0) {
      blocks.push('');
      if (kind === 'canvas') {
        for (const child of node.children) walk(child, varName);
      } else {
        addTodo(`TODO: ${layer.asset_name} 是 ${widgetType}，其子节点改挂 CanvasRoot（UMG 内容槽限制）`);
        for (const child of node.children) walk(child, 'CanvasRoot');
      }
    }
    blocks.push('');
  };

  for (const root of forest) walk(root, 'CanvasRoot');
  if (forest.length === 0) {
    blocks.push('        /* TODO: 选区为空或 IR 不含图层 —— 仅生成空 CanvasRoot */');
    addTodo('TODO: 没有可生成的图层');
  }
  while (blocks.length > 0 && blocks[blocks.length - 1] === '') blocks.pop();
  blocks.push('');

  const out: string[] = [];
  out.push('// Generated by GameUI Studio — IR → Unreal UMG (C++ UUserWidget)');
  out.push(`// source: ${ir.meta.source ?? 'unknown'} | task_type: ${ir.task_type} | target: unreal_umg`);
  out.push(`// 画布: ${fmt(canvas.w)}x${fmt(canvas.h)}（bbox 为 0-1 归一化，× 画布尺寸 = 像素，Y 轴向下）`);
  out.push('// 绝对定位：Slot 一律 CanvasPanelSlot::SetAnchors(0) + SetOffsets(FMargin)，不做拉伸锚点');
  out.push('// 占位符约定：FLinearColor::Magenta 与 /* TODO: xxx */ 表示 IR 缺失字段，不表示设计取值');
  out.push('#pragma once');
  out.push('');
  out.push('#include "CoreMinimal.h"');
  out.push('#include "Blueprint/UserWidget.h"');
  out.push('#include "Blueprint/WidgetTree.h"');
  out.push('#include "Components/Button.h"');
  out.push('#include "Components/CanvasPanel.h"');
  out.push('#include "Components/CanvasPanelSlot.h"');
  out.push('#include "Components/Image.h"');
  out.push('#include "Components/TextBlock.h"');
  out.push('#include "GameFramework/PlayerController.h"');
  out.push(`#include "${cls}.generated.h"`);
  out.push('');
  out.push('UCLASS()');
  out.push(`class U${cls} : public UUserWidget`);
  out.push('{');
  out.push('    GENERATED_BODY()');
  out.push('');
  out.push('public:');
  out.push('    /** 由 IR 生成的控件树；在 NativeConstruct 中调用 */');
  out.push('    void BuildTree()');
  out.push('    {');
  for (const block of blocks) out.push(block);
  out.push('    }');
  out.push('');
  out.push('    /** 外部创建入口：CreateWidget → Cast → AddToViewport（UMG 标准三步） */');
  out.push(`    static U${cls}* CreateAndShow(APlayerController* OwningPlayer)`);
  out.push('    {');
  out.push(`        UUserWidget* Created = CreateWidget<UUserWidget>(OwningPlayer, U${cls}::StaticClass());`);
  out.push(`        U${cls}* Widget = Cast<U${cls}>(Created);`);
  out.push('        if (Widget != nullptr)');
  out.push('        {');
  out.push('            Widget->AddToViewport();');
  out.push('        }');
  out.push('        return Widget;');
  out.push('    }');
  out.push('');
  out.push('protected:');
  out.push('    virtual void NativeConstruct() override');
  out.push('    {');
  out.push('        Super::NativeConstruct();');
  out.push('        BuildTree();');
  out.push('    }');
  out.push('');
  out.push('private:');
  out.push('    UPROPERTY()');
  out.push('    TObjectPtr<UCanvasPanel> RootCanvas = nullptr;');
  out.push('};');

  return { files: [{ path: `${cls}.h`, content: `${out.join('\n')}\n` }], assets, components, todos };
}

/* ────────────────────────── AnimBP 生成 ────────────────────────── */

interface NotifyPlacement {
  actionId: string;
  time: number;
  eventName: string;
  eventType: string;
}

function notifyClassName(cls: string, eventType: string): string {
  const pascal = pascalAscii(eventType);
  return `U${cls}${pascal.length > 0 ? pascal : 'Event'}Notify`;
}

function emitNotifyHeader(ir: IrDoc, cls: string, groups: Map<string, NotifyPlacement[]>, addTodo: (msg: string) => void): string {
  const out: string[] = [];
  out.push('// Generated by GameUI Studio — IR → Unreal AnimBP UAnimNotify 骨架');
  out.push(`// source: ${ir.meta.source ?? 'unknown'} | target: unreal_animbp`);
  out.push('// 每个 eventType 一个 UAnimNotify 子类；时间为 action 内秒数');
  out.push('#pragma once');
  out.push('');
  out.push('#include "CoreMinimal.h"');
  out.push('#include "Animation/AnimNotifies/AnimNotify.h"');
  out.push('#include "Animation/AnimNotifyQueue.h"');
  out.push('#include "Components/SkeletalMeshComponent.h"');
  out.push(`#include "${cls}AnimNotifies.generated.h"`);
  out.push('');

  if (groups.size === 0) {
    out.push('// TODO: ir.actions 未提供 events —— 未生成 UAnimNotify 子类');
    addTodo('TODO: ir.actions 未提供 events —— 未生成 UAnimNotify 子类');
    return `${out.join('\n')}\n`;
  }

  for (const [eventType, placements] of groups) {
    const className = notifyClassName(cls, eventType);
    out.push(`// eventType=${eventType}；出现位置：${placements.map((p) => `${p.actionId}@${fmt(p.time)}s`).join(', ')}`);
    out.push('UCLASS()');
    out.push(`class ${className} : public UAnimNotify`);
    out.push('{');
    out.push('    GENERATED_BODY()');
    out.push('');
    out.push('public:');
    out.push('    virtual FString GetNotifyName_Implementation() const override');
    out.push('    {');
    out.push(`        return TEXT("${escString(eventType, '"')}");`);
    out.push('    }');
    out.push('');
    out.push('    virtual void Notify(');
    out.push('        USkeletalMeshComponent* MeshComp,');
    out.push('        UAnimSequenceBase* Animation,');
    out.push('        const FAnimNotifyEventReference& EventReference) override');
    out.push('    {');
    out.push('        Super::Notify(MeshComp, Animation, EventReference);');
    for (const placement of placements) {
      out.push(`        // ${placement.actionId} @ ${fmt(placement.time)}s event=${placement.eventName}`);
    }
    out.push(`        /* TODO: ${eventType} 的实际效果（判定 / 音效 / 特效） */`);
    out.push('    }');
    out.push('};');
    out.push('');
  }

  return `${out.join('\n')}\n`;
}

function emitMontagePlanHeader(ir: IrDoc, cls: string, groups: Map<string, NotifyPlacement[]>, addTodo: (msg: string) => void): string {
  interface Transition {
    actionId: string;
    from: string;
    to: string;
    condition: string;
    priority: number;
  }
  const transitions: Transition[] = [];
  const seen = new Set<string>();
  const states: string[] = [];
  for (const action of ir.actions) {
    for (const transition of action.state_machine) {
      if (!states.includes(transition.fromState)) states.push(transition.fromState);
      if (!states.includes(transition.toState)) states.push(transition.toState);
      const key = `${transition.fromState}|${transition.toState}|${transition.condition}|${transition.priority}`;
      if (seen.has(key)) continue;
      seen.add(key);
      transitions.push({
        actionId: action.action_id,
        from: transition.fromState,
        to: transition.toState,
        condition: transition.condition,
        priority: transition.priority,
      });
    }
  }
  transitions.sort((a, b) => a.priority - b.priority || a.from.localeCompare(b.from) || a.to.localeCompare(b.to));

  const out: string[] = [];
  out.push('// Generated by GameUI Studio — IR → Unreal AnimBP 交付说明（montage / notify / 状态机）');
  out.push(`// source: ${ir.meta.source ?? 'unknown'} | target: unreal_animbp`);
  out.push('// 本文件只放说明与常量表；曲线需在动画工具里制作，notify 类见 *AnimNotifies.h');
  out.push('#pragma once');
  out.push('');
  out.push('#include "CoreMinimal.h"');
  out.push(`#include "${cls}AnimMontagePlan.generated.h"`);
  out.push('');

  if (ir.actions.length === 0) {
    out.push('// TODO: ir.actions 为空 —— 未生成 montage 段落与状态');
    addTodo('TODO: ir.actions 为空 —— 未生成 montage 段落与状态');
  }

  for (const action of ir.actions) {
    out.push('/**');
    out.push(` * action: ${action.action_id} (${action.action_name}) type=${action.action_type}`);
    out.push(
      ` * duration=${fmt(action.duration)}s fps=${fmt(action.fps)} loop=${String(action.loop)} root_motion=${String(action.root_motion)}`,
    );
    out.push(' * montage sections（来自 key_poses）：');
    if (action.key_poses.length === 0) {
      out.push(' *   - TODO: key_poses 缺失');
      addTodo(`TODO: ${action.action_id} 的 key_poses 缺失`);
    } else {
      for (const pose of action.key_poses) out.push(` *   - "${pose.pose_name}" @ ${fmt(pose.time)}s`);
    }
    out.push(' * notifies（来自 events）：');
    if (action.events.length === 0) {
      out.push(' *   - TODO: events 缺失');
      addTodo(`TODO: ${action.action_id} 的 events 缺失`);
    } else {
      for (const event of action.events) {
        out.push(` *   - ${event.eventType} "${event.eventName}" @ ${fmt(event.time)}s → ${notifyClassName(cls, event.eventType)}`);
      }
    }
    out.push(' * hitboxes：');
    if (action.hitboxes.length === 0) {
      out.push(' *   - TODO: hitboxes 缺失');
      addTodo(`TODO: ${action.action_id} 的 hitboxes 缺失`);
    } else {
      for (const box of action.hitboxes) {
        const damage = box.damageType === null ? 'damage=?' : `damage=${box.damageType}`;
        out.push(` *   - ${box.shape} ${fmt(box.timeStart)}s~${fmt(box.timeEnd)}s ${damage} bbox=[${box.bbox.join(', ')}]`);
      }
    }
    if (action.cancel_window !== null) {
      const cancel = action.cancel_window;
      out.push(` * cancel_window: ${fmt(cancel.start)}s~${fmt(cancel.end)}s → [${cancel.cancelTo.join(', ')}]`);
    } else {
      out.push(' * cancel_window: TODO: 缺失，未推测');
      addTodo(`TODO: ${action.action_id} 的 cancel_window 缺失`);
    }
    out.push(' * state_machine：');
    if (action.state_machine.length === 0) {
      out.push(' *   - TODO: 未提供状态转换');
      addTodo(`TODO: ${action.action_id} 的 state_machine 缺失`);
    } else {
      for (const transition of action.state_machine) {
        out.push(` *   - ${transition.fromState} → ${transition.toState} condition="${transition.condition}" priority=${transition.priority}`);
      }
    }
    if (action.uncertain) {
      out.push(' * uncertain: true —— 需人工复核');
      addTodo(`TODO: ${action.action_id} 标记 uncertain，需人工复核`);
    }
    out.push(' */');
    out.push('');
  }

  if (states.length > 0) {
    const used = makeIdentPool();
    out.push('UENUM(BlueprintType)');
    out.push(`enum class E${cls}AnimState : uint8`);
    out.push('{');
    const entries = states.map((state) => `${used(pascalAscii(state), 'State')} UMETA(DisplayName = "${escString(state, '"')}")`);
    out.push(`    ${entries.join(',\n    ')}`);
    out.push('};');
    out.push('');
  } else {
    out.push('// TODO: 无 state_machine 数据 —— 未生成状态枚举');
    out.push('');
  }

  out.push(`namespace ${cls}MontagePlan`);
  out.push('{');
  out.push('    struct FMontageSection');
  out.push('    {');
  out.push('        const TCHAR* MontageName;');
  out.push('        const TCHAR* SectionName;');
  out.push('        float StartTime;');
  out.push('    };');
  out.push('');
  out.push('    struct FNotifyPlacement');
  out.push('    {');
  out.push('        const TCHAR* MontageName;');
  out.push('        const TCHAR* NotifyClassName;');
  out.push('        float Time;');
  out.push('    };');
  out.push('');
  out.push('    struct FStateTransition');
  out.push('    {');
  out.push('        const TCHAR* From;');
  out.push('        const TCHAR* To;');
  out.push('        const TCHAR* Condition;');
  out.push('        int32 Priority;');
  out.push('    };');
  out.push('');

  const sectionRows: string[] = [];
  for (const action of ir.actions) {
    for (const pose of action.key_poses) {
      sectionRows.push(`        { TEXT("${escString(action.action_id, '"')}"), TEXT("${escString(pose.pose_name, '"')}"), ${fmt(pose.time)}f },`);
    }
  }
  out.push('    static const FMontageSection Sections[] =');
  out.push('    {');
  out.push(sectionRows.length > 0 ? sectionRows.join('\n') : '        // TODO: 无 key_poses');
  out.push('    };');
  out.push('');

  const notifyRows: string[] = [];
  for (const [eventType, placements] of groups) {
    for (const placement of placements) {
      notifyRows.push(
        `        { TEXT("${escString(placement.actionId, '"')}"), TEXT("${escString(notifyClassName(cls, eventType), '"')}"), ${fmt(placement.time)}f },`,
      );
    }
  }
  out.push('    static const FNotifyPlacement Notifies[] =');
  out.push('    {');
  out.push(notifyRows.length > 0 ? notifyRows.join('\n') : '        // TODO: 无 events');
  out.push('    };');
  out.push('');

  out.push('    static const FStateTransition Transitions[] =');
  out.push('    {');
  out.push(
    transitions.length > 0
      ? transitions
          .map(
            (transition) =>
              `        { TEXT("${escString(transition.from, '"')}"), TEXT("${escString(transition.to, '"')}"), TEXT("${escString(transition.condition, '"')}"), ${transition.priority} },`,
          )
          .join('\n')
      : '        // TODO: 无 state_machine',
  );
  out.push('    };');
  out.push('}');

  return `${out.join('\n')}\n`;
}

function collectNotifyGroups(ir: IrDoc): Map<string, NotifyPlacement[]> {
  const groups = new Map<string, NotifyPlacement[]>();
  for (const action of ir.actions) {
    for (const event of action.events) {
      const list = groups.get(event.eventType);
      const placement: NotifyPlacement = {
        actionId: action.action_id,
        time: event.time,
        eventName: event.eventName,
        eventType: event.eventType,
      };
      if (list === undefined) groups.set(event.eventType, [placement]);
      else list.push(placement);
    }
  }
  return groups;
}

/** IR → Unreal AnimBP：UAnimNotify 骨架 + montage / 状态机说明 */
export function emitUnrealAnimbp(ir: IrDoc, selectedIds?: readonly string[]): CodegenResult {
  const todos: string[] = [];
  const components: string[] = [];
  const assets: string[] = [];

  const addTodo = (msg: string): void => {
    if (!todos.includes(msg)) todos.push(msg);
  };

  const cls = docClassName(ir);
  if (selectedIds !== undefined && selectedIds.length > 0) {
    addTodo('TODO: 选区过滤只作用于 UI 图层；AnimBP 生成忽略 selectedIds');
  }
  if (ir.actions.length === 0) {
    addTodo('TODO: ir.actions 为空 —— 未生成 notify 与状态说明');
  }

  const groups = collectNotifyGroups(ir);
  for (const [eventType] of groups) {
    const className = notifyClassName(cls, eventType);
    if (!components.includes(className)) components.push(className);
  }
  const planNamespace = `${cls}MontagePlan`;
  if (!components.includes(planNamespace)) components.push(planNamespace);

  const files: Array<{ path: string; content: string }> = [];
  files.push({ path: `Anim/${cls}AnimNotifies.h`, content: emitNotifyHeader(ir, cls, groups, addTodo) });
  files.push({ path: `Anim/${cls}AnimMontagePlan.h`, content: emitMontagePlanHeader(ir, cls, groups, addTodo) });

  for (const action of ir.actions) {
    if (action.root_motion) {
      addTodo(`TODO: ${action.action_id} 的 root_motion=true —— montage 需勾选 Enable Root Motion`);
    }
  }

  return { files, assets, components, todos };
}

/** 单 action 的 montage 名称（供外部对齐资源命名） */
export function montageName(action: IrAction): string {
  return `AM_${asciiActionName(action.action_id)}`;
}

function asciiActionName(raw: string): string {
  const pascal = pascalAscii(raw);
  return pascal.length > 0 ? pascal : 'Action';
}
