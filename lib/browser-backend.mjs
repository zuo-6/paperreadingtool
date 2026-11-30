import { createBackend } from './backend.mjs';
import { createBrowserStore } from './browser-store.mjs';
import { arxivUrl, MAX_FILE, fail, extractPdf } from './paper-core.mjs';

export function createBrowserBackend({ store = createBrowserStore(), storage = globalThis.localStorage, fetchImpl = fetch, pdfLoader = () => import('../vendor/pdf.mjs') } = {}) {
  let preferences = {};
  try {
    const parsed = JSON.parse(storage.getItem('paper-lens-static-model') || '{}');
    if (parsed && typeof parsed === 'object') preferences = { baseUrl: typeof parsed.baseUrl === 'string' ? parsed.baseUrl : '', model: typeof parsed.model === 'string' ? parsed.model : '' };
  } catch { /* Preferences are optional. */ }
  // Only allowlisted preferences enter config; keys are never restored from disk.
  const backend = createBackend({
    store, initialConfig: { baseUrl: preferences.baseUrl || 'https://api.openai.com/v1', model: preferences.model || '' },
    saveConfig: async config => {
      try { storage.setItem('paper-lens-static-model', JSON.stringify({ baseUrl: config.baseUrl, model: config.model })); } catch { /* Memory configuration remains usable. */ }
    },
    loadDemo: async () => {
      const response = await fetchImpl(new URL('../demo/spacing-study.pdf', import.meta.url));
      if (!response.ok) throw fail('示例论文暂时无法载入，请重试。', 502);
      return new Uint8Array(await response.arrayBuffer());
    },
    modelFetch: fetchImpl,
    researchFetch: (url, options) => {
      const headers = { ...options.headers }; delete headers['User-Agent'];
      return fetchImpl(url, { ...options, headers });
    },
    decodePdf: value => {
      if (value.length > Math.ceil(MAX_FILE / 3) * 4) throw fail('PDFs must be smaller than 24 MB.');
      try { return Uint8Array.from(atob(value), c => c.charCodeAt(0)); } catch { throw fail('Invalid PDF upload.'); }
    },
    pdfPages: async bytes => {
      const { getDocument, GlobalWorkerOptions } = await pdfLoader();
      GlobalWorkerOptions.workerSrc = new URL('../vendor/pdf.worker.mjs', import.meta.url).href;
      return extractPdf(bytes, getDocument, {
        cMapUrl: new URL('../vendor/cmaps/', import.meta.url).href, cMapPacked: true,
        standardFontDataUrl: new URL('../vendor/standard_fonts/', import.meta.url).href,
        wasmUrl: new URL('../vendor/wasm/', import.meta.url).href,
        useWasm: false, useWorkerFetch: true
      });
    },
    downloadArxiv: async value => {
      const url = arxivUrl(value); let response;
      try { response = await fetchImpl(url, { signal: AbortSignal.timeout(60_000), redirect: 'error' }); }
      catch { throw fail('浏览器无法下载 arXiv PDF：网络或 CORS 限制。请从 arXiv 下载 PDF 后拖入；静态站无法绕过来源站的 CORS。', 502); }
      if (!response.ok) throw fail(`arXiv returned HTTP ${response.status}. Try uploading the PDF.`, 502);
      if (Number(response.headers.get('content-length')) > MAX_FILE) throw fail('PDFs must be smaller than 24 MB.');
      const reader = response.body.getReader(), chunks = []; let size = 0;
      try {
        while (true) { const { value: chunk, done } = await reader.read(); if (done) break; size += chunk.length; if (size > MAX_FILE) { await reader.cancel(); throw fail('PDFs must be smaller than 24 MB.'); } chunks.push(chunk); }
      } finally { reader.releaseLock(); }
      const bytes = new Uint8Array(size); let offset = 0;
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
      return { bytes, url };
    }
  });
  const transient = new Map();
  const ephemeral = key => key === 'paper-lens-job' || key.startsWith('paper-lens-related-job-');
  const uiStorage = {
    getItem(key) { if (ephemeral(key)) return transient.get(key) || null; try { return storage.getItem(`static-${key}`); } catch { return transient.get(key) || null; } },
    setItem(key, value) { transient.set(key, value); if (!ephemeral(key)) try { storage.setItem(`static-${key}`, value); } catch {} },
    removeItem(key) { transient.delete(key); try { storage.removeItem(`static-${key}`); } catch {} }
  };
  return {
    static: true, uiStorage, close: () => backend.close(),
    async request(path, options = {}) {
      const input = options.body || '{}';
      const result = await backend.request(path, options.method || 'GET', async (max = MAX_FILE * 1.4 + 10000) => {
        if (new TextEncoder().encode(input).length > max) throw fail('Request is too large.', 413);
        try { return JSON.parse(input); } catch { throw fail('Invalid JSON request.'); }
      });
      return result.data;
    }
  };
}
