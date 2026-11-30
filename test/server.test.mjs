import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm, readFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server.mjs';
import { pdfFixture } from './fixtures/paper.mjs';

test('local PDF reader keeps original bytes, safely reattaches legacy papers, and serves browser assets', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'paper-lens-pdf-'));
  const app = createApp({ dataDirectory: directory });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const post = async (path, data) => {
    const response = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    return { status: response.status, data: await response.json() };
  };
  const base64 = pdfFixture(2).toString('base64');
  const imported = await post('/api/papers', { type: 'pdf', title: 'Original PDF', base64 });
  assert.equal(imported.status, 201); assert.equal(imported.data.sourcePdf, base64);
  const path = `/api/papers/${imported.data.id}`;
  await post(path + '/notes', { note: 'Keep this note.' });
  await app.store.update(imported.data.id, p => { delete p.sourcePdf; });
  const wrong = await post(path + '/pdf', { base64: pdfFixture(1).toString('base64') });
  assert.equal(wrong.status, 400); assert.match(wrong.data.error, /不一致/);
  assert.equal((await app.store.load(imported.data.id)).sourcePdf, undefined);
  assert.equal((await post(path + '/pdf', { base64 })).status, 200);
  const saved = await (await fetch(base + path)).json();
  assert.equal(saved.sourcePdf, base64); assert.equal(saved.annotations[0].answer, 'Keep this note.');
  assert.equal((await fetch(base + '/source-reader.mjs')).status, 200);
  const progressModule = await fetch(base + '/reading-progress.mjs');
  assert.equal(progressModule.status, 200); assert.match(progressModule.headers.get('content-type'), /javascript/);
  const vendor = await fetch(base + '/vendor/pdf.mjs');
  assert.equal(vendor.status, 200); assert.match(vendor.headers.get('content-type'), /javascript/);
  assert.equal((await fetch(base + '/vendor/unknown.json')).status, 404);
});

test('connection survives server restart and port changes without returning the saved key', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'paper-lens-connection-'));
  let app;
  t.after(async () => { if (app) await app.close(); await rm(directory, { recursive: true, force: true }); });
  const start = async config => {
    app = createApp({ dataDirectory: directory, config });
    await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${app.server.address().port}`;
  };
  const postConfig = async (base, data) => {
    const response = await fetch(base + '/api/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    return { status: response.status, data: await response.json() };
  };
  const base = await start({ model: '', apiKey: '' });
  const key = 'synthetic-persistence-secret';
  const saved = await postConfig(base, { model: 'saved-model', baseUrl: 'https://example.com/v1', apiKey: key });
  assert.equal(saved.status, 200);
  assert.equal(JSON.stringify(saved.data).includes(key), false);
  await app.close(); app = null;
  const restarted = await start();
  const config = await (await fetch(restarted + '/api/config')).json();
  assert.deepEqual(config, { configured: true, hasKey: true, model: 'saved-model', baseUrl: 'https://example.com/v1' });
  assert.equal((await fetch(restarted + '/.data/connection.json')).status, 404);
  assert.deepEqual(await (await fetch(restarted + '/api/papers')).json(), []);
  const updated = await postConfig(restarted, { model: 'updated-model', apiKey: '' });
  assert.equal(updated.status, 200);
  assert.equal(JSON.stringify(updated.data).includes(key), false);
  const disk = JSON.parse(await readFile(join(directory, 'connection.json'), 'utf8'));
  assert.equal(disk.apiKey, key);
  assert.equal(disk.model, 'updated-model');
  const invalid = await postConfig(restarted, { model: '', apiKey: 'invalid-replacement' });
  assert.equal(invalid.status, 400);
  assert.deepEqual(JSON.parse(await readFile(join(directory, 'connection.json'), 'utf8')), disk);
});

test('connection save failure reports an error and leaves the active configuration unchanged', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'paper-lens-save-error-'));
  const app = createApp({ dataDirectory: directory, config: { model: '', apiKey: '' } });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  await mkdir(join(directory, 'connection.json'));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const response = await fetch(base + '/api/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'test', apiKey: 'secret-must-not-leak' }) });
  assert.equal(response.status, 500);
  const error = await response.json();
  assert.match(error.error, /Could not save/);
  assert.equal(JSON.stringify(error).includes('secret-must-not-leak'), false);
  const config = await (await fetch(base + '/api/config')).json();
  assert.equal(config.configured, false);
  assert.equal(config.hasKey, false);
});

test('local API supports import, grounded model analysis, questions, notes, persistence, and deletion', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'paper-lens-test-'));
  let observedCalls = [];
  const source = 'The proposed mechanism reduces memory use through selective recomputation. Experiments use a fixed training budget. This is synthetic test material, not a real research paper.';
  const provider = http.createServer(async (req, res) => {
    const parts = []; for await (const c of req) parts.push(c); const payload = JSON.parse(Buffer.concat(parts)); observedCalls.push(payload);
    const isAnswer = payload.messages[0].content.includes('retrieved source pages');
    const result = isAnswer ? { answer: 'The source describes selective recomputation; a numeric speedup is not supplied.', evidence: [{ page: 1, quote: 'reduces memory use through selective recomputation', basis: 'reported' }] } : { title: 'Test fixture only', purpose: 'Understand memory use.', conclusion: 'Selective recomputation trades resources.', overview: { title: 'Trade-off', nodes: [{ label: 'Store less', detail: 'Memory' }, { label: 'Recompute', detail: 'Compute' }], guide: 'Follow the trade-off.' }, sections: [{ id: 'mechanism', title: 'What changes?', lens: 'mechanism', paragraphs: ['Selective recomputation reduces stored intermediate values.'], evidence: [{ page: 1, quote: 'reduces memory use through selective recomputation', basis: 'reported' }, { page: 1, quote: 'A made up result with no matching evidence.', basis: 'reported' }] }], questions: ['What is the compute cost?'] };
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(result) } }] }));
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  const app = createApp({ dataDirectory: directory }); await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  t.after(async () => { await app.close(); await new Promise(resolve => provider.close(resolve)); await rm(directory, { recursive: true, force: true }); });
  const call = async (path, body, method) => { const r = await fetch(base + path, { method: method || (body ? 'POST' : 'GET'), headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, data: await r.json() }; };

  assert.equal((await fetch(base)).status, 200);
  const css = await fetch(base + '/style.css'); assert.equal(css.status, 200);
  assert.ok((await css.text()).includes('@media(max-width:760px)'));
  assert.equal((await call('/api/papers', { type: 'text', text: 'short' })).status, 400);
  const imported = await call('/api/papers', { type: 'text', text: source, title: 'Integration test paper' }); assert.equal(imported.status, 201);
  const id = imported.data.id;
  assert.equal((await call('/api/papers')).data.length, 1);
  assert.equal((await call(`/api/papers/${id}/analyze`, { language: 'en' })).status, 409);
  const settings = await call('/api/config', { model: 'mock-model', baseUrl: `http://127.0.0.1:${provider.address().port}/v1`, apiKey: 'mock-secret-do-not-return' });
  assert.equal(settings.status, 200); assert.equal(JSON.stringify(settings.data).includes('mock-secret'), false);
  assert.equal((await call('/api/config', { baseUrl: 'http://remote.example/v1', model: 'mock-model' })).status, 400);
  const crossOrigin = await fetch(base + '/api/config', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://untrusted.example' }, body: '{}' }); assert.equal(crossOrigin.status, 403);
  const prompt = await call(`/api/papers/${id}/prompt`, { language: 'en' }); assert.ok(prompt.data.prompt.includes(source));

  const started = await call(`/api/papers/${id}/analyze`, { language: 'en', level: 'beginner' }); assert.equal(started.status, 202);
  let job;
  for (let i = 0; i < 40; i++) { job = await call(`/api/jobs/${started.data.jobId}`); if (job.data.state !== 'running') break; await new Promise(resolve => setTimeout(resolve, 20)); }
  assert.equal(job.data.state, 'done');
  const paper = (await call(`/api/papers/${id}`)).data;
  assert.equal(paper.report.language, 'en');
  assert.deepEqual(paper.report.sections[0].evidence.map(e => e.verified), [true, false]);
  assert.ok(observedCalls[0].messages[1].content.includes(source));
  assert.equal(observedCalls[0].response_format.type, 'json_object');

  const answer = await call(`/api/papers/${id}/explain`, { kind: 'logic', text: 'selective recomputation', sectionId: 'mechanism' }); assert.equal(answer.status, 200); assert.equal(answer.data.evidence[0].verified, true);
  const note = await call(`/api/papers/${id}/notes`, { note: 'Check the compute cost.' }); assert.equal(note.status, 201);
  assert.equal((await call(`/api/papers/${id}`)).data.annotations.length, 2);
  await call(`/api/papers/${id}/annotations/${note.data.id}`, null, 'DELETE'); assert.equal((await call(`/api/papers/${id}`)).data.annotations.length, 1);
  const disk = JSON.parse(await readFile(join(directory, id + '.json'), 'utf8')); assert.equal(disk.report.title, 'Test fixture only');
  const invalidGuide = await call(`/api/papers/${id}/report`, { report: { title: 'Empty' } }); assert.equal(invalidGuide.status, 502);
  await call(`/api/papers/${id}`, null, 'DELETE'); assert.equal((await call(`/api/papers/${id}`)).status, 404);
});
