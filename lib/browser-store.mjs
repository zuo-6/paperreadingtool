import { checkId, fail, newId } from './paper-core.mjs';

export const STORAGE_KEY = 'paper-lens-static-papers-v1';
export function createBrowserStore({ indexedDB = globalThis.indexedDB, storage = globalThis.localStorage, uuid = newId, onFallback = () => {} } = {}) {
  let database, fallback = false, snapshot = [], queue = Promise.resolve();
  const storageError = () => fail('浏览器存储不可用或空间不足，未保存更改。请导出记录、释放空间后重试。', 507);
  const readLocal = () => {
    try { const rows = JSON.parse(storage.getItem(STORAGE_KEY) || '[]'); if (!Array.isArray(rows)) throw Error(); return rows; }
    catch { throw storageError(); }
  };
  const writeLocal = rows => { try { storage.setItem(STORAGE_KEY, JSON.stringify(rows)); } catch { throw storageError(); } };
  const open = new Promise((resolve, reject) => {
    if (!indexedDB) { reject(Error('IndexedDB unavailable')); return; }
    let request;
    try { request = indexedDB.open('paper-lens-static-v1', 1); } catch (error) { reject(error); return; }
    const timer = setTimeout(() => reject(Error('IndexedDB blocked')), 2000);
    request.onupgradeneeded = () => request.result.createObjectStore('papers', { keyPath: 'id' });
    request.onerror = () => { clearTimeout(timer); reject(request.error); };
    request.onblocked = () => { clearTimeout(timer); reject(Error('IndexedDB blocked')); };
    request.onsuccess = () => {
      clearTimeout(timer);
      if (fallback) { request.result.close(); return; }
      database = request.result; database.onversionchange = () => database.close(); resolve();
    };
  }).catch(() => { fallback = true; onFallback(); });

  // Read and mutation happen in one transaction, including read-modify-write notes.
  async function transact(change) {
    await open;
    if (!fallback) {
      try {
        return await new Promise((resolve, reject) => {
          const transaction = database.transaction('papers', change ? 'readwrite' : 'readonly');
          const table = transaction.objectStore('papers');
          const request = table.getAll(); let rows, result, error;
          request.onsuccess = () => {
            try {
              rows = request.result;
              if (change) {
                const before = new Set(rows.map(p => p.id)); result = change(rows);
                for (const paper of rows) { table.put(paper); before.delete(paper.id); }
                for (const id of before) table.delete(id);
              } else result = rows;
            } catch (caught) { error = caught; transaction.abort(); }
          };
          transaction.oncomplete = () => { snapshot = structuredClone(rows); resolve(structuredClone(result)); };
          transaction.onabort = () => reject(error || transaction.error || Error('IndexedDB failed'));
          transaction.onerror = () => {};
        });
      } catch (error) {
        if (error.status) throw error;
        // Keep the last successful snapshot when a browser revokes database access.
        const existing = readLocal(), merged = new Map(existing.map(p => [p.id, p]));
        for (const p of snapshot) merged.set(p.id, p);
        writeLocal([...merged.values()]); fallback = true; database?.close(); onFallback();
      }
    }
    const rows = readLocal(); const result = change ? change(rows) : rows;
    if (change) writeLocal(rows);
    return structuredClone(result);
  }
  // Once fallback has records, retain that mode on future visits; do not split the library.
  const ready = open.then(async () => {
    let saved;
    try { saved = storage?.getItem(STORAGE_KEY); } catch { /* IndexedDB may still work. */ }
    if (saved && !fallback) { fallback = true; database?.close(); onFallback(); }
  });
  const serial = work => { const pending = queue.then(() => ready).then(work); queue = pending.catch(() => {}); return pending; };
  const find = (rows, id) => { checkId(id); const paper = rows.find(p => p.id === id); if (!paper) throw fail('Paper not found.', 404); return paper; };
  return {
    list: () => serial(async () => (await transact()).map(p => ({ id: p.id, title: p.title, createdAt: p.createdAt, pageCount: p.pages.length, sourceType: p.sourceType, hasReport: !!p.report, ...(p.demo ? { demo: true } : {}) })).sort((a, b) => b.createdAt.localeCompare(a.createdAt))),
    load: id => serial(async () => find(await transact(), id)),
    create: (input, { id } = {}) => serial(() => transact(rows => {
      const existing = id && rows.find(p => p.id === id);
      if (existing) return existing;
      const paper = { ...input, id: id || uuid(), createdAt: new Date().toISOString(), report: input.report ?? null, annotations: [], chat: [] };
      rows.push(paper); return paper;
    })),
    update: (id, change) => serial(() => transact(rows => { const paper = find(rows, id); change(paper); paper.updatedAt = new Date().toISOString(); return paper; })),
    remove: id => serial(() => transact(rows => { find(rows, id); rows.splice(rows.findIndex(p => p.id === id), 1); return { deleted: true }; })),
    close: async () => { await ready; database?.close(); }
  };
}
