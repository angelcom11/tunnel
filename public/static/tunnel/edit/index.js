/* ✏️ 편집 들머리 — app.js는 이것만 부름: openEditor(ctx)
   1) 보기 화면 뜨기(capture.js) 2) 기능 모듈 읽기(plugins.js 목록) 3) 편집 창(core.js) */
import { captureView } from './capture.js';
import { Editor, loadPlugins, TOOLS } from './core.js';
import PLUGINS from './plugins.js';

let loaded = null;
const base = new URL('.', import.meta.url).href;
export async function openEditor(ctx) {
  if (!loaded) loaded = loadPlugins(PLUGINS.map(p => new URL(p, base).href));
  await loaded;
  if (!TOOLS.size) throw new Error('편집 기능을 읽지 못했습니다');
  const doc = captureView(ctx);
  const ed = new Editor(doc);
  ed.pick3d = ctx.pick3dDoc || null;
  await ed.open();
  window.__tunnelEditor = ed;   // 점검·확장용 (열린 편집 창)
  ed.onclose = () => { if (window.__tunnelEditor === ed) window.__tunnelEditor = null; };
  return ed;
}
export { registerTool, registerExporter } from './core.js';
