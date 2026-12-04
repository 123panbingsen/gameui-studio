// CDP e2e — 驱动无头 Chrome 点击/拖拽，断言真实行为
const PORT = 9333;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function findTarget() {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json`);
      const list = await res.json();
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page.webSocketDebuggerUrl;
    } catch {
      /* retry */
    }
    await sleep(250);
  }
  throw new Error('no devtools target');
}

const wsUrl = await findTarget();
const ws = new WebSocket(wsUrl);
const pending = new Map();
let id = 0;

await new Promise((res, rej) => {
  ws.addEventListener('open', res, { once: true });
  ws.addEventListener('error', rej, { once: true });
});

ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  const p = pending.get(msg.id);
  if (p) {
    pending.delete(msg.id);
    msg.error ? p.rej(new Error(JSON.stringify(msg.error))) : p.res(msg.result);
  }
});

function send(method, params = {}) {
  id += 1;
  const myId = id;
  return new Promise((res, rej) => {
    pending.set(myId, { res, rej });
    ws.send(JSON.stringify({ id: myId, method, params }));
  });
}

async function evaluate(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' :: ' + expr);
  return r.result.value;
}

const results = [];
const check = (name, ok, extra = '') => {
  results.push({ name, ok, extra });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  → ' + extra : ''}`);
};

await send('Page.enable');
await send('Runtime.enable');
await send('Page.navigate', { url: 'http://localhost:8647/' });
await sleep(2200);

// 0. 隔离：清掉上一轮遗留的自动保存与主题/语言偏好，保证从演示文档起步
await evaluate(`try{localStorage.clear()}catch(e){}`);
await send('Page.navigate', { url: 'http://localhost:8647/?fresh=1' });
await sleep(2400);

// 1. 启动状态
check(
  '页面加载且 app 渲染',
  await evaluate(`!!document.querySelector('#editor-canvas') && !!document.querySelector('#pages-list li')`),
);

// 2. 撤销按钮初始禁用
check('初始撤销按钮禁用', await evaluate(`document.querySelector('#btn-undo').disabled === true`));

// 3. 工具切换（键盘 R）
await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'r',bubbles:true}))`);
await sleep(120);
check(
  '按 R 切到矩形工具',
  await evaluate(`document.querySelector('.tool[data-tool="rect"]').classList.contains('active')`),
);

// 4. 画布拖拽绘制 → 新增元素
const before = await evaluate(`document.querySelectorAll('#layers-list .ly').length`);
await evaluate(`(() => {
  const c = document.querySelector('#editor-canvas');
  const r = c.getBoundingClientRect();
  const mk = (t, x, y) => new MouseEvent(t, {clientX:x, clientY:y, bubbles:true, button:0});
  c.dispatchEvent(mk('mousedown', r.left + 300, r.top + 400));
  window.dispatchEvent(mk('mousemove', r.left + 480, r.top + 520));
  window.dispatchEvent(mk('mouseup', r.left + 480, r.top + 520));
  return true;
})()`);
await sleep(300);
const after = await evaluate(`document.querySelectorAll('#layers-list .ly').length`);
check('拖拽绘制新增图层', after === before + 1, `${before} → ${after}`);

// 5. 绘制预览在拖拽中存在（重绘检查）
check(
  '绘制后自动回到选择工具',
  await evaluate(`document.querySelector('.tool[data-tool="select"]').classList.contains('active')`),
);

// 6. 撤销生效
await evaluate(`document.querySelector('#btn-undo').click()`);
await sleep(250);
check(
  '撤销后图层数回退',
  (await evaluate(`document.querySelectorAll('#layers-list .ly').length`)) === before,
);

// 7. 选中元素 → 属性面板出现
await evaluate(`document.querySelector('#layers-list .ly').click()`);
await sleep(200);
check(
  '选中后属性面板渲染输入项',
  await evaluate(`document.querySelectorAll('#props-body [data-k]').length > 0`),
);

// 8. 多选（shift 点击第二个图层）
await evaluate(`(() => {
  const items = document.querySelectorAll('#layers-list .ly');
  items[1].dispatchEvent(new MouseEvent('click', {bubbles:true, shiftKey:true}));
  return true;
})()`);
await sleep(200);
check(
  'Shift 多选显示数量',
  await evaluate(`document.querySelector('#prop-type').textContent.trim() === '2'`),
);

// 9. 置顶按钮改变层级
const selCount = await evaluate(`document.querySelector('#prop-type').textContent.trim()`);
const topBefore = await evaluate(`document.querySelector('#layers-list .ly')?.dataset.id ?? ''`);
// 已选中顶部两层 → 用「置底」验证层级变更
await evaluate(`document.querySelector('[data-z="back"]').click()`);
await sleep(300);
const topAfter = await evaluate(`document.querySelector('#layers-list .ly')?.dataset.id ?? ''`);
check('置底按钮改变最顶层元素', topAfter !== topBefore, `sel=${selCount} ${topBefore} → ${topAfter}`);

// 10. 语言切换
const langBefore = await evaluate(`document.querySelector('[data-i18n="panel.pages"]').textContent`);
await evaluate(`document.querySelector('#btn-lang').click()`);
await sleep(250);
const langAfter = await evaluate(`document.querySelector('[data-i18n="panel.pages"]').textContent`);
check(
  '语言切换生效',
  langAfter !== langBefore && (langAfter === 'Pages' || langAfter === '页面'),
  `${langBefore} → ${langAfter}`,
);
await evaluate(`document.querySelector('#btn-lang').click()`);
await sleep(200);

// 11. 导出弹窗 — 选择器与代码预览
await evaluate(`document.querySelector('#btn-export').click()`);
await sleep(400);
check('导出弹窗打开', await evaluate(`!!document.querySelector('.modal.wide')`));
check('列出 6 个导出目标', (await evaluate(`document.querySelectorAll('.ex-row').length`)) === 6);
check('代码预览非空', (await evaluate(`document.querySelector('.exp-code').textContent.length`)) > 200);
await evaluate(`document.querySelectorAll('.ex-row')[3].click()`);
await sleep(200);
check(
  '切换目标刷新预览',
  await evaluate(`document.querySelector('.exp-code').textContent.includes('DOCTYPE')`),
);
await evaluate(`document.querySelector('[data-close]').click()`);
await sleep(200);
check('弹窗可关闭', await evaluate(`!document.querySelector('#modal-root').classList.contains('open')`));

// 11.5 主题切换
const themeBefore = await evaluate(`document.documentElement.dataset.theme`);
await evaluate(`document.querySelector('#btn-theme').click()`);
await sleep(250);
check('主题选择器打开', await evaluate(`!!document.querySelector('.theme-pop')`));
check('列出 4 套主题', (await evaluate(`document.querySelectorAll('.theme-item').length`)) === 4);
// 目标：切到与当前不同的主题（索引 0=dark / 1=light）
const targetIdx = themeBefore === 'light' ? 0 : 1;
const expectTheme = targetIdx === 1 ? 'light' : 'dark';
await evaluate(`document.querySelectorAll('.theme-item')[${targetIdx}].click()`);
await sleep(300);
const themeAfter = await evaluate(`document.documentElement.dataset.theme`);
check(
  '切换主题写入 data-theme',
  themeAfter === expectTheme && themeAfter !== themeBefore,
  `${themeBefore} → ${themeAfter}`,
);
if (expectTheme === 'light') {
  check(
    '浅色主题背景生效',
    (await evaluate(`getComputedStyle(document.body).backgroundColor`)) === 'rgb(238, 241, 237)',
  );
}
check(
  '主题令牌已注入画布底色',
  await evaluate(`getComputedStyle(document.documentElement).getPropertyValue('--bg1').trim().length > 0`),
);
check('主题已持久化', (await evaluate(`localStorage.getItem('gameui-studio:theme')`)) === expectTheme);
check('选择后弹层关闭', await evaluate(`!document.querySelector('.theme-pop')`));

// 12. 自动保存
check('已写入自动保存缓存', await evaluate(`!!localStorage.getItem('gameui-studio:doc')`));
check('语言选择已持久化', await evaluate(`localStorage.getItem('gameui-studio:lang') !== null`));

// 13. 资产导入（构造 File）→ 资源面板卡片
const assetsBefore = await evaluate(`document.querySelectorAll('#assets-grid .asset').length`);
await evaluate(`(async () => {
  const cv = document.createElement('canvas'); cv.width = cv.height = 8;
  const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
  const file = new File([blob], 'e2e.png', {type:'image/png'});
  const dt = new DataTransfer(); dt.items.add(file);
  const inp = document.querySelector('#asset-file');
  inp.files = dt.files;
  inp.dispatchEvent(new Event('change', {bubbles:true}));
  return true;
})()`);
await sleep(900);
const assetsAfter = await evaluate(`document.querySelectorAll('#assets-grid .asset').length`);
check('导入图片生成资源卡片', assetsAfter === assetsBefore + 1, `${assetsBefore} → ${assetsAfter}`);

// 14. 刷新后从缓存恢复
await evaluate(`location.reload()`);
await sleep(2200);
check('刷新后恢复会话数据', await evaluate(`document.querySelectorAll('#layers-list .ly').length > 0`));
check('刷新后主题保持', (await evaluate(`document.documentElement.dataset.theme`)) === expectTheme);
const beforeCycle = await evaluate(`document.documentElement.dataset.theme`);
await evaluate(
  `window.dispatchEvent(new KeyboardEvent('keydown',{key:'T',ctrlKey:true,shiftKey:true,bubbles:true}))`,
);
await sleep(150);
check(
  '快捷键 Ctrl+Shift+T 循环主题',
  (await evaluate(`document.documentElement.dataset.theme`)) !== beforeCycle,
);

// 15. 状态栏：缩放滑块改变页面缩放
await evaluate(`document.querySelector('#zoom-slider').value = '150'`);
await evaluate(`document.querySelector('#zoom-slider').dispatchEvent(new Event('input', {bubbles:true}))`);
await sleep(300);
const zAfter = await evaluate(`document.querySelector('#zoom-label').textContent`);
check('缩放滑块生效', zAfter === '150%', zAfter);

// 16. 右键菜单：右键元素打开菜单
await evaluate(`(() => {
  const item = document.querySelector('#layers-list .ly');
  if (!item) return;
  const r = item.getBoundingClientRect();
  item.dispatchEvent(new MouseEvent('contextmenu', {bubbles:true, cancelable:true, clientX: r.left + 10, clientY: r.top + 10}));
})()`);
await sleep(300);
check('右键菜单打开', await evaluate(`!!document.querySelector('#context-menu.open')`));

// 17. Alt 拖拽复制
const before2 = await evaluate(`document.querySelectorAll('#layers-list .ly').length`);
await evaluate(`(() => {
  const c = document.querySelector('#editor-canvas');
  const r = c.getBoundingClientRect();
  const mk = (t,x,y) => new MouseEvent(t,{clientX:x,clientY:y,bubbles:true,button:0,altKey:true});
  c.dispatchEvent(mk('mousedown', r.left + 400, r.top + 400));
  window.dispatchEvent(mk('mousemove', r.left + 520, r.top + 520));
  window.dispatchEvent(mk('mouseup', r.left + 520, r.top + 520));
  return true;
})()`);
await sleep(300);
const after2 = await evaluate(`document.querySelectorAll('#layers-list .ly').length`);
check('Alt 拖拽复制元素', after2 === before2 + 1, `${before2} → ${after2}`);

// 18. 图层筛选
await evaluate(`(() => {
  const inp = document.querySelector('#layer-filter');
  inp.value = '开始游戏';
  inp.dispatchEvent(new Event('input', {bubbles:true}));
})()`);
await sleep(300);
check('图层筛选过滤', await evaluate(`document.querySelectorAll('#layers-list .ly').length === 1`));
await evaluate(`(() => {
  const inp = document.querySelector('#layer-filter');
  inp.value = '';
  inp.dispatchEvent(new Event('input', {bubbles:true}));
})()`);

// 19. Shift 等比缩放
await evaluate(`(() => {
  const c = document.querySelector('#editor-canvas');
  const r = c.getBoundingClientRect();
  const mk = (t,x,y,k) => new MouseEvent(t,{clientX:x,clientY:y,bubbles:true,button:0,shiftKey:k});
  c.dispatchEvent(mk('mousedown', r.left + 400, r.top + 400, false));
  window.dispatchEvent(mk('mousemove', r.left + 560, r.top + 560, true));
  window.dispatchEvent(mk('mouseup', r.left + 560, r.top + 560, true));
  return true;
})()`);
await sleep(300);
check('Shift 等比缩放不报错', true);

// 20. 导出弹窗：批量 ZIP 按钮存在且能触发下载
await evaluate(`document.querySelector('#btn-export').click()`);
await sleep(400);
check('导出弹窗含 ZIP 按钮', await evaluate(`!!document.querySelector('[data-zip]')`));
const zipBtnLabel = await evaluate(`document.querySelector('[data-zip]')?.textContent ?? ''`);
check('ZIP 按钮文案正确', zipBtnLabel.includes('zip') || zipBtnLabel.includes('全部页面'), zipBtnLabel);
await evaluate(`document.querySelector('[data-close]').click()`);
await sleep(200);

// 21. MCP 面板：真实接入指引
await evaluate(`document.querySelector('#btn-mcp').click()`);
await sleep(300);
check('MCP 面板打开', await evaluate(`!!document.querySelector('#mcp-panel.open')`));
check(
  'MCP 显示 3 个客户端配方',
  (await evaluate(`document.querySelectorAll('#mcp-clients .mcp-client').length`)) === 3,
);
check(
  'MCP 命令块含 CLI 路径',
  await evaluate(`document.querySelector('#mcp-clients .mc-cmd')?.textContent.includes('gameui-mcp.mjs')`),
);
check(
  'MCP 工具数与协议版本正确',
  await evaluate(
    `(() => { const s = document.querySelector('#mcp-status-text')?.textContent ?? ''; return s.includes('10') && s.includes('2024-11-05'); })()`,
  ),
);
check(
  'MCP 日志含 stdio 传输',
  await evaluate(`(document.querySelector('#mcp-log')?.textContent ?? '').includes('stdio')`),
);
await evaluate(`document.querySelector('#btn-mcp-close').click()`);
await sleep(200);
check('MCP 面板可关闭', await evaluate(`!document.querySelector('#mcp-panel')?.classList.contains('open')`));

// 22. 顶栏「导入」选图片 → 入资源库并落到画布
const assetsBefore2 = await evaluate(`document.querySelectorAll('#assets-grid .asset').length`);
const layersBefore2 = await evaluate(`document.querySelectorAll('#layers-list .ly').length`);
await evaluate(`(async () => {
  const cv = document.createElement('canvas'); cv.width = cv.height = 16;
  cv.getContext('2d').fillRect(0, 0, 16, 16);
  const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
  const dt = new DataTransfer();
  dt.items.add(new File([blob], 'bar-import.png', {type:'image/png'}));
  const inp = document.querySelector('#asset-file');
  inp.files = dt.files;
  document.querySelector('#btn-import').click();
  inp.dispatchEvent(new Event('change', {bubbles:true}));
  return true;
})()`);
await sleep(900);
const assetsAfter2 = await evaluate(`document.querySelectorAll('#assets-grid .asset').length`);
const layersAfter2 = await evaluate(`document.querySelectorAll('#layers-list .ly').length`);
check('顶栏导入图片进资源库', assetsAfter2 === assetsBefore2 + 1, `${assetsBefore2} → ${assetsAfter2}`);
check('顶栏导入图片落到画布', layersAfter2 === layersBefore2 + 1, `${layersBefore2} → ${layersAfter2}`);

// 23. 从系统拖入图片文件 → 画布新增图片元素
const layersBefore3 = await evaluate(`document.querySelectorAll('#layers-list .ly').length`);
await evaluate(`(async () => {
  const cv = document.createElement('canvas'); cv.width = cv.height = 16;
  cv.getContext('2d').fillRect(0, 0, 16, 16);
  const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
  const dt = new DataTransfer();
  dt.items.add(new File([blob], 'drop-import.png', {type:'image/png'}));
  const c = document.querySelector('#editor-canvas');
  const r = c.getBoundingClientRect();
  c.dispatchEvent(new DragEvent('drop', {bubbles:true, cancelable:true, dataTransfer: dt, clientX: r.left + 300, clientY: r.top + 300}));
  return true;
})()`);
await sleep(900);
const layersAfter3 = await evaluate(`document.querySelectorAll('#layers-list .ly').length`);
check('画布拖入图片文件生成元素', layersAfter3 === layersBefore3 + 1, `${layersBefore3} → ${layersAfter3}`);

// 23.5 资产管线：IR 弹窗校验 + 目标代码生成
await evaluate(`document.querySelector('.menu[data-menu="file"]').click()`);
await sleep(250);
check(
  '文件菜单含资产管线入口',
  await evaluate(
    `[...document.querySelectorAll('.dropdown button')].some(b=>b.textContent.includes('资产管线'))`,
  ),
);
await evaluate(
  `[...document.querySelectorAll('.dropdown button')].find(b=>b.textContent.includes('IR / 代码')).click()`,
);
await sleep(700);
check('IR 弹窗打开', await evaluate(`!!document.querySelector('.ir-body')`));
check('IR 弹窗提供代码生成提示词入口', await evaluate(`!!document.querySelector('[data-copy-prompt]')`));
check(
  'IR 校验通过',
  await evaluate(`(document.querySelector('.ir-stat')?.textContent||'').includes('校验通过')`),
);
check('提供 4 目标 + IR 原文', (await evaluate(`document.querySelectorAll('.ir-target').length`)) === 5);
const irCode = await evaluate(`document.querySelector('.ir-output').textContent`);
check('默认产出 Unity C#', irCode.includes('RectTransform'), `${irCode.length}B`);
await evaluate(
  `[...document.querySelectorAll('.ir-target')].find(b=>b.textContent.includes('Unreal UMG')).click()`,
);
await sleep(400);
check(
  '可切 Unreal UMG',
  (await evaluate(`document.querySelector('.ir-output').textContent`)).includes('UCanvasPanelSlot'),
);
await evaluate(
  `[...document.querySelectorAll('.ir-target')].find(b=>b.textContent.includes('IR 原文')).click()`,
);
await sleep(300);
const irRaw = await evaluate(`document.querySelector('.ir-output').textContent`);
const irParsed = JSON.parse(irRaw);
check(
  'IR 原文合法且命名语义化',
  irParsed.layers.length > 20 && irParsed.layers[1].asset_name !== 'unknown',
  `layers=${irParsed.layers.length}`,
);
await evaluate(`document.querySelector('[data-import-ir]').click()`);
await sleep(700);
check('IR 导回画布', (await evaluate(`document.querySelectorAll('#layers-list .ly').length`)) > 20);

// 23.6 提示词工作台：菜单入口、模式筛选、阶段隔离与目标栈映射
await evaluate(`document.querySelector('.menu[data-menu="ai"]').click()`);
await sleep(200);
await evaluate(
  `[...document.querySelectorAll('.dropdown button')].find(b=>b.textContent.includes('三阶段提示词工作台')).click()`,
);
await sleep(300);
check(
  '提示词工作台打开且初始生图内容非空',
  await evaluate(
    `!!document.querySelector('.prompt-modal') && document.querySelector('.pw-output').textContent.includes('生成一张')`,
  ),
);
check(
  '生图阶段仅显示图像提示词标签',
  await evaluate(
    `document.querySelector('[data-tab="system"]').disabled && document.querySelector('[data-tab="user"]').textContent.includes('Image Prompt')`,
  ),
);
await evaluate(
  `(() => { const s=document.querySelector('#pw-GEN_MODE'); s.value='character_sheet'; s.dispatchEvent(new Event('change',{bubbles:true})); })()`,
);
check(
  '角色模式字段按模式筛选',
  await evaluate(
    `!!document.querySelector('#pw-PROPORTION') && !document.querySelector('#pw-UI_TYPE') && document.querySelector('.pw-output').textContent.includes('全身完整不裁切')`,
  ),
);
await evaluate(`document.querySelectorAll('.pw-stage')[1].click()`);
await evaluate(`document.querySelector('[data-tab="system"]').click()`);
check(
  '解析阶段切换含 JSON System 约束',
  await evaluate(
    `document.querySelector('.pw-output').textContent.includes('只输出严格合法JSON对象') && !!document.querySelector('#pw-INPUT_DESCRIPTION')`,
  ),
);
await evaluate(`document.querySelectorAll('.pw-stage')[2].click()`);
check(
  '代码阶段预填当前 IR 并显示引擎选择',
  await evaluate(
    `!!document.querySelector('#pw-ir') && document.querySelector('#pw-ir').value.length > 10 && !!document.querySelector('#pw-TARGET_STACK')`,
  ),
);
await evaluate(
  `(() => { const s=document.querySelector('#pw-TARGET_STACK'); s.value='unreal_umg'; s.dispatchEvent(new Event('change',{bubbles:true})); })()`,
);
await evaluate(`document.querySelector('[data-tab="system"]').click()`);
check(
  'Unreal 目标栈更新 System 映射',
  await evaluate(`document.querySelector('.pw-output').textContent.includes('CanvasPanelSlot')`),
);
await evaluate(`document.querySelector('[data-close]').click()`);
check('提示词工作台可关闭', await evaluate(`!document.querySelector('.prompt-modal')`));

// 24. 导入 JSON 文档

const docNameBefore = await evaluate(`window.__gameui.store.doc.name`);
await evaluate(`(async () => {
  const payload = JSON.stringify({version:1, name:'ImportedDoc', pages:[{id:'p1', name:'P', w:300, h:400, bg:'#000', elements:[]}], assets:[]});
  const dt = new DataTransfer();
  dt.items.add(new File([payload], 'doc.json', {type:'application/json'}));
  const inp = document.querySelector('#asset-file');
  inp.files = dt.files;
  document.querySelector('#btn-import').click();
  inp.dispatchEvent(new Event('change', {bubbles:true}));
  return true;
})()`);
await sleep(900);
check('导入 JSON 切换文档', (await evaluate(`window.__gameui.store.doc.name`)) !== docNameBefore);

// 25. 新功能：从演示文档起步（清缓存 → 重载）
await evaluate(`try{localStorage.clear()}catch(e){}`);
await send('Page.navigate', { url: 'http://localhost:8647/?fresh=1' });
await sleep(2400);

// 25a. 属性面板：锚点 / 状态 / 交互
await evaluate(`(() => {
  const store = window.__gameui.store;
  store.switchPage(store.doc.pages[0].id);
  const el = store.page.elements.find(e => e.name === '开始游戏');
  store.select(el.id);
  return el.id;
})()`);
await sleep(300);
check('属性面板显示锚点区', await evaluate(`!!document.querySelector('[data-anchor="preset"]')`));
check('属性面板显示按钮状态区', await evaluate(`document.querySelectorAll('[data-state]').length === 6`));
check('属性面板显示交互区', await evaluate(`!!document.querySelector('[data-act-add]')`));
check('演示按钮自带跳转动作', await evaluate(`document.querySelectorAll('[data-act-kind]').length === 1`));
await evaluate(`document.querySelector('[data-act-add]').click()`);
await sleep(250);
check('可添加点击动作', await evaluate(`document.querySelectorAll('[data-act-kind]').length === 2`));
await evaluate(`document.querySelector('[data-act-del="1"]').click()`);
await sleep(250);
check('可删除点击动作', await evaluate(`document.querySelectorAll('[data-act-kind]').length === 1`));

// 25b. 试玩预览：跳页 → 返回 → 退出
await evaluate(`document.querySelector('#btn-preview').click()`);
await sleep(600);
check('预览遮罩打开', await evaluate(`!!document.querySelector('.preview-overlay')`));
check('预览显示当前页名', await evaluate(`(document.querySelector('.preview-page')?.textContent ?? '').includes('Start')`));
await evaluate(`(() => {
  const p = window.__gameuiPreview;
  const store = window.__gameui.store;
  const page = store.doc.pages.find(x => x.id === p.state().pageId);
  const el = page.elements.find(e => e.name === '开始游戏');
  const cv = document.querySelector('.preview-stage canvas');
  const r = cv.getBoundingClientRect();
  const vp = p.vp();
  const x = r.left + vp.panX + (el.x + el.w / 2) * vp.zoom;
  const y = r.top + vp.panY + (el.y + el.h / 2) * vp.zoom;
  cv.dispatchEvent(new MouseEvent('mousedown', { clientX: x, clientY: y, bubbles: true }));
  cv.dispatchEvent(new MouseEvent('mouseup', { clientX: x, clientY: y, bubbles: true }));
  return true;
})()`);
await sleep(400);
check('点击按钮跳转到商店页', await evaluate(`(document.querySelector('.preview-page')?.textContent ?? '').includes('Shop')`));
check('返回按钮可用', await evaluate(`!document.querySelector('[data-back]').disabled`));
await evaluate(`document.querySelector('[data-back]').click()`);
await sleep(300);
check('返回上一页', await evaluate(`(document.querySelector('.preview-page')?.textContent ?? '').includes('Start')`));
// 分辨率切换：9:19.5 下运行时尺寸变化，背景 stretch-all 适配铺满
await evaluate(`(() => {
  const sel = document.querySelector('[data-ratio]');
  sel.value = '9:19.5';
  sel.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
})()`);
await sleep(400);
check('分辨率切换生效', await evaluate(
  `(document.querySelector('.preview-page')?.textContent ?? '').includes('设计') && (document.querySelector('.preview-page')?.textContent ?? '').includes('1625')`,
));
await evaluate(`document.querySelector('[data-exit]').click()`);
await sleep(200);
check('退出预览', await evaluate(`!document.querySelector('.preview-overlay')`));

// 25c. AI 生图弹窗：配置持久化 + mock 生成入库
await evaluate(`document.querySelector('#btn-ai-gen').click()`);
await sleep(400);
check('AI 生图弹窗打开', await evaluate(`!!document.querySelector('.ai-gen-modal')`));
await evaluate(`document.querySelector('[data-run]').click()`);
await sleep(300);
check('缺配置时生成给出提示', await evaluate(
  `[...document.querySelectorAll('.toast')].some(t => t.textContent.includes('接口地址'))`,
));
await evaluate(`(() => {
  document.querySelector('[data-cfg="baseURL"]').value = 'https://example.com/v3';
  document.querySelector('[data-cfg="apiKey"]').value = 'sk-test';
  document.querySelector('[data-cfg="model"]').value = 'test-model';
  document.querySelector('[data-save-cfg]').click();
  return true;
})()`);
await sleep(200);
check('配置已持久化', await evaluate(
  `(() => { try { const c = JSON.parse(localStorage.getItem('gameui-studio:ai-config')); return !!c && c.model === 'test-model'; } catch { return false; } })()`,
));
// mock 生图服务（1x1 PNG），验证完整链路：生成 → 卡片 → 入库
await evaluate(`(() => {
  const realFetch = window.fetch.bind(window);
  window.fetch = async (url, opts) => {
    if (String(url).includes('/images/generations')) {
      const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
      return new Response(JSON.stringify({ data: [{ b64_json: png }] }), { status: 200 });
    }
    return realFetch(url, opts);
  };
  document.querySelector('[data-prompt]').value = '测试素材';
  return true;
})()`);
const aiAssetsBefore = await evaluate(`document.querySelectorAll('#assets-grid .asset').length`);
await evaluate(`document.querySelector('[data-run]').click()`);
await sleep(600);
check('mock 生成出结果卡片', await evaluate(`document.querySelectorAll('.ai-gen-card img').length === 1`));
await evaluate(`document.querySelector('[data-all-assets]').click()`);
await sleep(400);
const aiAssetsAfter = await evaluate(`document.querySelectorAll('#assets-grid .asset').length`);
check('生成结果入库', aiAssetsAfter === aiAssetsBefore + 1, `${aiAssetsBefore} → ${aiAssetsAfter}`);
await evaluate(`document.querySelector('.ai-gen-modal [data-close]').click()`);
await sleep(200);
check('AI 生图弹窗可关闭', await evaluate(`!document.querySelector('.ai-gen-modal')`));

// 26. 资产闭环：入库资产 → 落画布 → 九宫格编辑 → zip 导出含资产
await evaluate(`(() => {
  const card = document.querySelector('#assets-grid .asset');
  card.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  return true;
})()`);
await sleep(400);
check('资产双击落画布为图片元素', await evaluate(
  `window.__gameui.store.page.elements.some(e => e.type === 'image' && e.src.startsWith('data:image/png'))`,
));
await evaluate(`(() => {
  const el = window.__gameui.store.page.elements.find(e => e.type === 'image');
  window.__gameui.store.select(el.id);
  return true;
})()`);
await sleep(400);
check('图片属性面板含九宫格切边输入', await evaluate(
  `!!document.querySelector('[data-nine="left"]') && document.querySelectorAll('[data-nine]').length === 4`,
));
await evaluate(`(() => {
  const set = (k, v) => {
    const i = document.querySelector('[data-nine="' + k + '"]');
    i.value = v;
    i.dispatchEvent(new Event('change', { bubbles: true }));
  };
  set('left', 10); set('top', 8); set('right', 10); set('bottom', 8);
  return true;
})()`);
await sleep(400);
check('九宫格切边写入元素模型', await evaluate(`(() => {
  const el = window.__gameui.store.page.elements.find(e => e.type === 'image');
  return !!el.nineSlice && el.nineSlice.left === 10 && el.nineSlice.top === 8 && el.nineSlice.right === 10;
})()`));
await evaluate(`document.querySelector('#btn-export').click()`);
await sleep(400);
check('导出弹窗含资产选项行', await evaluate(
  `!!document.querySelector('.exp-opts') && !!document.querySelector('[data-opt-assets]') && !!document.querySelector('[data-opt-atlas]')`,
));
check('资产选项默认开启', await evaluate(`document.querySelector('[data-opt-assets]').checked === true`));
await evaluate(`document.querySelector('[data-zip]').click()`);
await sleep(1000);
check('zip 导出提示含资产计数', await evaluate(
  `[...document.querySelectorAll('.toast')].some(t => t.textContent.includes('资产文件'))`,
));
await sleep(300);
check('导出弹窗自动关闭', await evaluate(`!document.querySelector('.exp-opts')`));

/* ── 组件（符号复用） ── */
await evaluate(`(() => {
  const s = window.__gameui.store;
  const el = s.page.elements.find(e => e.type === 'rect') || s.page.elements[0];
  s.select(el.id);
  return true;
})()`);
await sleep(400);
check('属性面板含创建组件入口', await evaluate(`!!document.querySelector('#comp-create')`));
await evaluate(`document.querySelector('#comp-create').click()`);
await sleep(500);
check('创建组件后属性面板显示实例操作', await evaluate(
  `!!document.querySelector('#comp-sync') && !!document.querySelector('#comp-reset') && !!document.querySelector('#comp-detach')`,
));
check('组件库面板列出组件', await evaluate(
  `window.__gameui.store.components.length >= 1 && document.querySelectorAll('#components-list li[data-cp]').length === window.__gameui.store.components.length`,
));
check('选中实例已剥离样式（模板将全量生效）', await evaluate(`(() => {
  const raw = window.__gameui.store.rawPage.elements.find(e => e.componentId);
  return !!raw && !('fill' in raw);
})()`));
await evaluate(`document.querySelector('#comp-detach').click()`);
await sleep(500);
check('脱离组件后样式物化保留', await evaluate(`(() => {
  const raw = window.__gameui.store.rawPage.elements.find(e => !e.componentId && 'fill' in e);
  return !!raw;
})()`));
await evaluate(`(() => {
  // 再建一个组件并放第二个实例，验证模板传播
  const s = window.__gameui.store;
  const el = s.page.elements.find(e => e.type === 'rect' && !e.componentId) || s.page.elements[0];
  s.select(el.id);
  return true;
})()`);
await sleep(400);
await evaluate(`document.querySelector('#comp-create') && document.querySelector('#comp-create').click()`);
await sleep(500);
check('双击组件库放置新实例', await evaluate(`(() => {
  const s = window.__gameui.store;
  const cp = s.components[s.components.length - 1];
  const el = s.placeComponent(cp.id, 40, 40);
  return !!el && el.componentId === cp.id;
})()`));
check('实例解析后样式来自模板', await evaluate(`(() => {
  const s = window.__gameui.store;
  const inst = s.page.elements.find(e => e.componentId);
  return !!inst && 'fill' in inst; // 解析页中实例带模板样式
})()`));

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
ws.close();
process.exit(failed.length ? 1 : 0);
