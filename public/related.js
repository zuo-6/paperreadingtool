import { layoutMap, edgePath } from './map-layout.mjs';

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const uiStorage = window.PaperLensBackend?.uiStorage || localStorage;
const paperId = new URLSearchParams(location.search).get('paper');
const validId = /^[a-f0-9-]{36}$/.test(paperId || '');
const state = { data: null, paper: null, filter: 'all', expanded: new Set(), layout: null, svg: null, zoom: 1, autoFit: true, selected: null, job: null };
const node = (tag, className, text) => { const e = document.createElement(tag); if (className) e.className = className; if (text !== undefined) e.textContent = text; return e; };
const svgNode = (tag, attrs, text) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [k,v] of Object.entries(attrs)) e.setAttribute(k, v); if (text !== undefined) e.textContent = text; return e; };
async function api(path, options = {}) {
  if (window.PaperLensBackend) return window.PaperLensBackend.request(path, options);
  const response = await fetch(path, { ...options, headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers } });
  const data = await response.json();
  if (!response.ok) throw new Error(response.status === 404 ? '请重启本机服务以启用相关研究页面，再刷新重试。' : data.error || '请求失败，请重试。');
  return data;
}
function warning(message = '') { $('#researchWarning').textContent = message; $('#researchWarning').hidden = !message; }
function status(message) { $('#researchStatus').textContent = message; }
function filtered() { return { ...state.data, groups: state.data.groups.filter(g => state.filter === 'all' || g.relation === state.filter) }; }
function lines(text, length, max) {
  const result = []; let line = '';
  const measure = value => [...value].reduce((n, ch) => n + (/[^\u0000-\u00ff]/.test(ch) ? 2 : 1), 0);
  for (const word of String(text).split(/\s+/)) {
    if (measure(word) > length) {
      if (line) { result.push(line); line = ''; }
      for (const ch of word) { if (measure(line + ch) > length) { result.push(line); line = ''; } line += ch; }
    } else if (measure(line + ' ' + word) > length) { result.push(line); line = word; }
    else line = line ? line + ' ' + word : word;
  }
  if (line) result.push(line);
  if (result.length > max) return [...result.slice(0, max - 1), result[max - 1].slice(0, -1) + '…'];
  return result;
}
function renderMap() {
  const data = filtered(), stage = $('#mapStage'); stage.replaceChildren();
  $('#mapEmpty').hidden = !!data.groups.length;
  $('#emptyMessage').textContent = state.filter === 'topic' ? '还没有联网检索结果，点击“联网搜集”扩展相近研究。' : '未识别到编号参考文献，可以输入主题联网搜集。';
  state.layout = layoutMap(data, state.expanded);
  const { width, height, nodes, edges } = state.layout;
  const svg = svgNode('svg', { xmlns: 'http://www.w3.org/2000/svg', class: 'research-svg', viewBox: `0 0 ${width} ${height}`, role: 'group', 'aria-label': `${state.data.seed.title} 的相关研究思维导图` });
  svg.append(svgNode('title', {}, `${state.data.seed.title} · 相关研究`));
  for (const edge of edges) svg.append(svgNode('path', { d: edgePath(edge, nodes), class: `map-edge ${edge.relation}` }));
  for (const item of nodes) {
    const g = svgNode('g', { class: `map-node ${item.kind} ${item.relation || ''}${state.selected === item.id ? ' selected' : ''}`, transform: `translate(${item.x} ${item.y})`, role: 'button', tabindex: '0', 'aria-label': item.title, 'data-id': item.id });
    g.append(svgNode('title', {}, item.title), svgNode('rect', { width: item.width, height: item.height, rx: item.kind === 'seed' ? 12 : 7 }));
    const isRoot = item.kind === 'seed', centered = isRoot || item.kind === 'group' || item.kind === 'more';
    const titleLines = lines(item.title, isRoot ? 27 : item.kind === 'paper' ? 39 : 18, isRoot ? 3 : item.kind === 'paper' ? 2 : 1);
    const title = svgNode('text', { class: 'node-title', x: centered ? item.width / 2 : 13, y: isRoot ? 30 : item.kind === 'paper' ? 20 : item.height / 2 + 4, 'text-anchor': centered ? 'middle' : 'start' });
    titleLines.forEach((line, index) => title.append(svgNode('tspan', { x: centered ? item.width / 2 : 13, dy: index ? isRoot ? 20 : 15 : 0 }, line)));
    g.append(title);
    if (item.kind === 'paper') g.append(svgNode('text', { class: 'node-meta', x: 13, y: 55 }, `${item.year || '年份待核对'} · ${item.metadataVerified ? 'Crossref' : '原文提取'}`));
    if (isRoot) g.append(svgNode('text', { class: 'node-meta', x: item.width / 2, y: 95, 'text-anchor': 'middle' }, '当前论文'));
    const select = () => {
      if (item.kind === 'more') { state.expanded.add(item.groupId); renderMap(); return; }
      if (item.kind === 'group') { state.expanded.has(item.id) ? state.expanded.delete(item.id) : state.expanded.add(item.id); renderMap(); return; }
      showDetail(item.id);
    };
    g.addEventListener('click', select); g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(); } });
    svg.append(g);
  }
  stage.append(svg); state.svg = svg;
  if (state.autoFit) fit(); else scaleTo(state.zoom);
}
function scaleTo(zoom) {
  if (!state.svg) return;
  const viewport = $('#mapViewport'); state.zoom = Math.min(2, Math.max(.3, zoom));
  state.svg.style.width = `${state.layout.width * state.zoom}px`; state.svg.style.height = `${state.layout.height * state.zoom}px`;
  $('#mapStage').style.width = `${Math.max(viewport.clientWidth, state.layout.width * state.zoom)}px`;
  $('#mapStage').style.height = `${Math.max(viewport.clientHeight, state.layout.height * state.zoom)}px`;
  $('#zoomLabel').textContent = `${Math.round(state.zoom * 100)}%`;
}
function fit() {
  if (!state.layout) return;
  const viewport = $('#mapViewport'); state.autoFit = true;
  // Keep mobile labels readable; the canvas remains scrollable horizontally.
  scaleTo(Math.max(.65, Math.min(1, (viewport.clientWidth - 25) / state.layout.width, (viewport.clientHeight - 25) / state.layout.height)));
  viewport.scrollLeft = (viewport.scrollWidth - viewport.clientWidth) / 2; viewport.scrollTop = (viewport.scrollHeight - viewport.clientHeight) / 2;
}
function link(label, url, local = false) {
  let parsed; try { parsed = new URL(local && url.startsWith('/?') ? '.' + url : url, location.href); } catch { return null; }
  if (!['http:', 'https:'].includes(parsed.protocol)) return null;
  const a = node('a', '', label); a.href = parsed.href;
  if (!local) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
  return a;
}
function showDetail(id) {
  const body = $('#detailBody'); body.replaceChildren();
  const item = state.data.papers.find(p => p.id === id);
  state.selected = id;
  $$('.map-node').forEach(n => n.classList.toggle('selected', n.dataset.id === id));
  if (!item) {
    body.append(node('p', 'detail-label', '当前论文'), node('h2', '', state.data.seed.title), node('p', 'detail-reason', '实线连接本文引用的文献；虚线连接联网检索的主题相近文献。点击分组可展开更多论文。'));
    body.querySelector('h2').id = 'detailTitle';
    const back = link('返回阅读 →', `./?paper=${paperId}`, true); if (back) body.append(back);
  } else {
    body.append(node('p', 'detail-label', item.relation === 'reference' ? '本文引用' : '主题相近'));
    const title = node('h2', '', item.title); title.id = 'detailTitle'; body.append(title);
    body.append(node('p', 'detail-meta', [item.authors || '作者信息暂缺', [item.year, item.venue].filter(Boolean).join(' · ')].filter(Boolean).join('\n')));
    body.append(node('p', 'detail-reason', item.relation === 'reference' ? item.sourcePage ? `出现在本文第 ${item.sourcePage} 页的参考文献中。` : '其 DOI 出现在本文的 Crossref 参考文献记录中。' : `由“${state.data.query}”检索得到。仅表示题录与检索词相近，未确认引用或继承关系。`));
    body.append(node('p', 'detail-source', item.metadataVerified ? '题录来源：Crossref 注册记录。' : '题录来源：论文参考文献自动提取，标题、作者与年份尚未逐一核验。'));
    if (item.citation) body.append(node('blockquote', 'detail-citation', item.citation));
    if (item.doi) body.append(node('p', 'detail-meta', `DOI: ${item.doi}`));
    const links = node('div', 'detail-links');
    const original = link(item.url ? '打开论文 ↗' : '检索论文 ↗', item.url || `https://scholar.google.com/scholar?q=${encodeURIComponent(item.title)}`);
    const source = link(item.sourcePage ? '查看本文引用位置 →' : '核对题录来源 ↗', item.evidenceUrl, !!item.sourcePage);
    if (original) links.append(original); if (source) links.append(source); body.append(links);
  }
  $('#paperDetail').hidden = false;
  if (window.matchMedia('(max-width:760px)').matches) $('#paperDetail').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
function renderList() {
  const papers = filtered().groups.flatMap(g => g.papers), list = $('#researchList'); list.replaceChildren();
  $('#resultCount').textContent = `${papers.length} 篇`;
  for (const item of papers) {
    const b = node('button', 'research-list-item'); b.type = 'button';
    b.append(node('strong', '', item.title), node('small', '', [item.year || '年份待核对', item.relation === 'reference' ? '本文引用' : '主题相近', item.metadataVerified ? 'Crossref 题录' : '原文提取'].join(' · ')));
    b.addEventListener('click', () => { showDetail(item.id); $('#paperDetail').scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }); list.append(b);
  }
}
function render(data) {
  state.data = data; state.selected = null; $('#paperDetail').hidden = true;
  $('#seedTitle').textContent = data.seed.title;
  renderMap(); renderList();
  $('#exportMap').disabled = !data.papers.length; $('#exportReadingList').disabled = !data.papers.length;
  const count = data.papers.length;
  status(data.generatedAt ? `已整理 ${count} 篇 · ${data.online ? '已联网扩展' : '已整理原文参考文献'} · ${new Date(data.generatedAt).toLocaleString('zh-CN')}` : `识别 ${data.totalReferences} 条参考文献 · 展示较相关的 ${count} 篇 · 可联网扩展相近研究`);
  warning(data.warnings?.join('\n') || '');
}
function busy(value) {
  $('#collectButton').disabled = value; $('#researchQuery').disabled = value;
  $('#collectButton').textContent = value ? '正在搜集…' : '联网搜集'; $('#cancelSearch').hidden = !value;
  $('#searchForm').setAttribute('aria-busy', String(value));
}
const jobStorageKey = `paper-lens-related-job-${paperId}`;
async function poll(id) {
  try {
    const job = await api(`/api/jobs/${id}`);
    if (job.kind !== 'related' || job.paperId !== paperId) throw new Error('检索任务与当前论文不匹配。');
    if (job.state === 'running') { status(job.message); setTimeout(() => { if (state.job === id) poll(id); }, 1000); return; }
    uiStorage.removeItem(jobStorageKey); state.job = null; busy(false);
    if (job.state === 'done') { render(job.result); return; }
    warning(job.message); status(job.state === 'cancelled' ? '检索已取消，原有结果已保留。' : '检索未完成，原有结果已保留。');
  } catch (error) { state.job = null; uiStorage.removeItem(jobStorageKey); busy(false); warning(error.message); }
}
$('#searchForm').addEventListener('submit', async event => {
  event.preventDefault(); if (state.job || !state.paper) return;
  warning(); busy(true); status('正在从 Crossref 搜集相关文献…');
  try { const result = await api(`/api/papers/${paperId}/related`, { method: 'POST', body: JSON.stringify({ query: $('#researchQuery').value.trim() }) }); state.job = result.jobId; uiStorage.setItem(jobStorageKey, result.jobId); poll(result.jobId); }
  catch (error) { busy(false); warning(error.message); status('检索未启动，原有结果已保留。'); }
});
$('#cancelSearch').addEventListener('click', async () => {
  if (!state.job) return;
  try { await api(`/api/jobs/${state.job}`, { method: 'DELETE' }); status('正在取消…'); }
  catch (error) { warning(error.message); }
});
$$('[data-filter]').forEach(b => b.addEventListener('click', () => {
  state.filter = b.dataset.filter; state.autoFit = true;
  $$('[data-filter]').forEach(e => e.setAttribute('aria-pressed', String(e === b)));
  $('#paperDetail').hidden = true; renderMap(); renderList();
}));
$('#zoomIn').addEventListener('click', () => { state.autoFit = false; scaleTo(state.zoom + .15); });
$('#zoomOut').addEventListener('click', () => { state.autoFit = false; scaleTo(state.zoom - .15); });
$('#fitMap').addEventListener('click', fit);
$('#closeDetail').addEventListener('click', () => { $('#paperDetail').hidden = true; state.selected = null; $$('.map-node').forEach(n => n.classList.remove('selected')); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') { $('#paperDetail').hidden = true; $('#exportMenu').open = false; } });
document.addEventListener('click', e => { if (!e.target.closest('#exportMenu')) $('#exportMenu').open = false; });
window.addEventListener('resize', () => { if (state.autoFit) fit(); else scaleTo(state.zoom); });
let drag = null;
$('#mapViewport').addEventListener('pointerdown', e => {
  if (e.button !== 0 || e.pointerType === 'touch' || e.target.closest('.map-node')) return;
  const view = $('#mapViewport'); drag = { x: e.clientX, y: e.clientY, left: view.scrollLeft, top: view.scrollTop };
  view.setPointerCapture(e.pointerId); view.classList.add('dragging');
});
$('#mapViewport').addEventListener('pointermove', e => { if (drag) { $('#mapViewport').scrollLeft = drag.left - e.clientX + drag.x; $('#mapViewport').scrollTop = drag.top - e.clientY + drag.y; } });
for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) $('#mapViewport').addEventListener(event, () => { drag = null; $('#mapViewport').classList.remove('dragging'); });
function download(name, text, type) { const url = URL.createObjectURL(new Blob([text], { type })); const a = node('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); $('#exportMenu').open = false; }
function filename() { return (state.data.seed.title.replace(/[^\p{L}\p{N}_-]/gu, '-').slice(0, 70) || 'paper') + '-related'; }
$('#exportMap').addEventListener('click', () => {
  if (!state.svg) return;
  const svg = state.svg.cloneNode(true); svg.removeAttribute('style'); svg.setAttribute('width', state.layout.width); svg.setAttribute('height', state.layout.height);
  const css = '.map-edge{fill:none;stroke:#b9d0c1;stroke-width:1.5}.map-edge.topic{stroke:#c2d1e4;stroke-dasharray:5 4}.map-node rect{fill:white;stroke:#d5e2d9}.map-node.topic rect{stroke:#d5deea}.node-title{fill:#283a30;font:12px sans-serif}.node-meta{fill:#78817c;font:10px sans-serif}.seed rect{fill:#326b56;stroke:#326b56}.seed .node-title{fill:white;font-size:15px}.seed .node-meta{fill:#d5e6db}.group rect{fill:#edf4ef;stroke:none}.group.topic rect{fill:#eff3f9}.group .node-title{font-weight:600}';
  svg.prepend(svgNode('style', {}, css)); svg.prepend(svgNode('rect', { width: state.layout.width, height: state.layout.height, fill: 'white' }));
  download(`${filename()}.svg`, new XMLSerializer().serializeToString(svg), 'image/svg+xml;charset=utf-8');
});
$('#exportReadingList').addEventListener('click', () => {
  const escape = value => String(value || '').replace(/[\[\]\\]/g, '\\$&').replace(/\n/g, ' ');
  const content = [`# ${state.data.seed.title} · 相关研究`, '', `检索词：${state.data.query}`, `整理时间：${state.data.generatedAt || '从本机原文提取'}`, '', '主题相近不表示引用关系。原文提取的题录需对照来源核验。', ''];
  for (const group of state.data.groups) {
    content.push(`## ${group.title}`, '', group.description, '');
    for (const item of group.papers) content.push(`- ${escape(item.title)}${item.year ? ` (${item.year})` : ''}`, `  - 作者：${escape(item.authors) || '暂缺'}`, `  - 来源：${item.source}${item.sourcePage ? `，本文第 ${item.sourcePage} 页` : ''}；${item.metadataVerified ? '注册题录' : '自动提取，待核对'}`, ...(item.url ? [`  - [论文链接](${encodeURI(item.url).replace(/\)/g, '%29')})`] : []), '');
  }
  download(`${filename()}.md`, content.join('\n'), 'text/markdown;charset=utf-8');
});
async function init() {
  if (!validId) { status('请先选择一篇论文。'); $('#seedTitle').textContent = '从阅读页的“相关研究”进入'; $('#mapEmpty').hidden = false; return; }
  $('#backLink').href = `./?paper=${paperId}`;
  try {
    const [paper, related] = await Promise.all([api(`/api/papers/${paperId}`), api(`/api/papers/${paperId}/related`)]);
    state.paper = paper; $('#researchQuery').value = related.query; render(related); busy(false);
    const job = uiStorage.getItem(jobStorageKey); if (job) { state.job = job; busy(true); poll(job); }
  } catch (error) { $('#seedTitle').textContent = '暂时无法载入相关研究'; status('载入失败'); warning(error.message); $('#mapEmpty').hidden = false; }
}
init();
