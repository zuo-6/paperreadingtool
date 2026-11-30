import { sha256 } from './sha256.mjs';
import { fail } from './paper-core.mjs';

const clean = (value, max = 1200) => String(value ?? '').replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim().slice(0, max);
const normalized = value => clean(value).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
export function normalizeDoi(value) {
  const doi = String(value || '').trim().replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i, '').replace(/[.,;]+$/, '');
  return /^10\.\d{4,9}\/[^\s<>"?#]+$/i.test(doi) ? doi.toLowerCase() : '';
}
function sourceDoi(paper) {
  const opening = paper.pages.slice(0, 2).map(p => p.text).join('\n').split(/(?:^|\n)\s*(?:references|bibliography|参考文献)\s*(?:\n|$)/i)[0];
  return normalizeDoi(opening.match(/10\.\d{4,9}\/[^\s<>]+/i)?.[0]);
}
function identify(item) {
  return { ...item, id: sha256(item.doi || normalized(item.title)).slice(0, 16) };
}
export function topicQuery(paper) {
  return clean(paper.title, 220).replace(/^(?:a\s+|an\s+)?(?:comprehensive\s+)?(?:review|survey|overview)\s+(?:on|of)\s+/i, '').replace(/:\s*(?:a\s+)?(?:review|survey|overview).*$/i, '').trim() || paper.title;
}
const stop = new Set('the a an of on for and with in to by from review survey overview comprehensive recent advances using based'.split(' '));
function words(text) { return new Set(clean(text).toLowerCase().replace(/multi[\s-]*view/g, 'multiview').match(/[\p{L}\p{N}]{3,}/gu)?.filter(w => !stop.has(w)) || []); }
function similarity(a, b) {
  const left = words(a), right = words(b);
  const weight = word => ['learning', 'method', 'methods', 'study', 'analysis', 'research', 'model', 'models'].includes(word) ? .3 : 1;
  return [...left].filter(w => right.has(w)).reduce((n, w) => n + weight(w), 0) / Math.max(1, [...left].reduce((n, w) => n + weight(w), 0));
}

// Numbered references only: retain the exact citation and source page so PDF
// extraction can be checked. Do not invent missing titles, DOI values, or authors.
export function extractReferences(paper) {
  const parts = []; let offset = 0, started = false;
  for (const page of paper.pages) {
    // Running headers/footers can appear between references in PDF extraction.
    // Remove only lines that repeat this paper's title with an author/page marker.
    let text = page.text.split('\n').filter(line => !(normalized(line).includes(normalized(paper.title)) && (/\bet al\b/i.test(line) || /\s\d{1,3}\s*$/.test(line)))).join('\n');
    if (!started) {
      const heading = /(?:^|\n)\s*(?:references|bibliography|参考文献)\s*(?:\n|$)/i.exec(text);
      if (!heading) continue;
      text = text.slice(heading.index + heading[0].length); started = true;
    }
    parts.push({ text, start: offset, page: page.number }); offset += text.length + 1;
  }
  if (!parts.length) return [];
  const text = parts.map(p => p.text).join('\n');
  const markers = [...text.matchAll(/^\s*(?:\[(\d{1,3})\]|(\d{1,3})[.)])\s*(?=\S|$)/gm)];
  if (!markers.length) return [];
  const trailing = markers[0].index > 60 && !markers[0][1];
  const results = [];
  for (let i = 0; i < markers.length && results.length < 180; i++) {
    const marker = markers[i];
    const start = trailing ? (i ? markers[i - 1].index + markers[i - 1][0].length : 0) : marker.index + marker[0].length;
    const end = trailing ? marker.index : (markers[i + 1]?.index ?? text.length);
    const raw = clean(text.slice(start, end).replace(/-\s*\n\s*/g, '-'), 1800);
    const parsed = /^(.{3,300}?)\.\s+(.{8,500}?)\.\s+(.+)$/u.exec(raw);
    if (!parsed || !/\b(?:19|20)\d{2}\b/.test(parsed[3]) || raw.length > 1600) continue;
    const [, authors, title, venue] = parsed;
    if (title.length < 12 || normalized(title).includes(normalized(paper.title))) continue;
    const doi = normalizeDoi(raw.match(/10\.\d{4,9}\/[^\s<>]+/i)?.[0]);
    const arxiv = raw.match(/arxiv\s*:?\s*(\d{4}\.\d{4,5}(?:v\d+)?)/i)?.[1];
    const position = start + (text.slice(start, end).search(/\S/) < 0 ? 0 : text.slice(start, end).search(/\S/));
    const sourcePage = parts.findLast(p => p.start <= position)?.page;
    results.push(identify({ title: clean(title, 350), authors: clean(authors, 300), year: Number(venue.match(/\b((?:19|20)\d{2})\b/)?.[1]) || null, venue: clean(venue, 300), doi,
      url: doi ? `https://doi.org/${doi}` : arxiv ? `https://arxiv.org/abs/${arxiv}` : '',
      relation: 'reference', source: '论文参考文献', metadataVerified: false, sourcePage, citation: raw,
      evidenceUrl: `/?paper=${paper.id}&source=${sourcePage}`, referenceNumber: Number(marker[1] || marker[2]) }));
  }
  return results;
}

function dedupe(items, seed) {
  const titles = new Set(), dois = new Set(); const result = [];
  for (const item of items) {
    const title = normalized(item.title);
    if (!title || title === normalized(seed.title) || (item.doi && item.doi === seed.doi) || titles.has(title) || (item.doi && dois.has(item.doi))) continue;
    titles.add(title); if (item.doi) dois.add(item.doi); result.push(item);
  }
  return result;
}
function overview(title) { return /survey|review|overview|综述|进展/i.test(title); }
export function buildRelated(paper, items = extractReferences(paper), extra = {}) {
  const seed = { title: paper.title, doi: sourceDoi(paper) };
  const sorted = dedupe(items, seed).sort((a, b) => similarity(seed.title, b.title) - similarity(seed.title, a.title) || (b.year || 0) - (a.year || 0));
  const groups = [
    { id: 'reference-surveys', title: '引用的综述', relation: 'reference', description: '本文参考文献中的综述与领域概览。', papers: sorted.filter(p => p.relation === 'reference' && overview(p.title)).slice(0, 6) },
    { id: 'reference-methods', title: '引用的方法', relation: 'reference', description: '本文参考文献中的方法与应用研究。', papers: sorted.filter(p => p.relation === 'reference' && !overview(p.title)).slice(0, 8) },
    { id: 'topic-surveys', title: '相近综述', relation: 'topic', description: '按检索词匹配的综述，未确认与本文有引用关系。', papers: sorted.filter(p => p.relation === 'topic' && overview(p.title)).slice(0, 6) },
    { id: 'topic-methods', title: '相近研究', relation: 'topic', description: '按检索词匹配的方法与应用，未确认与本文有引用关系。', papers: sorted.filter(p => p.relation === 'topic' && !overview(p.title)).slice(0, 8) }
  ].filter(g => g.papers.length);
  return { version: 1, paperId: paper.id, seed, query: topicQuery(paper), generatedAt: null, online: false, warnings: [], ...extra,
    groups, papers: groups.flatMap(g => g.papers), totalReferences: sorted.filter(p => p.relation === 'reference').length };
}
function fromCrossref(record, relation = 'topic') {
  const doi = normalizeDoi(record.DOI), title = clean(record.title?.[0], 350);
  if (!doi || !title) return null;
  const dates = record.published || record['published-print'] || record['published-online'] || record.issued;
  return identify({ title, doi, url: `https://doi.org/${doi}`, year: Number(dates?.['date-parts']?.[0]?.[0]) || null,
    authors: (record.author || []).slice(0, 8).map(a => clean([a.given, a.family].filter(Boolean).join(' ') || a.name, 80)).filter(Boolean).join(', '),
    venue: clean(record['container-title']?.[0], 250), relation, source: 'Crossref', metadataVerified: true,
    evidenceUrl: `https://api.crossref.org/works/${encodeURIComponent(doi)}` });
}
async function registry(path, signal, fetchImpl) {
  try {
    const response = await fetchImpl(`https://api.crossref.org${path}`, { signal, redirect: 'error', headers: { Accept: 'application/json', 'User-Agent': 'PaperLens/0.1 (local research workspace)' } });
    if (!response.ok) throw fail(response.status === 429 ? '文献检索服务繁忙，请稍后重试。' : `文献检索服务返回 HTTP ${response.status}。`, 502);
    if (Number(response.headers?.get('content-length')) > 8_000_000) throw fail('文献检索结果过大，请缩小检索范围。', 502);
    return (await response.json()).message;
  } catch (error) {
    if (error.status) throw error;
    if (signal.aborted && signal.reason?.name === 'AbortError') throw fail('已取消文献检索。', 409);
    const denied = [error.cause, ...(error.cause?.errors || [])].some(e => ['EACCES', 'EPERM'].includes(e?.code));
    throw fail(denied ? '当前服务的运行环境阻止联网。请在自己的命令窗口启动服务后重试。' : '暂时无法连接文献检索服务，请检查网络后重试。', 502);
  }
}

export async function collectRelated(paper, options = {}, { signal, fetchImpl = fetch } = {}) {
  if (signal?.aborted) throw fail('已取消文献检索。', 409);
  const query = clean(options.query || topicQuery(paper), 220);
  if (query.length < 3) throw fail('请输入至少 3 个字符的检索词。');
  const combined = signal ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000);
  const references = extractReferences(paper), doi = sourceDoi(paper);
  const warnings = [];
  const requests = [registry(`/works?${new URLSearchParams({ 'query.bibliographic': query, rows: '24' })}`, combined, fetchImpl)];
  if (doi) requests.push(registry(`/works/${encodeURIComponent(doi)}`, combined, fetchImpl));
  const responses = await Promise.allSettled(requests);
  if (signal?.aborted) throw fail('已取消文献检索。', 409);
  const records = responses[0].status === 'fulfilled' ? (responses[0].value.items || []).filter(r => ['journal-article', 'proceedings-article', 'posted-content'].includes(r.type)).map(r => fromCrossref(r)).filter(Boolean) : [];
  if (responses[0].status === 'rejected') warnings.push(responses[0].reason.message);
  if (doi && responses[1].status === 'rejected') warnings.push('未取得本文的在线参考文献记录，仍保留原文提取结果。');
  const candidateSeed = responses[1]?.status === 'fulfilled' ? responses[1].value : null;
  const seedRecord = candidateSeed && normalized(candidateSeed.title?.[0]) === normalized(paper.title) ? candidateSeed : null;
  if (candidateSeed && !seedRecord) warnings.push('DOI 记录的标题与本文不一致，未采用该记录的引用关系。');
  // Only label registry results as references when the seed's deposited reference
  // list contains their DOI. Search relevance is never a citation claim.
  const cited = new Set((seedRecord?.reference || []).map(r => normalizeDoi(r.DOI)).filter(Boolean));
  for (const item of records) if (cited.has(item.doi)) item.relation = 'reference';
  // Resolve at most four additional references; keep public API concurrency low.
  const known = new Set(records.map(p => p.doi));
  for (const referenceDoi of [...cited].filter(id => !known.has(id)).slice(0, 4)) {
    if (combined.aborted) break;
    try { const item = fromCrossref(await registry(`/works/${encodeURIComponent(referenceDoi)}`, combined, fetchImpl), 'reference'); if (item) records.push(item); }
    catch { if (!warnings.includes('部分参考文献未能补全元数据。')) warnings.push('部分参考文献未能补全元数据。'); }
  }
  if (signal?.aborted) throw fail('已取消文献检索。', 409);
  for (const item of records) {
    const original = references.find(ref => normalized(ref.title) === normalized(item.title) || (ref.doi && ref.doi === item.doi));
    if (original) Object.assign(item, { relation: 'reference', sourcePage: original.sourcePage, citation: original.citation, referenceNumber: original.referenceNumber, registryUrl: item.evidenceUrl, evidenceUrl: original.evidenceUrl });
  }
  if (!records.length && !references.length) throw fail(warnings[0] || '未找到匹配文献，请换一个更具体的检索词。', 502);
  return buildRelated(paper, [...records, ...references], { query, online: responses[0].status === 'fulfilled', generatedAt: new Date().toISOString(), warnings });
}
