import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { extractReferences, buildRelated, collectRelated, normalizeDoi } from '../lib/related.mjs';
import { layoutMap, edgePath } from '../public/map-layout.mjs';
import { createApp } from '../server.mjs';

const source = 'A review on multi-view learning\nDOI: 10.1000/seed\n' + 'Public synthetic source text. '.repeat(8);
const reference = 'Smith J, Doe A. A survey of multi-view learning. Example Journal, 2020, 1: 1-9. doi: 10.1000/reference';
const paper = { id: '11111111-1111-4111-8111-111111111111', title: 'A review on multi-view learning', pages: [{ number: 1, text: source }, { number: 2, text: `References\n[1] ${reference}\n[2] Doe B. Multi-view representation for images. Example Conference, 2021, 2: 20-30` }] };
const record = (title, doi, extra = {}) => ({ title: [title], DOI: doi, type: 'journal-article', author: [{ given: 'J', family: 'Smith' }], published: { 'date-parts': [[2024]] }, 'container-title': ['Test Journal'], ...extra });
const jsonResponse = message => new Response(JSON.stringify({ message }), { headers: { 'Content-Type': 'application/json' } });
const mockedRegistry = async url => {
  const u = new URL(url);
  if (u.pathname === '/works') return jsonResponse({ items: [record(paper.title, '10.1000/seed'), record('A survey of multi-view learning', '10.1000/reference'), record('New multi-view learning with graphs', '10.1000/topic'), record('New multi-view learning with graphs', '10.1000/topic'), record('Invalid URL item', 'javascript:bad'), record('Book to exclude', '10.1000/book', { type: 'book' })] });
  if (decodeURIComponent(u.pathname) === '/works/10.1000/seed') return jsonResponse(record(paper.title, '10.1000/seed', { reference: [{ DOI: '10.1000/reference' }, { DOI: '10.1000/additional' }] }));
  return jsonResponse(record('Additional cited method', '10.1000/additional'));
};

test('reference extraction supports leading and trailing numbering and retains evidence pages', () => {
  const refs = extractReferences(paper);
  assert.equal(refs.length, 2);
  assert.equal(refs[0].title, 'A survey of multi-view learning');
  assert.equal(refs[0].doi, '10.1000/reference');
  assert.equal(refs[0].sourcePage, 2);
  assert.equal(refs[0].referenceNumber, 1);
  assert.equal(refs[0].metadataVerified, false);
  assert.match(refs[0].evidenceUrl, /source=2$/);
  assert.ok(refs[0].citation.includes('Smith J'));
  const suffix = extractReferences({ ...paper, pages: [{ number: 8, text: `References\n${reference}\n1.\nDoe B. Another useful method. Test Journal, 2022, 1: 2-3\n2.` }] });
  assert.equal(suffix.length, 2);
  assert.equal(suffix[0].title, refs[0].title);
  assert.equal(suffix[1].title, 'Another useful method');
  const footer = extractReferences({ ...paper, pages: [{ number: 9, text: `References\n${reference}\n1.\nZhiwen YU et al. A review on multi-view learning 9\nDoe B. Another useful method. Test Journal, 2022, 1: 2-3\n2.` }] });
  assert.equal(footer.length, 2);
  assert.equal(footer[1].title, 'Another useful method');
  assert.deepEqual(extractReferences({ ...paper, pages: [{ number: 1, text: source }] }), []);
  assert.equal(normalizeDoi('https://doi.org/10.1000/Example.'), '10.1000/example');
  assert.equal(normalizeDoi('javascript:alert(1)'), '');
});

test('registry results are deduplicated, self matches excluded, and only proven references are marked as citations', async () => {
  const urls = [];
  const result = await collectRelated(paper, { query: 'multi-view learning' }, { fetchImpl: async (url, options) => { urls.push(url); assert.equal(options.headers.Authorization, undefined); return mockedRegistry(url); } });
  assert.equal(result.online, true);
  assert.equal(result.papers.length, 4);
  assert.equal(new Set(result.papers.map(p => p.id)).size, 4);
  assert.equal(result.papers.some(p => p.title === paper.title), false);
  const matchedReference = result.papers.find(p => p.doi === '10.1000/reference');
  assert.equal(matchedReference.relation, 'reference');
  assert.equal(matchedReference.metadataVerified, true);
  assert.equal(matchedReference.sourcePage, 2);
  assert.equal(result.papers.find(p => p.doi === '10.1000/topic').relation, 'topic');
  assert.equal(result.papers.find(p => p.doi === '10.1000/additional').relation, 'reference');
  assert.ok(result.papers.filter(p => p.metadataVerified).every(p => p.url.startsWith('https://doi.org/')));
  assert.ok(urls.every(url => new URL(url).hostname === 'api.crossref.org'));
  assert.ok(urls.every(url => !url.includes('Public%20synthetic')));
});

test('network failure retains extracted sources with an explicit warning and never fabricates results', async () => {
  const failedFetch = async () => { throw Object.assign(new Error('fetch failed'), { cause: { code: 'EACCES' } }); };
  const result = await collectRelated(paper, {}, { fetchImpl: failedFetch });
  assert.equal(result.online, false);
  assert.equal(result.papers.length, 2);
  assert.ok(result.papers.every(p => p.source === '论文参考文献' && !p.metadataVerified));
  assert.match(result.warnings[0], /阻止联网/);
  await assert.rejects(() => collectRelated({ ...paper, pages: [{ number: 1, text: source }] }, {}, { fetchImpl: failedFetch }), /阻止联网/);
});

test('a DOI belonging to another title never creates a false citation relationship', async () => {
  const noReferences = { ...paper, pages: [{ number: 1, text: source }] };
  const result = await collectRelated(noReferences, {}, { fetchImpl: async url => new URL(url).pathname === '/works'
    ? jsonResponse({ items: [record('A relevant topic match', '10.1000/topic')] })
    : jsonResponse(record('A completely different paper', '10.1000/seed', { reference: [{ DOI: '10.1000/topic' }] })) });
  assert.equal(result.papers[0].relation, 'topic');
  assert.match(result.warnings[0], /标题与本文不一致/);
  const onlyBibliographyDoi = buildRelated({ ...paper, pages: [{ number: 1, text: `References\n[1] ${reference}` }] });
  assert.equal(onlyBibliographyDoi.seed.doi, '');
});

test('cancelled search sends no request; short queries fail before network access', async () => {
  const controller = new AbortController(); controller.abort();
  const unexpected = async () => { assert.fail('must not send a request'); };
  await assert.rejects(() => collectRelated(paper, {}, { signal: controller.signal, fetchImpl: unexpected }), /取消/);
  await assert.rejects(() => collectRelated(paper, { query: 'a' }, { fetchImpl: unexpected }), /3/);
});

test('mind map expansion keeps leaf nodes in bounds without overlap and exposes all papers', () => {
  const items = Array.from({ length: 22 }, (_, i) => ({ id: `p-${i}`, title: `${i % 2 ? 'A survey' : 'A method'} for research ${i}`, relation: i < 11 ? 'reference' : 'topic', year: 2000 + i }));
  const data = buildRelated(paper, items);
  for (const expanded of [new Set(), new Set(data.groups.map(g => g.id))]) {
    const layout = layoutMap(data, expanded);
    for (const n of layout.nodes) { assert.ok(n.x >= 0 && n.y >= 0); assert.ok(n.x + n.width <= layout.width); assert.ok(n.y + n.height <= layout.height); }
    const leaves = layout.nodes.filter(n => n.kind === 'paper' || n.kind === 'more');
    for (let i = 0; i < leaves.length; i++) for (const other of leaves.slice(i + 1)) assert.ok(leaves[i].x !== other.x || leaves[i].y + leaves[i].height <= other.y || other.y + other.height <= leaves[i].y);
    for (const edge of layout.edges) assert.ok(!/NaN|undefined/.test(edgePath(edge, layout.nodes)));
    if (expanded.size) assert.equal(leaves.length, data.papers.length);
    else assert.ok(layout.nodes.some(n => n.kind === 'more'));
  }
});

test('related API loads offline without calls, searches in a job, persists results, and preserves them after a failed refresh', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'paper-lens-related-'));
  let calls = 0, offline = false, app;
  const researchFetch = async url => { calls++; if (offline) throw new Error('network down'); return mockedRegistry(url); };
  const start = async () => { app = createApp({ dataDirectory: directory, researchFetch }); await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve)); return `http://127.0.0.1:${app.server.address().port}`; };
  t.after(async () => { if (app) await app.close(); await rm(directory, { recursive: true, force: true }); });
  let base = await start();
  const call = async (path, body) => { const r = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, data: await r.json() }; };
  const imported = await call('/api/papers', { type: 'text', title: paper.title, text: source + '\n\fReferences\n[1] ' + reference });
  const id = imported.data.id;
  const local = await call(`/api/papers/${id}/related`);
  assert.equal(local.status, 200); assert.equal(calls, 0); assert.equal(local.data.papers.length, 1);
  for (const route of ['/related.html', '/related.js', '/related.css', '/map-layout.mjs']) assert.equal((await fetch(base + route)).status, 200);
  const started = await call(`/api/papers/${id}/related`, { query: 'multi-view learning' }); assert.equal(started.status, 202);
  const wait = async id => { for (let i = 0; i < 100; i++) { const job = await call(`/api/jobs/${id}`); if (job.data.state !== 'running') return job.data; await new Promise(r => setTimeout(r, 10)); } assert.fail('job did not finish'); };
  const done = await wait(started.data.jobId);
  assert.equal(done.state, 'done'); assert.equal(done.kind, 'related'); assert.equal(done.result.online, true);
  const disk = JSON.parse(await readFile(join(directory, id + '.json'), 'utf8'));
  assert.ok(disk.related.papers.some(p => p.relation === 'topic'));
  offline = true;
  const refresh = await call(`/api/papers/${id}/related`, { query: 'another topic' });
  const retained = await wait(refresh.data.jobId);
  assert.deepEqual(retained.result.papers, done.result.papers);
  assert.match(retained.result.warnings[0], /保留上次/);
  await app.close(); app = null; base = await start();
  const cached = await call(`/api/papers/${id}/related`);
  assert.deepEqual(cached.data, disk.related);
});

test('running literature searches block duplicate jobs and deletion, and cancellation preserves the paper', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'paper-lens-related-cancel-'));
  const app = createApp({ dataDirectory: directory, researchFetch: async (_url, { signal }) => new Promise((resolve, reject) => {
    if (signal.aborted) reject(signal.reason);
    else signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }) });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const imported = await fetch(base + '/api/papers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'text', title: paper.title, text: source }) });
  const id = (await imported.json()).id;
  const search = () => fetch(base + `/api/papers/${id}/related`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: 'multiview learning' }) });
  const job = await (await search()).json();
  assert.equal((await search()).status, 409);
  assert.equal((await fetch(base + `/api/papers/${id}`, { method: 'DELETE' })).status, 409);
  await fetch(base + `/api/jobs/${job.jobId}`, { method: 'DELETE' });
  let done;
  for (let i = 0; i < 30; i++) { done = await (await fetch(base + `/api/jobs/${job.jobId}`)).json(); if (done.state !== 'running') break; await new Promise(r => setTimeout(r, 10)); }
  assert.equal(done.state, 'cancelled');
  const saved = await (await fetch(base + `/api/papers/${id}`)).json();
  assert.equal(saved.related, undefined);
  assert.equal(saved.title, paper.title);
});
