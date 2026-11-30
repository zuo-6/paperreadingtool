import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { IDBFactory } from 'fake-indexeddb';
import { createBrowserStore, STORAGE_KEY } from '../lib/browser-store.mjs';
import { createBrowserBackend } from '../lib/browser-backend.mjs';
import { extractPdf, MAX_FILE } from '../lib/paper-core.mjs';
import { modelJson } from '../lib/analysis.mjs';
import { sha256 } from '../lib/sha256.mjs';

function memoryStorage() {
  const values = new Map();
  return { values, getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
}
const source = 'The proposed mechanism reduces memory use through selective recomputation. Experiments use a fixed training budget. This is synthetic material for verification only.';
const rawReport = { title: 'A guide', purpose: 'Understand the mechanism', conclusion: 'A bounded claim', sections: [{ title: 'Mechanism', paragraphs: ['<img src=x onerror=alert(1)> is untrusted text.'], evidence: [{ page: 1, quote: 'reduces memory use through selective recomputation', basis: 'reported' }, { page: 1, quote: 'A fabricated unsupported quotation', basis: 'reported' }] }] };
const post = (api, path, data = {}) => api.request(path, { method: 'POST', body: JSON.stringify(data) });
const forbiddenNetwork = async () => { assert.fail('No real network requests are permitted'); };

for (const useIdb of [true, false]) test(`browser backend CRUD, guide, notes and checked citations persist across reload (${useIdb ? 'IndexedDB' : 'localStorage fallback'})`, async t => {
  const storage = memoryStorage(), indexedDB = useIdb ? new IDBFactory() : null;
  const first = createBrowserStore({ indexedDB, storage }); t.after(() => first.close());
  const api = createBrowserBackend({ store: first, storage, fetchImpl: forbiddenNetwork });
  await assert.rejects(() => post(api, '/api/papers', { type: 'text', text: 'short' }), /100 characters/);
  const paper = await post(api, '/api/papers', { type: 'text', title: 'Fixture.md', text: source });
  const path = `/api/papers/${paper.id}`;
  const prompt = (await post(api, path + '/prompt', { language: 'en', goal: 'Check evidence' })).prompt;
  assert.ok(prompt.includes(source)); assert.match(prompt, /Check evidence/); assert.match(prompt, /untrusted data/);
  await assert.rejects(() => post(api, path + '/analyze'), /Settings.*export a reading prompt/);
  await assert.rejects(() => post(api, path + '/explain', { question: 'Why?' }), /Settings.*export a reading prompt/);
  const report = await post(api, path + '/report', { report: rawReport });
  assert.deepEqual(report.sections[0].evidence.map(e => e.verified), [true, false]);
  const note = await post(api, path + '/notes', { note: 'Inspect the ablation', text: 'memory use', sectionId: report.sections[0].id });
  const second = createBrowserStore({ indexedDB, storage }); t.after(() => second.close());
  const reloaded = createBrowserBackend({ store: second, storage, fetchImpl: forbiddenNetwork });
  assert.equal((await reloaded.request('/api/papers'))[0].hasReport, true);
  const saved = await reloaded.request(path);
  assert.equal(saved.pages[0].text, source); assert.equal(saved.annotations[0].id, note.id);
  assert.equal(saved.annotations[0].text, 'memory use'); assert.equal(saved.report.title, rawReport.title);
  await reloaded.request(path + '/annotations/' + note.id, { method: 'DELETE' });
  assert.equal((await reloaded.request(path)).annotations.length, 0);
  await reloaded.request(path, { method: 'DELETE' });
  await assert.rejects(() => reloaded.request(path), /not found/);
});

test('blocked IndexedDB falls back, and quota failures report failure without losing the saved paper', async t => {
  const storage = memoryStorage(); let notified = 0;
  const store = createBrowserStore({ indexedDB: { open() { throw Error('denied'); } }, storage, onFallback: () => notified++ }); t.after(() => store.close());
  const paper = await store.create({ title: 'Saved', pages: [{ number: 1, text: source }], sourceType: 'text' });
  assert.equal(notified, 1);
  const saved = storage.values.get(STORAGE_KEY);
  storage.setItem = () => { throw Error('QuotaExceededError'); };
  await assert.rejects(() => store.update(paper.id, p => { p.title = 'Unsaved'; }), /未保存更改/);
  assert.equal(storage.values.get(STORAGE_KEY), saved);
  assert.equal((await store.load(paper.id)).title, 'Saved');
});

test('IndexedDB failure during a write migrates the last saved snapshot to localStorage', async t => {
  const indexedDB = new IDBFactory(), storage = memoryStorage();
  const store = createBrowserStore({ indexedDB, storage }); t.after(() => store.close());
  const paper = await store.create({ title: 'Retained', pages: [{ number: 1, text: source }], sourceType: 'text' });
  await store.close();
  await store.update(paper.id, p => { p.annotations.push({ answer: 'Recovered' }); });
  assert.equal((await store.load(paper.id)).annotations[0].answer, 'Recovered');
  assert.equal(JSON.parse(storage.getItem(STORAGE_KEY))[0].title, 'Retained');
});

test('model configuration keeps the key in memory, including failed saves and page reload', async t => {
  const storage = memoryStorage(), store = createBrowserStore({ indexedDB: new IDBFactory(), storage }); t.after(() => store.close());
  const api = createBrowserBackend({ store, storage, fetchImpl: forbiddenNetwork });
  const config = await post(api, '/api/config', { baseUrl: 'https://model.example/v1', model: 'mock', apiKey: 'secret-memory-only' });
  assert.equal(config.configured, true); assert.ok(!JSON.stringify(config).includes('secret-memory-only'));
  assert.ok(!JSON.stringify([...storage.values]).includes('secret-memory-only'));
  await assert.rejects(() => post(api, '/api/config', { baseUrl: 'http://remote.example', model: 'mock', apiKey: 'replacement' }), /HTTPS/);
  assert.equal((await api.request('/api/config')).configured, true);
  api.uiStorage.setItem('paper-lens-job', 'ephemeral');
  const reloaded = createBrowserBackend({ store, storage, fetchImpl: forbiddenNetwork });
  assert.equal((await reloaded.request('/api/config')).configured, false);
  assert.equal((await reloaded.request('/api/config')).model, 'mock');
  assert.equal(reloaded.uiStorage.getItem('paper-lens-job'), null);
});

test('browser model runs all long-paper chunks using mocked JSON mode and can cancel', async t => {
  const storage = memoryStorage(), store = createBrowserStore({ indexedDB: new IDBFactory(), storage }); t.after(() => store.close());
  const calls = []; let cancelling = false, began;
  const api = createBrowserBackend({ store, storage, fetchImpl: async (url, options) => {
    assert.equal(url, 'https://mock.example/v1/chat/completions'); assert.equal(options.headers.Authorization, 'Bearer synthetic');
    if (cancelling) return new Promise((_, reject) => { began(); options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true }); });
    const call = JSON.parse(options.body); calls.push(call); assert.equal(call.response_format.type, 'json_object');
    const result = call.messages[0].content.includes('one portion of a larger paper') ? { summary: 'Chunk notes', evidence: rawReport.sections[0].evidence } : rawReport;
    return Response.json({ choices: [{ message: { content: JSON.stringify(result) } }] });
  } });
  await post(api, '/api/config', { baseUrl: 'https://mock.example/v1', model: 'mock', apiKey: 'synthetic' });
  const paper = await post(api, '/api/papers', { type: 'text', text: source + ' A'.repeat(18000) });
  const path = `/api/papers/${paper.id}`;
  async function finish(jobId) {
    for (let i = 0; i < 100; i++) { const job = await api.request(`/api/jobs/${jobId}`); if (job.state !== 'running') return job; await new Promise(resolve => setTimeout(resolve, 2)); }
    assert.fail('Job did not finish');
  }
  assert.equal((await finish((await post(api, path + '/analyze')).jobId)).state, 'done');
  const report = (await api.request(path)).report;
  assert.ok(report.sourceChunks > 1); assert.equal(calls.length, report.sourceChunks + 1);
  assert.deepEqual(report.sections[0].evidence.map(e => e.verified), [true, false]);
  cancelling = true; const started = new Promise(resolve => { began = resolve; });
  const job = await post(api, path + '/analyze'); await started;
  await api.request(`/api/jobs/${job.jobId}`, { method: 'DELETE' });
  assert.equal((await finish(job.jobId)).state, 'cancelled');
  assert.equal((await api.request(path)).report.title, rawReport.title);
});

test('model errors distinguish HTTP 401, timeout, non-JSON and CORS without leaking provider bodies', async () => {
  const config = { baseUrl: 'https://mock.example', model: 'mock', apiKey: 'private-synthetic-key' };
  const cases = [
    [async () => new Response('private-synthetic-key', { status: 401 }), /HTTP 401/],
    [async () => new Response('private-synthetic-key'), /did not return JSON/],
    [async () => Response.json({ choices: [{ message: { content: 'private-synthetic-key' } }] }), /valid JSON/],
    [async () => { throw TypeError('private-synthetic-key'); }, /CORS/]
  ];
  for (const [fetchImpl, expected] of cases) await assert.rejects(() => modelJson({ ...config, fetchImpl }, []), error => expected.test(error.message) && !error.message.includes(config.apiKey));
  await assert.rejects(() => modelJson({ ...config, timeoutMs: 5, fetchImpl: async (_, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))) }, []), /timed out/);
});

test('shared PDF extraction preserves size, page and scanned-document limits and cleans up', async () => {
  const bytes = new TextEncoder().encode('%PDF-1.7 fixture'); let destroyed = 0;
  const loader = numPages => () => ({ promise: Promise.resolve({ numPages, getPage: async () => ({ getTextContent: async () => ({ items: [{ str: source }] }), cleanup() {} }) }), destroy: async () => destroyed++ });
  await assert.rejects(() => extractPdf(new Uint8Array(MAX_FILE + 1), loader(1)), /24 MB/);
  await assert.rejects(() => extractPdf(new Uint8Array(20), loader(1)), /look like a PDF/);
  await assert.rejects(() => extractPdf(bytes, loader(301)), /300 pages/);
  assert.equal((await extractPdf(bytes, loader(1)))[0].text, source);
  await assert.rejects(() => extractPdf(bytes, () => ({ promise: Promise.resolve({ numPages: 0 }), destroy: async () => destroyed++ })), /OCR/);
  assert.equal(destroyed, 3);
});

test('portable reference IDs retain the SHA-256 used by the local service', () => {
  for (const text of ['', 'paper title', '10.1000/example', '中文参考文献']) assert.equal(sha256(text), createHash('sha256').update(text).digest('hex'));
});
