export const MAX_TEXT = 600_000;
export const MAX_FILE = 24 * 1024 * 1024;
export function pdfBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(binary);
}
export function fail(message, status = 400) { return Object.assign(new Error(message), { status }); }
export function newId() {
  if (globalThis.crypto.randomUUID) return globalThis.crypto.randomUUID();
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = bytes[6] & 15 | 64; bytes[8] = bytes[8] & 63 | 128;
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
export function checkId(id) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw fail('Invalid paper ID.');
  return id;
}
export function textPages(text) {
  if (typeof text !== 'string' || text.trim().length < 100) throw fail('Paste at least 100 characters of paper text.');
  if (text.length > MAX_TEXT) throw fail('This paper exceeds the 600,000-character limit. Import a shorter document.');
  const blocks = text.replace(/\r/g, '').split('\f');
  if (blocks.length > 1) return blocks.map((text, i) => ({ number: i + 1, text: text.trim() }));
  const pages = [];
  // These are explicitly labelled text blocks, never original paper pages.
  for (let offset = 0; offset < text.length; offset += 8000) pages.push({ number: pages.length + 1, text: text.slice(offset, offset + 8000).trim() });
  return pages;
}

export function arxivUrl(value) {
  let input = String(value || '').trim();
  if (/^(\d{4}\.\d{4,5}(v\d+)?|[a-z-]+(\.[A-Z]{2})?\/\d{7}(v\d+)?)$/.test(input)) input = `https://arxiv.org/abs/${input}`;
  let url;
  try { url = new URL(input); } catch { throw fail('Enter an arXiv ID or an arxiv.org paper URL.'); }
  if (url.protocol !== 'https:' || url.hostname !== 'arxiv.org' || url.port || url.username || url.password) throw fail('Only https://arxiv.org paper links are supported. Upload other PDFs directly.');
  const id = url.pathname.replace(/^\/(abs|pdf)\//, '').replace(/\.pdf$/, '');
  if (!/^(\d{4}\.\d{4,5}(v\d+)?|[a-z-]+(\.[A-Z]{2})?\/\d{7}(v\d+)?)$/.test(id)) throw fail('The arXiv paper ID is not valid.');
  return `https://arxiv.org/pdf/${id}`;
}

export async function extractPdf(bytes, getDocument, resources = {}) {
  if (bytes.length > MAX_FILE) throw fail('PDFs must be smaller than 24 MB.');
  if (!new TextDecoder('latin1').decode(bytes.subarray(0, 1024)).includes('%PDF-')) throw fail('This file does not look like a PDF.');
  let task;
  try {
    task = getDocument({ data: new Uint8Array(bytes), useSystemFonts: true, isEvalSupported: false, ...resources });
    const doc = await task.promise;
    if (doc.numPages > 300) throw fail('This version accepts papers up to 300 pages.');
    const pages = []; let total = 0;
    for (let number = 1; number <= doc.numPages; number++) {
      const page = await doc.getPage(number);
      const content = await page.getTextContent();
      const text = content.items.map(item => typeof item.str === 'string' ? item.str + (item.hasEOL ? '\n' : ' ') : '').join('').trim();
      total += text.length;
      if (total > MAX_TEXT) throw fail('Extracted paper text exceeds 600,000 characters.');
      pages.push({ number, text });
      page.cleanup();
    }
    if (total < 100) throw fail('There is too little selectable text. This may be a scanned PDF; run OCR first, then import the result.');
    return pages;
  } catch (error) {
    if (error.status) throw error;
    throw fail('Could not extract this PDF. It may be encrypted or damaged. Try pasting its text.');
  } finally { if (task) await task.destroy().catch(() => {}); }
}

