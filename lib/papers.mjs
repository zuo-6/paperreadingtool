import { mkdir, readdir, readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

import { MAX_FILE, fail, arxivUrl, extractPdf } from './paper-core.mjs';
export { MAX_TEXT, MAX_FILE, fail, checkId, textPages, arxivUrl } from './paper-core.mjs';
import { checkId } from './paper-core.mjs';

export async function downloadArxiv(value) {
  const url = arxivUrl(value);
  let response;
  try { response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(60_000) }); }
  catch { throw fail('Could not download this arXiv paper. Download the PDF yourself and upload it.', 502); }
  if (!response.ok) throw fail(`arXiv returned HTTP ${response.status}. Try uploading the PDF.`, 502);
  if (Number(response.headers.get('content-length')) > MAX_FILE) throw fail('PDFs must be smaller than 24 MB.');
  const chunks = []; let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > MAX_FILE) { await response.body.cancel().catch(() => {}); throw fail('PDFs must be smaller than 24 MB.'); }
    chunks.push(chunk);
  }
  return { bytes: Buffer.concat(chunks), url };
}

export async function pdfPages(bytes) {
  let getDocument;
  try { ({ getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')); }
  catch { throw fail('PDF support is not installed. Run npm.cmd install in the project folder, or paste the paper text.', 503); }
  return extractPdf(bytes, getDocument);
}

export function createStore(directory) {
  const file = id => join(directory, `${checkId(id)}.json`);
  let queue = Promise.resolve();
  const serial = work => { const result = queue.then(work); queue = result.catch(() => {}); return result; };
  const load = async id => {
    try { return JSON.parse(await readFile(file(id), 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') throw fail('Paper not found.', 404); throw error; }
  };
  async function save(paper) {
    await mkdir(directory, { recursive: true });
    const temporary = `${file(paper.id)}.${randomUUID()}.tmp`;
    await writeFile(temporary, JSON.stringify(paper), 'utf8');
    await rename(temporary, file(paper.id));
    return paper;
  }
  return {
    load,
    async list() {
      await mkdir(directory, { recursive: true });
      const papers = [];
      for (const name of await readdir(directory)) {
        if (!/^[a-f0-9-]{36}\.json$/.test(name)) continue;
        const p = await load(name.slice(0, -5));
        papers.push({ id: p.id, title: p.title, createdAt: p.createdAt, pageCount: p.pages.length, sourceType: p.sourceType, hasReport: !!p.report, ...(p.demo ? { demo: true } : {}) });
      }
      return papers.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    create(input, { id } = {}) {
      return serial(async () => {
        if (id) {
          try { return await load(id); }
          catch (error) { if (error.status !== 404) throw error; }
        }
        return save({ ...input, id: id || randomUUID(), createdAt: new Date().toISOString(), report: input.report ?? null, annotations: [], chat: [] });
      });
    },
    update(id, change) { return serial(async () => { const p = await load(id); await change(p); p.updatedAt = new Date().toISOString(); return save(p); }); },
    remove(id) { return serial(async () => { await load(id); await unlink(file(id)); }); }
  };
}
