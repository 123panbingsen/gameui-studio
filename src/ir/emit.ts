/**
 * IR → 目标技术栈代码的统一入口
 *
 * 支持：unity_ugui / unity_animator / unreal_umg / unreal_animbp
 * 未实现的目标（web_react / spine）返回空 files + todo，不抛错。
 */

import type { CodegenResult, IrDoc, TargetStack } from './types';
import { emitUnityAnimator, emitUnityUgui } from './emit-unity';
import { emitUnrealAnimbp, emitUnrealUmg } from './emit-unreal';

/** 当前已实现的生成目标 */
export const SUPPORTED_TARGETS: TargetStack[] = ['unity_ugui', 'unity_animator', 'unreal_umg', 'unreal_animbp'];

/**
 * 按目标栈分派到对应生成器。
 *
 * @param ir        规范化后的 IR 文档
 * @param target    目标技术栈
 * @param selectedIds 非空时只生成这些节点及其后代（沿 parent_id 找子树）
 */
export function emitCode(ir: IrDoc, target: TargetStack, selectedIds?: readonly string[]): CodegenResult {
  switch (target) {
    case 'unity_ugui':
      return emitUnityUgui(ir, selectedIds);
    case 'unity_animator':
      return emitUnityAnimator(ir, selectedIds);
    case 'unreal_umg':
      return emitUnrealUmg(ir, selectedIds);
    case 'unreal_animbp':
      return emitUnrealAnimbp(ir, selectedIds);
    default:
      return {
        files: [],
        assets: [],
        components: [],
        todos: [`目标 ${target} 尚未实现`],
      };
  }
}
