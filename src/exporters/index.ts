/**
 * 导出器注册入口 — 打包时注册全部内置导出器
 */
import { registerExporter } from './base';
import { uguiExporter } from './ugui';
import { cocosExporter } from './cocos';
import { godotExporter } from './godot';
import { webExporter } from './web';
import { flutterExporter } from './flutter';
import { swiftuiExporter } from './swiftui';

export * from './base';
export * from './ugui';
export * from './cocos';
export * from './godot';
export * from './web';
export * from './flutter';
export * from './swiftui';
export * from './assets';

let registered = false;
export function registerBuiltins(): void {
  if (registered) return;
  registered = true;
  registerExporter(uguiExporter);
  registerExporter(cocosExporter);
  registerExporter(godotExporter);
  registerExporter(webExporter);
  registerExporter(flutterExporter);
  registerExporter(swiftuiExporter);
}
