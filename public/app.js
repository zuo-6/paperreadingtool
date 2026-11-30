import { renderSourceReader } from './source-reader.mjs';
import { mountReadingProgress } from './reading-progress.mjs';

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const uiStorage = window.PaperLensBackend?.uiStorage || localStorage;
const state = { papers: [], paper: null, view: 'guide', config: {}, importType: 'text', selection: null, job: null, sourcePage: 1, sourceEvidence: null, busy: false, options: { language: 'zh', level: 'intermediate', goal: '' } };
let toastTimer, loadSequence = 0, dragDepth = 0, importing = false, disposeSourceReader, disposeReadingProgress;
function el(tag, className, content) { const node = document.createElement(tag); if (className) node.className = className; if (content !== undefined) node.textContent = content; return node; }
function button(text, className, action) { const node = el('button', className, text); node.type = 'button'; node.addEventListener('click', action); return node; }
function toast(message, error = false, persistent = false) { $('#toast').setAttribute('role', error ? 'alert' : 'status'); $('#toast').textContent = message; $('#toast').classList.toggle('error', error); $('#toast').hidden = false; clearTimeout(toastTimer); if (!persistent) toastTimer = setTimeout(() => { $('#toast').hidden = true; }, error ? 11000 : 5000); }
async function api(path, options = {}) {
  if (window.PaperLensBackend) return window.PaperLensBackend.request(path, options);
  const response = await fetch(path, { ...options, headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers } });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
  return data;
}
const post = (path, data) => api(path, { method: 'POST', body: JSON.stringify(data) });
function showDialog(id) { const dialog = $(`#${id}`); if (!dialog.open) dialog.showModal(); }
function closeDialog(id) { $(`#${id}`).close(); }
function referenceLabel(page) { return state.paper.sourceType === 'text' ? `文本段 ${page}` : `第 ${page} 页`; }
function setLibraryExpanded(expanded) {
  $('#leftRail').classList.toggle('library-collapsed', !expanded);
  $('#toggleLibrary').setAttribute('aria-expanded', expanded);
  $('#toggleLibrary').textContent = expanded ? '收起论文库' : '展开论文库';
}
function showPaper(paper) {
  if (paper.id !== state.paper?.id) setLibraryExpanded(false);
  state.paper = paper;
  state.view = 'guide';
  state.selection = null;
  uiStorage.setItem('paper-lens-current', paper.id);
  $('#selectionBar').hidden = true;
  render();
}
function setConnection(config) {
  state.config = config;
  $('#questionSubmit').hidden = !config.configured;
  $('#offlineQuestion').hidden = !!config.configured;
  $('#settingsButton').textContent = config.configured ? `${config.model.length > 23 ? config.model.slice(0, 21) + '…' : config.model}` : '模型设置';
  $('#settingsButton').title = config.configured ? '配置已保存 · 点击修改模型设置' : '配置模型 API';
  $('#settingsButton').classList.toggle('connected', config.configured);
}
async function refreshLibrary() { state.papers = await api('/api/papers'); renderLibrary(); }
function renderLibrary() {
  const library = $('#library'); library.replaceChildren(); $('#paperCount').textContent = state.papers.length;
  if (!state.papers.length) library.append(el('p', 'library-empty', '还没有论文'));
  for (const p of state.papers) {
    const item = button('', `library-item${state.paper?.id === p.id ? ' active' : ''}`, () => openPaper(p.id));
    item.append(el('strong', '', p.demo ? '示例 · 间隔练习研究' : p.title), el('small', '', `${p.pageCount} ${p.sourceType === 'text' ? '段文本' : '页'} · ${p.hasReport ? '已解读' : '待解读'}`));
    if (state.paper?.id === p.id) item.setAttribute('aria-current', 'page');
    library.append(item);
  }
}
async function openPaper(id) {
  const sequence = ++loadSequence;
  try {
    const paper = await api(`/api/papers/${id}`);
    if (sequence !== loadSequence) return;
    showPaper(paper);
    window.scrollTo({ top: 0, behavior: 'instant' });
  } catch (error) { toast(error.message, true); }
}
function render() {
  const hasPaper = !!state.paper;
  $('.workspace').classList.toggle('has-paper', hasPaper);
  $('#welcome').hidden = hasPaper; $('#paperWorkspace').hidden = !hasPaper; $('#rightRail').hidden = !hasPaper;
  if (hasPaper) $('#relatedLink').href = `./related.html?paper=${state.paper.id}`;
  if (!hasPaper) { setLibraryExpanded(true); disposeReadingProgress?.(); disposeReadingProgress = null; $('#readingProgress').hidden = true; disposeSourceReader?.(); disposeSourceReader = null; $('#selectionBar').hidden = true; state.selection = null; }
  renderLibrary(); renderMap();
  if (hasPaper) { renderReader(); renderMargins(); }
  renderJob();
}
function renderMap() {
  const report = state.paper?.report; $('#mapContainer').hidden = !report;
  if (report) $('#mapContainer').open = true;
  const map = $('#readingMap'); map.replaceChildren();
  if (!report) return;
  const entries = [{ id: 'purpose', title: report.language === 'en' ? 'What is this work for?' : '这项研究要解决什么？' }, { id: 'conclusion', title: report.language === 'en' ? 'The central conclusion' : '核心结论' }, ...report.sections.map(s => ({ id: s.id, title: s.title })), { id: 'questions', title: report.language === 'en' ? 'Questions to carry forward' : '继续追问' }];
  for (const entry of entries) {
    const link = el('a', '', entry.title); link.href = `#${entry.id}`;
    link.addEventListener('click', () => { if (state.view !== 'guide') { state.view = 'guide'; renderReader(); } $$('#readingMap a').forEach(a => a.classList.toggle('active', a === link)); });
    map.append(link);
  }
}
function markedParagraph(text, sectionId, className = '') {
  const node = el('p', className); const annotations = state.paper.annotations.filter(a => a.sectionId === sectionId && a.text && text.includes(a.text));
  let offset = 0;
  const matches = annotations.map(a => ({ ...a, start: text.indexOf(a.text) })).sort((a, b) => a.start - b.start);
  for (const match of matches) {
    if (match.start < offset) continue;
    node.append(document.createTextNode(text.slice(offset, match.start)));
    const mark = el('mark', 'annotation-highlight', match.text); mark.title = match.answer.slice(0, 200); node.append(mark);
    offset = match.start + match.text.length;
  }
  node.append(document.createTextNode(text.slice(offset))); return node;
}
function section(id, title, number) {
  const node = el('section'); node.id = id;
  if (number) node.append(el('span', 'section-number', number));
  node.append(el('h2', '', title)); return node;
}
function svgNode(tag, attributes, text) { const node = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value); if (text !== undefined) node.textContent = text; return node; }
function wrapLabel(text, length) {
  const chars = [...String(text)]; const lines = []; let line = ''; let width = 0;
  for (const char of chars) { const w = /[^\u0000-\u00ff]/.test(char) ? 2 : 1; if (width + w > length) { lines.push(line); line = ''; width = 0; } line += char; width += w; }
  if (line) lines.push(line); return lines;
}
function renderDiagram(data, compact = false) {
  if (!data?.nodes?.length) return document.createDocumentFragment();
  const figure = el('figure', `svg-figure${compact ? ' concept-visual' : ''}`); figure.append(el('figcaption', '', data.title));
  const width = 540, boxX = 45, boxW = 450; let y = 12;
  const svg = svgNode('svg', { role: 'img', 'aria-label': data.title || 'Mechanism diagram' });
  for (let i = 0; i < data.nodes.length; i++) {
    const item = data.nodes[i]; const labels = wrapLabel(item.label, 45); const details = wrapLabel(item.detail, 64);
    const height = Math.max(65, 25 + labels.length * 21 + details.length * 17);
    svg.append(svgNode('rect', { x: boxX, y, width: boxW, height, rx: 5, class: 'diagram-box' }));
    labels.forEach((line, j) => svg.append(svgNode('text', { x: width / 2, y: y + 25 + j * 21, 'text-anchor': 'middle', class: 'diagram-label' }, line)));
    details.forEach((line, j) => svg.append(svgNode('text', { x: width / 2, y: y + 26 + labels.length * 21 + j * 17, 'text-anchor': 'middle', class: 'diagram-detail' }, line)));
    y += height;
    if (i < data.nodes.length - 1) {
      svg.append(svgNode('path', { d: `M270 ${y + 5} V${y + 24} m-5 -5 l5 5 5 -5`, class: 'diagram-arrow' })); y += 32;
    }
  }
  svg.setAttribute('viewBox', `0 0 ${width} ${y + 12}`); figure.append(svg);
  figure.append(el('p', 'read-guide', `${state.paper.report?.language === 'en' ? 'How to read this: ' : '这张图怎么读：'}${data.guide || 'Follow the arrows through the mechanism.'}`)); return figure;
}
function citationLabel(item) {
  return [item.page ? referenceLabel(item.page) : '出处待核对', item.locator].filter(Boolean).join(' · ');
}
function evidenceList(items, inline = false) {
  if (!items?.length) return document.createDocumentFragment();
  const list = el(inline ? 'div' : 'details', inline ? 'conclusion-evidence' : 'evidence-list');
  if (!inline) list.append(el('summary', '', `原文依据 · ${items.length}${items.some(item => !item.verified) ? ' · 含待核对引用' : ''}`));
  for (const item of items) {
    const row = el('div', 'evidence-item'); const head = el('div', 'evidence-head');
    if (item.page) head.append(button(`${citationLabel(item)} · 查看原文 ↗`, 'evidence-button', () => openSource(item.page, item)));
    else head.append(el('span', 'evidence-basis', citationLabel(item)));
    const bases = { reported: '论文报告', interpretation: '作者解释', inference: '读者推断' };
    head.append(el('span', 'evidence-basis', bases[item.basis] || item.basis), el('span', item.verified ? 'evidence-basis' : 'unverified', item.verified ? '✓ 引文已匹配' : '引文待核对'));
    row.append(head);
    if (!inline && item.claim) row.append(el('p', 'evidence-claim', item.claim));
    if (!inline && item.quote) row.append(el('blockquote', '', item.quote));
    list.append(row);
  }
  return list;
}
function renderReader(sourcePage) {
  disposeReadingProgress?.(); disposeReadingProgress = null;
  queueMicrotask(() => {
    disposeReadingProgress?.();
    if (state.paper) disposeReadingProgress = mountReadingProgress({ reader: $('#reader'), paper: state.paper, view: state.view, storage: uiStorage });
  });
  disposeSourceReader?.(); disposeSourceReader = null;
  const reader = $('#reader'); reader.replaceChildren();
  reader.classList.toggle('is-source', state.view === 'source');
  $$('[data-view]').forEach(b => b.setAttribute('aria-selected', b.dataset.view === state.view));
  if (!state.paper) return;
  const p = state.paper; const report = p.report;
  const header = el('header');
  const title = el('h1', '', state.view === 'source' ? p.title : report?.title || p.title);
  title.tabIndex = -1;
  header.append(title);
  const meta = el('div', 'paper-meta');
  meta.append(el('span', '', `${p.pages.length} ${p.sourceType === 'text' ? '段文本' : '页'}`), el('span', '', report ? '解读已保存' : '原文已导入'));
  if (p.demo) {
    const link = el('a', 'demo-attribution', '示例论文 · Kornmeier 等，PLOS ONE · CC BY ↗');
    link.href = p.sourceUrl; link.target = '_blank'; link.rel = 'noopener noreferrer';
    meta.replaceChildren(link);
    if (state.view === 'guide') meta.append(el('span', '', '无需模型即可核对原文'));
  }
  header.append(meta); reader.append(header);
  if (state.view === 'source') return renderSourceView(reader, sourcePage);
  if (state.view === 'notes') return renderNotebook(reader);
  if (!report) {
    renderSetup(reader);
    const preview = el('details', 'source-preview');
    preview.append(el('summary', '', '预览原文'), el('p', 'source-summary', p.pages[0].text.slice(0, 1100) + (p.pages[0].text.length > 1100 ? '…' : '')), button('阅读完整原文 →', 'text-button', () => { state.view = 'source'; renderReader(); })); reader.append(preview);
    return;
  }
  const en = report.language === 'en';
  const purpose = el('div'); purpose.id = 'purpose'; purpose.append(el('span', 'purpose-label', en ? 'RESEARCH PURPOSE' : '研究目的'), markedParagraph(report.purpose, 'purpose', 'purpose-statement'));
  reader.append(purpose, renderDiagram(report.overview));
  const conclusion = section('conclusion', en ? 'The central conclusion' : '核心结论');
  conclusion.append(markedParagraph(report.conclusion, 'conclusion'), evidenceList(report.conclusionEvidence, true));
  if (!report.conclusionEvidence?.length) conclusion.append(el('p', 'conclusion-source-hint', '核心结论暂无单独引文，可查看各章节的原文依据。'));
  reader.append(conclusion);
  report.sections.forEach((s, index) => {
    const node = section(s.id, s.title, `${String(index + 1).padStart(2, '0')} / ${s.lens.toUpperCase()}`);
    for (const paragraph of s.paragraphs) node.append(markedParagraph(paragraph, s.id));
    for (const term of s.terms) {
      const termNode = el('div', 'term-bridge'); termNode.append(el('strong', '', term.term), markedParagraph(term.meaning, s.id), markedParagraph(term.intuition, s.id, 'term-intuition')); node.append(termNode);
    }
    for (const formula of s.formulas) {
      const card = el('div', 'formula-card'); card.setAttribute('aria-label', 'Formula explanation');
      card.append(el('div', 'formula-card__label', en ? 'FORMULA, UNPACKED' : '公式拆解'), el('div', 'formula-card__equation', formula.equation), el('p', 'formula-card__caption', formula.question));
      const legend = el('dl', 'formula-legend');
      for (const variable of formula.variables) { const row = el('div', 'formula-legend__row'); row.append(el('dt', 'formula-symbol', variable.symbol), el('dd', '', variable.meaning)); legend.append(row); }
      card.append(legend, el('div', 'formula-card__intuition', formula.intuition)); node.append(card);
    }
    if (s.diagram) node.append(renderDiagram(s.diagram, true));
    if (s.limitations.length) { const limits = el('div', 'limitations'); limits.append(el('strong', '', en ? 'Boundary of the claim' : '证据与适用边界')); s.limitations.forEach(t => limits.append(el('p', '', t))); node.append(limits); }
    if (!s.evidence.length) node.append(el('p', 'unsupported-warning', en ? 'No direct source quotation is attached to this section. Check its claims against the paper.' : '本节没有附带直接原文引述，请对照论文核查其中的判断。'));
    node.append(evidenceList(s.evidence)); reader.append(node);
  });
  const questions = section('questions', en ? 'Questions to carry forward' : '继续追问', 'NEXT');
  const list = el('ul', 'quiet-list'); report.questions.forEach(q => { const item = el('li'); item.append(button(q, 'text-button', () => { showDialog('assistantDialog'); $('#questionInput').value = q; $('#questionInput').focus(); })); list.append(item); }); questions.append(list); reader.append(questions);
  const reanalysis = el('div', 'reanalysis'); const details = el('details'); details.append(el('summary', '', '调整目标，重新解读')); renderSetup(details); reanalysis.append(details); reader.append(reanalysis);
}
function renderSetup(parent) {
  const box = el('form', 'analysis-setup'); box.append(el('h2', '', state.paper.report ? '重新解读' : '开始读这篇论文'));
  const preferences = el('details', 'reading-preferences'); preferences.append(el('summary', '', '阅读偏好'));
  const grid = el('div', 'setup-grid');
  const languageField = el('div'); const languageLabel = el('label', '', '解读语言'); languageLabel.htmlFor = 'guideLanguage';
  const language = el('select'); language.id = 'guideLanguage';
  for (const [value, text] of [['zh', '中文（保留英文术语）'], ['en', 'English']]) { const option = el('option', '', text); option.value = value; language.append(option); }
  language.value = state.options.language; language.addEventListener('change', () => { state.options.language = language.value; }); languageField.append(languageLabel, language);
  const levelField = el('div'); const levelLabel = el('label', '', '知识背景'); levelLabel.htmlFor = 'readerLevel'; const level = el('select'); level.id = 'readerLevel';
  for (const [value, text] of [['beginner', '刚接触这个领域'], ['intermediate', '了解基础知识'], ['advanced', '研究或实践经验']]) { const option = el('option', '', text); option.value = value; level.append(option); }
  level.value = state.options.level; level.addEventListener('change', () => { state.options.level = level.value; }); levelField.append(levelLabel, level); grid.append(languageField, levelField); preferences.append(grid);
  const goalLabel = el('label', '', '阅读目标（选填）'); goalLabel.htmlFor = 'readingGoal'; const goal = el('input'); goal.id = 'readingGoal'; goal.maxLength = 2000; goal.placeholder = '例如：理解公式，评估能否复现'; goal.value = state.options.goal; goal.addEventListener('input', () => { state.options.goal = goal.value; }); preferences.append(goalLabel, goal); box.append(preferences);
  const actions = el('div', 'setup-actions'); const submit = el('button', state.config.configured ? 'primary-button' : 'secondary-button', state.config.configured ? '生成解读' : '配置模型'); submit.type = 'submit'; submit.disabled = state.job?.paperId === state.paper.id && state.job.state === 'running';
  if (!state.paper.report) actions.append(button('开始读原文', state.config.configured ? 'secondary-button' : 'primary-button', () => openSourceView()));
  actions.append(submit); box.append(actions);
  if (!state.config.configured) {
    box.append(el('p', 'setup-help', '原文阅读和笔记可以直接使用。已有解读，或想用 Codex 生成解读？'));
    const alternatives = el('div', 'setup-alternatives');
    alternatives.append(button('导出阅读提示词', 'text-button', downloadPrompt), button('导入解读 JSON', 'text-button', () => $('#reportFile').click()));
    box.append(alternatives);
  } else box.append(el('p', 'setup-help', '将梳理研究问题、方法与证据。长论文需要几分钟，会消耗 API 额度。'));
  if (state.paper.report) box.append(el('p', 'setup-help', '重新生成将替换当前解读，笔记会保留。'));
  box.addEventListener('submit', async event => { event.preventDefault(); if (!state.config.configured) { openSettings(); return; } await startAnalysis(); }); parent.append(box);
}
function openSourceView(page) {
  state.view = 'source';
  renderReader(page);
  $('#reader').scrollIntoView({ block: 'start' });
}
function renderSourceView(parent, initialPage) {
  disposeSourceReader = renderSourceReader(parent, { paper: state.paper, initialPage, attach: async file => {
    const paperId = state.paper.id;
    try {
      const payload = await filePayload(file);
      if (payload.type !== 'pdf') throw new Error('请选择原始 PDF 文件。');
      await post(`/api/papers/${paperId}/pdf`, { base64: payload.base64 });
      if (state.paper?.id === paperId) { state.paper.sourcePdf = payload.base64; renderReader(); }
      toast('原 PDF 已补传，解读和笔记已保留。');
    } catch (error) { toast(error.message, true); }
  } });
}
function annotationNode(record, full = false) {
  const node = el('div', full ? 'notebook-item paper-annotation' : 'paper-annotation'); const head = el('div', 'annotation-heading');
  const labels = { term: '概念解释', logic: '逻辑梳理', diagram: '图解', note: '我的笔记', question: '提问' };
  head.append(el('span', '', labels[record.kind] || 'NOTE'));
  if (record.kind !== 'question') head.append(button('×', '', async () => { try { await api(`/api/papers/${state.paper.id}/annotations/${record.id}`, { method: 'DELETE' }); state.paper.annotations = state.paper.annotations.filter(a => a.id !== record.id); render(); } catch (e) { toast(e.message, true); } }));
  node.append(head);
  if (record.text) node.append(el('blockquote', 'annotation-quote', record.text));
  if (record.question) node.append(el('p', 'annotation-question', record.question));
  node.append(el('div', 'paper-answer-note', record.answer));
  if (record.diagram) node.append(renderDiagram(record.diagram, true));
  if (full) node.append(evidenceList(record.evidence, record.kind === 'note'));
  else if (record.evidence?.length) {
    const first = record.evidence[0]; node.append(button(`${first.page ? referenceLabel(first.page) : 'Evidence'} · ${first.verified ? 'quote matched' : 'check quote'} ↗`, 'text-button', () => { if (first.page) openSource(first.page, first); }));
  }
  return node;
}
function renderNotebook(parent) {
  parent.append(el('p', 'source-summary', '提问、划词解释与自己的笔记，都在这里。'));
  parent.append(button('写笔记', 'secondary-button', () => { showDialog('assistantDialog'); $('.note-composer').open = true; $('#noteInput').focus(); }));
  const records = [...state.paper.annotations, ...state.paper.chat].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  if (!records.length) parent.append(el('p', 'notebook-empty', '还没有笔记。可以记下想法，或选中一段文字提问。'));
  records.forEach(record => parent.append(annotationNode(record, true)));
}
function renderMargins() {
  const notes = $('#marginNotes'); notes.replaceChildren();
  const records = [...state.paper.annotations, ...state.paper.chat].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 3);
  records.forEach(record => notes.append(annotationNode(record)));
  if (state.busy) notes.append(el('p', 'busy-label', '正在查阅原文…'));
  if (state.paper.annotations.length + state.paper.chat.length > 3) notes.append(button('查看全部笔记 →', 'text-button', () => { closeDialog('assistantDialog'); state.view = 'notes'; renderReader(); $('#reader').scrollIntoView({ block: 'start' }); }));
}
function matchedQuote(text, quote) {
  if (!quote) return null;
  const terms = quote.trim().split(/\s+/).map(term => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(terms.join('\\s+'), 'u').exec(text);
}
function closeSourceDialogs() {
  closeDialog('sourceDialog');
  if ($('#assistantDialog').open) closeDialog('assistantDialog');
}
function savedEvidence(item) {
  return item && state.paper.annotations.some(record => record.kind === 'note' &&
    record.evidence?.some(e => e.page === item.page && e.quote === item.quote));
}
function updateEvidenceAction() {
  const save = $('#saveEvidence');
  save.hidden = !state.sourceEvidence;
  save.textContent = savedEvidence(state.sourceEvidence) ? '查看笔记' : '记入笔记';
}
function openSource(number, item) {
  state.sourcePage = Math.max(1, Math.min(state.paper.pages.length, number));
  const page = state.paper.pages[state.sourcePage - 1];
  const match = matchedQuote(page.text, item?.quote);
  const source = $('#sourceText');
  source.replaceChildren();
  if (match) source.append(document.createTextNode(page.text.slice(0, match.index)), el('mark', '', match[0]), document.createTextNode(page.text.slice(match.index + match[0].length)));
  else source.textContent = page.text || '本页没有可提取文字。';
  state.sourceEvidence = item?.verified ? item : null;
  $('#sourceHeading').textContent = item ? citationLabel(item) : referenceLabel(page.number);
  $('#sourceQuote').textContent = item?.quote && !match ? '文字版未找到可高亮的完整引句，请对照原版。' : '文字版从原文提取，排版与公式请以 PDF 为准。';
  if (state.paper.sourceType === 'text') $('#sourceQuote').textContent = item?.quote && !match ? '这段原文未找到可高亮的完整引句。' : '以下是导入的原文段落。';
  $('#openPdfPage').hidden = !state.paper.sourcePdf;
  $('#sourceNoteStatus').textContent = '';
  $('#sourcePosition').textContent = page.number + ' / ' + state.paper.pages.length;
  $('#previousPage').disabled = state.sourcePage === 1;
  $('#nextPage').disabled = state.sourcePage === state.paper.pages.length;
  updateEvidenceAction();
  showDialog('sourceDialog');
  source.scrollTop = 0;
  source.querySelector('mark')?.scrollIntoView({ block: 'center' });
}
async function saveNote(paper, payload) {
  const record = await post('/api/papers/' + paper.id + '/notes', payload);
  if (state.paper?.id === paper.id) state.paper.annotations.push(record);
}
async function startAnalysis() {
  const paperId = state.paper.id;
  try { const result = await post(`/api/papers/${paperId}/analyze`, state.options); state.job = { id: result.jobId, paperId, state: 'running', message: 'Preparing source text', percent: 2 }; uiStorage.setItem('paper-lens-job', JSON.stringify({ id: result.jobId, paperId })); render(); pollJob(result.jobId); }
  catch (error) { toast(error.message, true); }
}
function renderJob() {
  const visible = state.job?.state === 'running' && state.job.paperId === state.paper?.id; $('#jobPanel').hidden = !visible;
  if (visible) { $('#jobMessage').textContent = state.job.message; $('#jobProgress').value = state.job.percent; }
}
async function pollJob(id) {
  try {
    const job = await api(`/api/jobs/${id}`); state.job = job; renderJob();
    if (job.state === 'running') { setTimeout(() => pollJob(id), 1500); return; }
    uiStorage.removeItem('paper-lens-job');
    if (job.state === 'done') {
      const paper = await api(`/api/papers/${job.paperId}`); if (state.paper?.id === job.paperId) { state.paper = paper; state.view = 'guide'; render(); } await refreshLibrary(); toast('Your reading guide is ready.');
    } else { toast(job.message, job.state === 'error'); render(); }
  } catch (error) { uiStorage.removeItem('paper-lens-job'); state.job = null; renderJob(); toast(`Analysis status unavailable: ${error.message} Reopen the paper to check for a saved guide.`, true); }
}
async function ask(input) {
  if (state.busy) return;
  if (!state.config.configured) {
    showDialog('assistantDialog');
    if (input.question) $('#questionInput').value = input.question;
    $('#questionSettings').focus();
    return;
  }
  showDialog('assistantDialog'); $('#selectionBar').hidden = true;
  const paperId = state.paper.id; state.busy = true; renderMargins();
  const askButton = $('#questionSubmit'); askButton.disabled = true;
  $$('[data-kind]').forEach(b => { b.disabled = true; });
  try {
    const record = await post(`/api/papers/${paperId}/explain`, input);
    if (state.paper?.id === paperId) { (record.kind === 'question' ? state.paper.chat : state.paper.annotations).push(record); $('#questionInput').value = ''; $('#selectionBar').hidden = true; state.selection = null; render(); }
    toast('Explanation saved to your notebook.');
  } catch (error) { toast(error.message, true); }
  finally { state.busy = false; askButton.disabled = false; $$('[data-kind]').forEach(b => { b.disabled = false; }); if (state.paper) renderMargins(); }
}
function captureSelection() {
  if ($$('dialog[open]').length || state.busy) return;
  const selection = window.getSelection(); const text = selection?.toString().trim();
  if (!text || text.length < 2 || text.length > 6000 || !selection.rangeCount) return;
  const parent = selection.getRangeAt(0).commonAncestorContainer; const element = parent.nodeType === Node.ELEMENT_NODE ? parent : parent.parentElement;
  if (!element?.closest('#reader')) return;
  const section = element.closest('section, #purpose');
  state.selection = { text, sectionId: section?.id || 'conclusion', sectionTitle: section?.querySelector('h2')?.textContent || '' };
  $('#selectionQuestion').value = ''; $('#selectionBar').hidden = false;
}
function openSettings() {
  $('#baseUrl').value = state.config.baseUrl || 'https://api.openai.com/v1'; $('#modelName').value = state.config.model || ''; $('#apiKey').value = '';
  $('#apiKey').placeholder = window.PaperLensBackend?.static ? (state.config.hasKey ? '本页内存中已有密钥，留空沿用' : '仅当前页面有效') : (state.config.hasKey ? '已保存，留空即可沿用' : '保存到本机');
  $('#configStatus').textContent = state.config.configured ? (window.PaperLensBackend?.static ? '密钥仅本页有效 · 尚未测试连接' : '已保存 · 尚未测试连接') : '尚未配置 · 可导出提示词或导入指南 JSON'; $('#settingsError').textContent = ''; showDialog('settingsDialog');
}
function download(name, content, type = 'text/plain;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([content], { type })); const link = el('a'); link.href = url; link.download = name; document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function filename() { return (state.paper.title.replace(/[^a-z0-9\u4e00-\u9fff_-]/gi, '-').slice(0, 70) || 'paper') + '-paper-lens'; }
async function downloadPrompt() {
  try { const { prompt } = await post(`/api/papers/${state.paper.id}/prompt`, state.options); download(`${filename()}-prompt.txt`, prompt); toast('Prompt exported. Ask Codex to return the JSON guide, then import it here.'); }
  catch (error) { toast(error.message, true); }
}
function markdownCitation(item, includeClaim = true) {
  return [item.quote ? '> ' + item.quote.replaceAll('\n', '\n> ') : '', '', citationLabel(item) + ' · ' + (item.verified ? '引文已匹配' : '引文待核对'), includeClaim ? item.claim : '', ''];
}
function markdown() {
  const p = state.paper, r = p.report; const lines = [`# ${r?.title || p.title}`, ''];
  if (p.demo) lines.push('Kornmeier J, Spitzer M, Sosic-Vasic Z (2014). PLOS ONE. CC BY.', p.sourceUrl, '');
  if (r) {
    lines.push('## Research purpose', r.purpose, '', '## Core conclusion', r.conclusion, '');
    const diagram = d => { if (d) lines.push(`### ${d.title}`, ...d.nodes.map((n, i) => `${i + 1}. ${n.label}: ${n.detail}`), '', d.guide, ''); };
    for (const e of r.conclusionEvidence || []) lines.push(...markdownCitation(e));
    diagram(r.overview);
    for (const s of r.sections) {
      lines.push(`## ${s.title}`, '', ...s.paragraphs.flatMap(t => [t, '']));
      s.terms.forEach(t => lines.push(`### ${t.term}`, t.meaning, '', t.intuition, ''));
      s.formulas.forEach(f => lines.push(`### ${f.question}`, '', f.equation, '', ...f.variables.map(v => `- ${v.symbol}: ${v.meaning}`), '', f.intuition, ''));
      diagram(s.diagram);
      s.evidence.forEach(e => lines.push(...markdownCitation(e)));
      if (s.limitations.length) lines.push('### Limitations', ...s.limitations.map(t => `- ${t}`), '');
    }
    lines.push('## Open questions', ...r.questions.map(q => `- ${q}`), '');
  }
  lines.push('## Notebook', '');
  for (const n of [...p.annotations, ...p.chat]) {
    lines.push(`### ${n.question || (n.kind === 'note' ? '我的笔记' : n.kind)}`, n.text && !(n.kind === 'note' && n.evidence?.length) ? `> ${n.text}` : '', '', n.answer, '');
    for (const e of n.evidence || []) lines.push(...markdownCitation(e, false));
  }
  return lines.join('\n');
}

function setImportBusy(busy) {
  importing = busy; $('#importSubmit').disabled = busy; $('#importSubmit').textContent = busy ? '正在导入…' : '导入论文'; $('#importForm').setAttribute('aria-busy', busy);
}
async function filePayload(file, title = '') {
  const extension = file.name.match(/\.(pdf|txt|md)$/i)?.[1].toLowerCase();
  if (!extension) throw new Error('Unsupported file type. Drop a .pdf, .txt, or .md file.');
  const payload = { type: extension === 'pdf' ? 'pdf' : 'text', title: title || file.name.replace(/\.[^.]+$/, '') };
  if (extension === 'pdf') {
    if (file.size > 24 * 1024 * 1024) throw new Error('PDFs must be smaller than 24 MB.');
    payload.base64 = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(',')[1]); reader.onerror = () => reject(new Error('Could not read this file.')); reader.onabort = () => reject(new Error('Could not read this file.')); reader.readAsDataURL(file); });
  } else {
    const limit = $('#paperText').maxLength;
    const message = 'This file exceeds the 600,000-character limit. Import a shorter document.';
    // UTF-8 uses at most three bytes per UTF-16 character, plus a possible BOM.
    if (file.size > limit * 3 + 3) throw new Error(message);
    try { payload.text = await file.text(); } catch { throw new Error('Could not read this file.'); }
    if (payload.text.length > limit) throw new Error(message);
  }
  return payload;
}
async function importPaper(payload) {
  const paper = await post('/api/papers', payload);
  loadSequence++;
  closeDialog('importDialog');
  $('#importForm').reset(); $('#pdfFileLabel').textContent = '选择 PDF 文件';
  showPaper(paper);
  await refreshLibrary();
}
function hideDropOverlay() {
  dragDepth = 0; const overlay = $('#dropOverlay'); overlay.hidePopover?.(); overlay.hidden = true;
}
function hasDraggedFiles(event) { return [...(event.dataTransfer?.types || [])].includes('Files'); }
window.addEventListener('dragenter', event => {
  event.preventDefault();
  if (!hasDraggedFiles(event) || importing) return;
  dragDepth++;
  if (dragDepth === 1) { const overlay = $('#dropOverlay'); overlay.hidden = false; overlay.showPopover?.(); }
}, true);
window.addEventListener('dragover', event => {
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = hasDraggedFiles(event) && !importing ? 'copy' : 'none';
}, true);
window.addEventListener('dragleave', event => {
  event.preventDefault();
  if (dragDepth > 0 && --dragDepth === 0) hideDropOverlay();
}, true);
window.addEventListener('dragend', hideDropOverlay, true);
window.addEventListener('blur', hideDropOverlay);
window.addEventListener('drop', async event => {
  event.preventDefault(); hideDropOverlay();
  if (importing) return;
  const files = event.dataTransfer?.files; if (!files?.length) return;
  $$('dialog[open]').forEach(dialog => dialog.close());
  const ignored = files.length > 1 ? ` ${files.length - 1} additional file${files.length > 2 ? 's were' : ' was'} ignored; only the first file is imported.` : '';
  setImportBusy(true); toast(`Importing paper…${ignored}`, false, true);
  try { await importPaper(await filePayload(files[0])); toast(`Paper added to your library.${ignored}`); }
  catch (error) { toast(`${error.message}${ignored}`, true); }
  finally { setImportBusy(false); }
}, true);

$$('[data-close]').forEach(b => b.addEventListener('click', () => closeDialog(b.dataset.close)));
$$('dialog').forEach(d => d.addEventListener('click', event => { if (event.target === d) { const r = d.getBoundingClientRect(); if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) d.close(); } }));
for (const id of ['newPaperButton', 'welcomeImport']) $(`#${id}`).addEventListener('click', () => { $('#importError').textContent = ''; showDialog('importDialog'); });
$('.brand').addEventListener('click', event => {
  if (!state.paper || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  loadSequence++;
  state.paper = null;
  uiStorage.removeItem('paper-lens-current');
  history.replaceState(null, '', event.currentTarget.href);
  render();
  window.scrollTo({ top: 0, behavior: 'instant' });
  $('#welcomeDemo').focus({ preventScroll: true });
});
$('#settingsButton').addEventListener('click', openSettings);
$('#questionSettings').addEventListener('click', openSettings);
$('#toggleLibrary').addEventListener('click', event => setLibraryExpanded(event.currentTarget.getAttribute('aria-expanded') === 'false'));
$('#welcomeDemo').addEventListener('click', async event => {
  const trigger = event.currentTarget;
  const sequence = ++loadSequence;
  trigger.disabled = true;
  trigger.firstChild.textContent = '正在打开示例 ';
  try {
    const paper = await post('/api/papers/demo', {});
    if (sequence === loadSequence) {
      showPaper(paper);
      window.scrollTo({ top: 0, behavior: 'instant' });
      $('#reader h1')?.focus({ preventScroll: true });
    }
    await refreshLibrary();
  } catch (error) { toast(error.message, true); }
  finally { trigger.disabled = false; trigger.firstChild.textContent = '体验示例论文 '; }
});
$('#assistantButton').addEventListener('click', () => { showDialog('assistantDialog'); $('#questionInput').focus(); });
document.addEventListener('click', event => { if (!event.target.closest('#paperActions')) $('#paperActions').open = false; });
document.addEventListener('keydown', event => { if (event.key === 'Escape') $('#paperActions').open = false; });
$$('[data-import]').forEach(b => b.addEventListener('click', () => {
  state.importType = b.dataset.import; $$('[data-import]').forEach(tab => tab.setAttribute('aria-selected', tab === b)); $$('[data-import-panel]').forEach(panel => { panel.hidden = panel.dataset.importPanel !== state.importType; }); $('#importError').textContent = '';
}));
$('#pdfFile').addEventListener('change', () => { $('#pdfFileLabel').textContent = $('#pdfFile').files[0]?.name || '选择 PDF 文件'; });
$('#importForm').addEventListener('submit', async event => {
  event.preventDefault(); if (importing) return; setImportBusy(true); $('#importError').textContent = '';
  try {
    let payload = { type: state.importType, title: $('#paperTitle').value };
    if (state.importType === 'text') payload.text = $('#paperText').value;
    else if (state.importType === 'arxiv') payload.url = $('#arxivUrl').value;
    else {
      const file = $('#pdfFile').files[0]; if (!file) throw new Error('Choose a PDF first.');
      payload = await filePayload(file, payload.title);
    }
    await importPaper(payload); toast('Paper added to your library.');
  } catch (error) { $('#importError').textContent = error.message; }
  finally { setImportBusy(false); }
});
$('#settingsForm').addEventListener('submit', async event => {
  event.preventDefault(); const submit = $('#settingsForm button[type=submit]'); submit.disabled = true;
  try { setConnection(await post('/api/config', { baseUrl: $('#baseUrl').value, model: $('#modelName').value, apiKey: $('#apiKey').value })); $('#apiKey').value = ''; closeDialog('settingsDialog'); if (state.paper) renderReader(); toast(window.PaperLensBackend?.static ? '模型设置已更新。密钥仅在本页内存中，刷新后需重新填写。' : '模型设置已保存在本机，重启后仍会保留。'); }
  catch (error) { $('#settingsError').textContent = error.message; } finally { submit.disabled = false; }
});
$$('[data-view]').forEach(b => b.addEventListener('click', () => { state.view = b.dataset.view; $('#selectionBar').hidden = true; renderReader(); }));
$('#questionForm').addEventListener('submit', event => { event.preventDefault(); ask({ kind: 'question', question: $('#questionInput').value }); });
$('#noteForm').addEventListener('submit', async event => {
  event.preventDefault();
  const paper = state.paper, submit = $('#noteForm button');
  submit.disabled = true;
  try {
    await saveNote(paper, { note: $('#noteInput').value });
    if (state.paper?.id === paper.id) {
      $('#noteInput').value = '';
      renderMargins();
      if (state.view === 'notes') renderReader();
    }
    toast('笔记已保存。');
  } catch (error) { toast(error.message, true); }
  finally { submit.disabled = false; }
});
document.addEventListener('pointerup', () => setTimeout(captureSelection, 20));
document.addEventListener('keyup', event => { if (event.key === 'Shift') captureSelection(); });
$$('[data-kind]').forEach(b => b.addEventListener('click', () => { if (state.selection) ask({ kind: b.dataset.kind, ...state.selection, question: $('#selectionQuestion').value }); }));
$('#closeSelection').addEventListener('click', () => { $('#selectionBar').hidden = true; state.selection = null; window.getSelection()?.removeAllRanges(); });
$('#saveEvidence').addEventListener('click', async event => {
  const paper = state.paper, item = state.sourceEvidence, trigger = event.currentTarget;
  if (!item) return;
  if (savedEvidence(item)) {
    closeSourceDialogs();
    state.view = 'notes';
    renderReader();
    $('#reader').scrollIntoView({ block: 'start' });
    return;
  }
  trigger.disabled = true;
  try {
    await saveNote(paper, { note: item.claim || '原文摘录', text: item.quote, evidence: [item] });
    if (state.paper?.id === paper.id) {
      renderMargins();
      if (state.view === 'notes') renderReader();
    }
    if (state.sourceEvidence === item) {
      updateEvidenceAction();
      $('#sourceNoteStatus').textContent = '已保存引文和出处';
    }
  } catch (error) { $('#sourceNoteStatus').textContent = error.message; }
  finally { trigger.disabled = false; }
});
$('#openPdfPage').addEventListener('click', () => {
  closeSourceDialogs();
  openSourceView(state.sourcePage);
});
$('#previousPage').addEventListener('click', () => openSource(state.sourcePage - 1)); $('#nextPage').addEventListener('click', () => openSource(state.sourcePage + 1));
$('#exportButton').addEventListener('click', () => { $('#paperActions').open = false; showDialog('exportDialog'); }); $('#exportPrompt').addEventListener('click', downloadPrompt);
$('#exportJson').addEventListener('click', () => download(`${filename()}.json`, JSON.stringify(state.paper, null, 2), 'application/json'));
$('#exportMarkdown').addEventListener('click', () => download(`${filename()}.md`, markdown(), 'text/markdown;charset=utf-8'));
$('#importReportButton').addEventListener('click', () => $('#reportFile').click());
$('#reportFile').addEventListener('change', async () => {
  const file = $('#reportFile').files[0]; if (!file) return;
  try { if (file.size > 2_000_000) throw new Error('Guide JSON must be smaller than 2 MB.'); const data = JSON.parse(await file.text()); const report = await post(`/api/papers/${state.paper.id}/report`, { report: data.report || data, language: data.report?.language || data.language || state.options.language }); state.paper.report = report; state.view = 'guide'; closeDialog('exportDialog'); await refreshLibrary(); render(); toast('Reading guide imported. Evidence quotes were checked against your source.'); }
  catch (error) { toast(error.message, true); } finally { $('#reportFile').value = ''; }
});
$('#deletePaperButton').addEventListener('click', () => { $('#paperActions').open = false; showDialog('confirmDialog'); });
$('#confirmDelete').addEventListener('click', async () => {
  try { await api(`/api/papers/${state.paper.id}`, { method: 'DELETE' }); disposeReadingProgress?.(); disposeReadingProgress = null; for (const view of ['guide', 'source']) uiStorage.removeItem(`paper-lens-position:${state.paper.id}:${view}`); state.paper = null; loadSequence++; uiStorage.removeItem('paper-lens-current'); closeDialog('confirmDialog'); await refreshLibrary(); render(); toast('Paper deleted.'); }
  catch (error) { toast(error.message, true); }
});
$('#cancelJob').addEventListener('click', async () => { if (state.job) try { await api(`/api/jobs/${state.job.id}`, { method: 'DELETE' }); toast('Cancellation requested.'); } catch (error) { toast(error.message, true); } });
async function init() {
  try {
    const [config, papers] = await Promise.all([api('/api/config'), api('/api/papers')]); setConnection(config); state.papers = papers; renderLibrary();
    const params = new URLSearchParams(window.location.search);
    const saved = params.get('paper') || uiStorage.getItem('paper-lens-current'); if (saved && papers.some(p => p.id === saved)) {
      await openPaper(saved);
      if (params.has('source')) openSourceView(Number(params.get('source')));
    }
    const job = uiStorage.getItem('paper-lens-job'); if (job) { try { const parsed = JSON.parse(job); if (typeof parsed.id === 'string') pollJob(parsed.id); } catch { uiStorage.removeItem('paper-lens-job'); } }
  } catch (error) { toast(`Could not load the workspace: ${error.message}`, true); }
}
init();
