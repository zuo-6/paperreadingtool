import { fail, textPages, newId, pdfBase64 } from './paper-core.mjs';
import { validateConfig } from './config.mjs';
import { analyze, explain, exportPrompt, normalizeReport, validateEvidence } from './analysis.mjs';
import { buildRelated, collectRelated } from './related.mjs';
import { demo, demoGuide } from './demo-paper.mjs';

// One API implementation; only persistence, PDF loading and configuration differ.
export function createBackend({ store, loadDemo, initialConfig = {}, saveConfig = async () => {}, pdfPages, downloadArxiv, decodePdf, researchFetch = fetch, modelFetch = fetch, uuid = newId }) {
  let config = { baseUrl: 'https://api.openai.com/v1', model: '', apiKey: '', ...initialConfig };
  const jobs = new Map();
  let pendingDemo;
  async function openDemo() {
    try { return await store.load(demo.id); }
    catch (error) { if (error.status !== 404) throw error; }
    const bytes = await loadDemo();
    const pages = await pdfPages(bytes);
    const report = { ...normalizeReport(demoGuide, pages), language: 'zh' };
    return store.create({ demo: true, title: demo.title, sourceUrl: demo.url, sourceType: 'pdf', pages, sourcePdf: pdfBase64(bytes), report }, { id: demo.id });
  }
  const active = new Set();
  const relatedActive = new Set();
  const publicConfig = () => ({ configured: !!config.apiKey && !!config.model, model: config.model, baseUrl: config.baseUrl, hasKey: !!config.apiKey });

  const reply = (status, data) => ({ status, data });
  return {
    close() { for (const job of jobs.values()) job.controller.abort(); },
    async request(route, method = 'GET', readBody = async () => ({})) {
      if (route === '/api/config') {
        if (method === 'GET') return reply(200, publicConfig());
        if (method === 'POST') {
          const next = validateConfig(await readBody(20_000), config);
          await saveConfig(next);
          config = next;
          return reply(200, publicConfig());
        }
      }
      if (route === '/api/papers/demo' && method === 'POST' && loadDemo) {
        pendingDemo ??= openDemo().finally(() => { pendingDemo = null; });
        return reply(200, await pendingDemo);
      }
      if (route === '/api/papers') {
        if (method === 'GET') return reply(200, await store.list());
        if (method === 'POST') {
          const input = await readBody();
          let pages, sourcePdf = '', sourceUrl = '', sourceType = input.type;
          if (input.type === 'text') pages = textPages(input.text);
          else if (input.type === 'pdf') {
            if (typeof input.base64 !== 'string' || !/^[a-z0-9+/]*={0,2}$/i.test(input.base64)) throw fail('Invalid PDF upload.');
            pages = await pdfPages(decodePdf(input.base64));
            sourcePdf = input.base64;
          } else if (input.type === 'arxiv') {
            const downloaded = await downloadArxiv(input.url);
            sourcePdf = pdfBase64(downloaded.bytes);
            pages = await pdfPages(downloaded.bytes); sourceUrl = downloaded.url; sourceType = 'pdf';
          } else throw fail('Choose PDF, arXiv, or paper text.');
          const title = String(input.title || pages[0]?.text.split('\n').find(s => s.trim().length > 5) || 'Untitled paper').trim().slice(0, 240);
          const paper = await store.create({ title, pages, sourceType, sourceUrl, ...(sourcePdf ? { sourcePdf } : {}) });
          return reply(201, paper);
        }
      }
      const jobMatch = route.match(/^\/api\/jobs\/([a-f0-9-]+)$/);
      if (jobMatch) {
        const job = jobs.get(jobMatch[1]); if (!job) throw fail('Analysis job not found.', 404);
        if (method === 'DELETE') { job.controller.abort(); return reply(200, { cancelling: true }); }
        if (method === 'GET') { const { controller, ...safe } = job; return reply(200, safe); }
      }
      const match = route.match(/^\/api\/papers\/([a-f0-9-]+)(?:\/(analyze|prompt|report|explain|notes|annotations|related|pdf))?(?:\/([a-f0-9-]+))?$/);
      if (match) {
        const [, id, action, annotationId] = match;
        const paper = await store.load(id);
        if (!action && method === 'GET') return reply(200, paper);
        if (action === 'pdf' && method === 'POST') {
          const input = await readBody();
          if (paper.sourceType !== 'pdf') throw fail('文本论文请通过导入论文上传 PDF。');
          if (typeof input.base64 !== 'string' || !/^[a-z0-9+/]*={0,2}$/i.test(input.base64)) throw fail('Invalid PDF upload.');
          const pages = await pdfPages(decodePdf(input.base64));
          const normalize = text => text.replace(/\s+/g, '');
          if (pages.length !== paper.pages.length || pages.some((page, i) => normalize(page.text) !== normalize(paper.pages[i].text))) throw fail('这份 PDF 与已保存的原文不一致，请选择同一版本的论文。原有解读和笔记未更改。');
          await store.update(id, p => { p.sourcePdf = input.base64; });
          return reply(200, { saved: true });
        }
        if (!action && method === 'DELETE') {
          if (active.has(id) || relatedActive.has(id)) throw fail('Cancel the active task before deleting this paper.', 409);
          await store.remove(id); return reply(200, { deleted: true });
        }
        if (action === 'prompt' && method === 'POST') {
          const options = await readBody(10_000);
          return reply(200, { prompt: exportPrompt(paper, options) });
        }
        if (action === 'related' && method === 'GET') return reply(200, paper.related || buildRelated(paper));
        if (action === 'related' && method === 'POST') {
          const options = await readBody(2000);
          if (options.query !== undefined && (typeof options.query !== 'string' || options.query.trim().length < 3 || options.query.length > 220)) throw fail('检索词长度应为 3–220 个字符。');
          if (relatedActive.has(id)) throw fail('这篇论文已经在搜集相关研究，请等待或取消。', 409);
          if (relatedActive.size >= 2) throw fail('已有两项文献检索运行中，请稍后再试。', 429);
          const job = { id: uuid(), kind: 'related', paperId: id, state: 'running', message: '正在搜集相关文献…', percent: 15, controller: new AbortController() };
          jobs.set(job.id, job); relatedActive.add(id);
          if (jobs.size > 100) for (const [key, old] of jobs) { if (old.state !== 'running') { jobs.delete(key); break; } }
          void collectRelated(paper, options, { signal: job.controller.signal, fetchImpl: researchFetch }).then(async result => {
            if (job.controller.signal.aborted) throw fail('已取消文献检索。', 409);
            // A failed refresh must not replace a previously saved online map.
            const published = !result.online && paper.related ? { ...paper.related, warnings: ['联网更新未成功，已保留上次结果。', ...result.warnings] } : result;
            if (result.online || !paper.related) await store.update(id, p => { p.related = result; });
            Object.assign(job, { state: 'done', percent: 100, message: published.warnings[0] || '相关研究已整理', result: published });
          }).catch(error => Object.assign(job, { state: job.controller.signal.aborted ? 'cancelled' : 'error', message: error.status ? error.message : '文献搜集失败，请重试。' }))
            .finally(() => relatedActive.delete(id));
          return reply(202, { jobId: job.id });
        }
        if (action === 'analyze' && method === 'POST') {
          if (!config.apiKey || !config.model) throw fail('Connect your model in Settings first, or export a reading prompt for Codex.', 409);
          if (active.has(id)) throw fail('This paper already has an analysis running.', 409);
          if (active.size >= 2) throw fail('Two papers are already being analyzed. Wait for one to finish.', 429);
          const options = await readBody(10_000);
          if (!['zh', 'en'].includes(options.language)) options.language = 'zh';
          const job = { id: uuid(), paperId: id, state: 'running', message: 'Preparing source text', percent: 2, controller: new AbortController() };
          jobs.set(job.id, job); active.add(id);
          // Keep a bounded collection; never remove running jobs.
          if (jobs.size > 100) for (const [key, old] of jobs) { if (old.state !== 'running') { jobs.delete(key); break; } }
          const snapshot = { ...config, fetchImpl: modelFetch };
          void analyze(paper, snapshot, options, (message, percent) => Object.assign(job, { message, percent }), job.controller.signal)
            .then(async report => {
              if (job.controller.signal.aborted) throw fail('Analysis cancelled.', 409);
              await store.update(id, p => { p.report = report; });
              Object.assign(job, { state: 'done', percent: 100, message: 'Reading guide ready' });
            }).catch(error => Object.assign(job, { state: job.controller.signal.aborted ? 'cancelled' : 'error', message: error.status ? error.message : 'Analysis failed. Please try again.' }))
            .finally(() => active.delete(id));
          return reply(202, { jobId: job.id });
        }
        if (action === 'report' && method === 'POST') {
          if (active.has(id)) throw fail('Cancel the active analysis before importing a reading guide.', 409);
          const input = await readBody(2_000_000);
          const report = normalizeReport(input.report ?? input, paper.pages);
          report.language = input.language === 'en' ? 'en' : 'zh';
          report.importedAt = new Date().toISOString();
          await store.update(id, p => { p.report = report; });
          return reply(200, report);
        }
        if (action === 'explain' && method === 'POST') {
          const input = await readBody(20_000);
          const answer = await explain(paper, { ...config, fetchImpl: modelFetch }, input);
          const record = { id: uuid(), kind: input.kind || 'question', text: String(input.text || '').slice(0, 6000), question: String(input.question || '').slice(0, 4000), sectionId: String(input.sectionId || ''), sectionTitle: String(input.sectionTitle || '').slice(0, 300), createdAt: new Date().toISOString(), ...answer };
          await store.update(id, p => { if (record.kind === 'question') p.chat.push(record); else p.annotations.push(record); });
          return reply(200, record);
        }
        if (action === 'notes' && method === 'POST') {
          const input = await readBody(20_000);
          if (typeof input.note !== 'string' || !input.note.trim()) throw fail('Write a note first.');
          const evidence = validateEvidence(input.evidence, paper.pages).filter(item => item.verified);
          const record = { id: uuid(), kind: 'note', text: String(input.text || '').slice(0, 6000), question: '', answer: input.note.trim().slice(0, 12000), sectionId: String(input.sectionId || ''), createdAt: new Date().toISOString(), evidence };
          await store.update(id, p => p.annotations.push(record));
          return reply(201, record);
        }
        if (action === 'annotations' && annotationId && method === 'DELETE') {
          await store.update(id, p => { p.annotations = p.annotations.filter(a => a.id !== annotationId); });
          return reply(200, { deleted: true });
        }
      }

      throw fail('API route not found.', 404);
    }
  };
}
