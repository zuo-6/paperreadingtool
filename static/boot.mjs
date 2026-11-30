import { createBrowserBackend } from '../lib/browser-backend.mjs';
import { createBrowserStore } from '../lib/browser-store.mjs';

const notify = message => {
  const toast = document.querySelector('#toast');
  if (toast) { toast.textContent = message; toast.hidden = false; }
};
// Accessing storage itself can throw in hardened browsers.
let storage;
try { storage = globalThis.localStorage; } catch { storage = { getItem() { throw Error(); }, setItem() { throw Error(); }, removeItem() {} }; }
const store = createBrowserStore({ storage, onFallback: () => notify('IndexedDB 不可用，已降级为 localStorage（容量有限）；请定期导出完整记录。') });
window.PaperLensBackend = createBrowserBackend({ store, storage });
window.addEventListener('pagehide', () => window.PaperLensBackend.close());
if (document.querySelector('#settingsForm')) {
  document.querySelector('#settingsDialog .field-help').textContent = '密钥仅放当前页面内存，刷新即清除，不会写入浏览器存储。论文将直发所填端点；提供商须允许本站 CORS。无需密钥也可导出阅读提示词、导入指南 JSON。';
  document.querySelector('#apiKey').placeholder = '仅当前页面有效';
  document.querySelector('.rail-footer').textContent = '论文与笔记保存在此浏览器';
  document.querySelector('[data-import-panel="arxiv"] .field-help').textContent = '浏览器下载取决于 arXiv 的 CORS；如被阻止，请下载 PDF 后上传。';
  await import('../public/app.js');
} else {
  await import('../public/related.js');
}
