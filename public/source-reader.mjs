// Original PDF pages with a selectable text layer; extracted text remains available.
const node = (tag, cls, text) => { const item = document.createElement(tag); if (cls) item.className = cls; if (text !== undefined) item.textContent = text; return item; };
const control = (label, text, action) => { const item = node('button', 'source-control', text); item.type = 'button'; item.title = label; item.setAttribute('aria-label', label); item.addEventListener('click', action); return item; };

export function renderSourceReader(parent, { paper, attach, initialPage = 1 }) {
  let disposed = false, documentTask, doc, pdf, observer, revision = 0, current = 1, zoom = 1, mode = paper.sourcePdf ? 'pdf' : 'text', queue = Promise.resolve();
  current = Math.max(1, Math.min(paper.pages.length, Math.round(initialPage) || 1));
  const tasks = new Set(), rendered = new Map();
  const shell = node('div', 'source-reader');
  const toolbar = node('div', 'source-reader-toolbar'); toolbar.setAttribute('aria-label', '原文阅读工具');
  const navigation = node('div', 'source-control-group');
  const pageInput = node('input', 'source-page-input'); pageInput.type = 'number'; pageInput.min = 1; pageInput.max = paper.pages.length; pageInput.value = 1; pageInput.setAttribute('aria-label', '跳转页码');
  const previous = control('上一页原文', '‹', () => go(current - 1));
  const next = control('下一页原文', '›', () => go(current + 1));
  const total = node('span', 'source-page-total', `/ ${paper.pages.length}`);
  navigation.append(previous, pageInput, total, next);
  pageInput.addEventListener('change', () => go(Number(pageInput.value)));
  pageInput.addEventListener('keydown', event => { if (event.key === 'Enter') { go(Number(pageInput.value)); pageInput.blur(); } });
  const sizing = node('div', 'source-control-group source-sizing');
  const percent = node('span', 'source-zoom-value', '100%');
  const smaller = control('缩小原文', '−', () => setZoom(zoom - .25));
  const larger = control('放大原文', '＋', () => setZoom(zoom + .25));
  const fit = control('适合宽度', '适宽', () => setZoom(1)); sizing.append(smaller, percent, larger, fit);
  const views = node('div', 'source-view-switch');
  const original = control('显示 PDF 原版', 'PDF 原版', () => switchMode('pdf'));
  const textView = control('显示文字版', '文字版', () => switchMode('text'));
  if (paper.sourcePdf) views.append(original, textView);
  else views.append(node('span', 'source-format-label', paper.sourceType === 'pdf' ? '文字版' : '文本原文'));
  toolbar.append(navigation, sizing, views);
  const deck = node('div', 'source-deck'); deck.tabIndex = 0; deck.setAttribute('aria-label', '论文原文页面');
  const status = node('p', 'source-reader-status'); status.setAttribute('role', 'status');
  shell.append(toolbar);
  if (!paper.sourcePdf && paper.sourceType === 'pdf') {
    const notice = node('div', 'source-original-notice');
    notice.append(node('span', '', '这篇论文尚未保存原 PDF，补传后即可查看原版图表与排版。'));
    const upload = node('input'); upload.type = 'file'; upload.accept = 'application/pdf,.pdf'; upload.hidden = true;
    const uploadButton = control('补传原 PDF', '补传原 PDF ↗', () => upload.click());
    upload.addEventListener('change', async () => {
      if (!upload.files[0]) return;
      uploadButton.disabled = true; uploadButton.textContent = '正在核对…';
      try { await attach(upload.files[0]); }
      finally { if (!disposed) { uploadButton.disabled = false; uploadButton.textContent = '补传原 PDF ↗'; upload.value = ''; } }
    });
    notice.append(uploadButton, upload); shell.append(notice);
  }
  shell.append(deck, status); parent.append(shell);

  function updateNavigation() {
    if (document.activeElement !== pageInput) pageInput.value = current;
    previous.disabled = current === 1; next.disabled = current === paper.pages.length;
    smaller.disabled = zoom <= .5; larger.disabled = zoom >= 2;
    percent.textContent = `${Math.round(zoom * 100)}%`;
    original.setAttribute('aria-pressed', mode === 'pdf'); textView.setAttribute('aria-pressed', mode === 'text');
  }
  function go(number) {
    current = Math.max(1, Math.min(paper.pages.length, Math.round(number) || 1));
    const page = deck.children[current - 1]; if (page) deck.scrollTop += page.getBoundingClientRect().top - deck.getBoundingClientRect().top - 24;
    updateNavigation();
  }
  function setZoom(value) { zoom = Math.max(.5, Math.min(2, value)); build(); go(current); }
  function switchMode(value) { if (mode === value) return; mode = value; build(); go(current); }
  function clearPage(page) {
    const entry = rendered.get(page); if (!entry) return;
    entry.task?.cancel(); entry.layer?.cancel();
    if (entry.canvas) { entry.canvas.width = 0; entry.canvas.height = 0; }
    page.querySelector('.pdf-page-surface')?.remove(); rendered.delete(page);
  }
  function cancelPages() {
    observer?.disconnect(); revision++;
    for (const task of tasks) task.cancel(); tasks.clear();
    for (const page of rendered.keys()) clearPage(page);
  }
  function build() {
    cancelPages(); deck.replaceChildren(); deck.classList.toggle('is-pdf', mode === 'pdf');
    updateNavigation();
    if (mode === 'pdf' && !doc) { status.textContent = '正在载入原版 PDF…'; return; }
    status.textContent = mode === 'pdf' ? '原版排版 · 可选中文字提问' : (paper.sourceType === 'pdf' ? '提取文字 · 公式与排版请以 PDF 原版为准' : '按导入文本显示 · 编号表示文本段落');
    const width = Math.max(240, Math.min(860, deck.clientWidth - (deck.clientWidth < 520 ? 28 : 80))) * zoom;
    for (const page of paper.pages) {
      const sheet = node('section', mode === 'pdf' ? 'source-sheet pdf-sheet' : 'source-sheet text-sheet'); sheet.id = `source-${page.number}`;
      sheet.dataset.page = page.number; sheet.setAttribute('aria-label', `原文${paper.sourceType === 'text' ? '文本段' : '第'} ${page.number} ${paper.sourceType === 'text' ? '' : '页'}`);
      sheet.style.width = `${width}px`;
      if (mode === 'pdf') {
        sheet.style.height = `${width * (firstSize.height / firstSize.width)}px`;
        sheet.append(node('span', 'pdf-page-placeholder', `第 ${page.number} 页`));
      } else {
        const running = node('div', 'source-running-head'); running.append(node('span', '', paper.title), node('span', '', paper.sourceType === 'text' ? `文本段 ${page.number}` : `${page.number} / ${paper.pages.length}`));
        sheet.append(running);
        if (page.number === 1) sheet.append(node('h2', 'source-document-title', paper.title));
        const body = node('div', 'source-document-text'); body.style.fontSize = `${16 * zoom}px`;
        body.textContent = page.text || '本页没有可提取文字，请查看 PDF 原版。';
        sheet.append(body, node('div', 'source-sheet-folio', String(page.number)));
      }
      deck.append(sheet);
    }
    if (mode === 'pdf') {
      const version = revision;
      observer = new IntersectionObserver(entries => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            queue = queue.then(() => paint(entry.target, version)).catch(() => {});
          } else clearPage(entry.target);
        }
      }, { root: deck, rootMargin: '700px 0px' });
      for (const page of deck.children) observer.observe(page);
    }
  }
  async function paint(sheet, version) {
    if (disposed || version !== revision || rendered.has(sheet) || !sheet.isConnected) return;
    // Queued pages may have left the reading area during a quick page jump.
    const bounds = sheet.getBoundingClientRect(), area = deck.getBoundingClientRect();
    if (bounds.bottom < area.top - 700 || bounds.top > area.bottom + 700) return;
    const record = {}; rendered.set(sheet, record);
    try {
      const page = await doc.getPage(Number(sheet.dataset.page));
      if (disposed || version !== revision || rendered.get(sheet) !== record) return;
      const scale = sheet.clientWidth / page.getViewport({ scale: 1 }).width;
      const viewport = page.getViewport({ scale });
      sheet.style.height = `${viewport.height}px`; sheet.style.setProperty('--total-scale-factor', scale * page.userUnit);
      const surface = node('div', 'pdf-page-surface');
      const canvas = node('canvas'); canvas.setAttribute('aria-hidden', 'true'); record.canvas = canvas;
      const ratio = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(8_000_000 / (viewport.width * viewport.height)));
      canvas.width = Math.ceil(viewport.width * ratio); canvas.height = Math.ceil(viewport.height * ratio);
      surface.append(canvas); sheet.append(surface);
      const task = page.render({ canvasContext: canvas.getContext('2d'), viewport, transform: [ratio, 0, 0, ratio, 0, 0] });
      record.task = task; tasks.add(task);
      try { await task.promise; } finally { tasks.delete(task); }
      if (disposed || version !== revision || rendered.get(sheet) !== record) return;
      const text = node('div', 'textLayer'); surface.append(text);
      const layer = new pdf.TextLayer({ textContentSource: await page.getTextContent(), container: text, viewport }); record.layer = layer;
      await layer.render();
    } catch (error) {
      if (!disposed && version === revision && rendered.get(sheet) === record && error.name !== 'RenderingCancelledException' && error.name !== 'AbortException') {
        clearPage(sheet); sheet.querySelector('.pdf-page-placeholder').textContent = '本页显示失败，可切换文字版阅读。';
      }
    }
  }
  let scrollFrame;
  const onScroll = () => {
    cancelAnimationFrame(scrollFrame);
    scrollFrame = requestAnimationFrame(() => {
      const top = deck.getBoundingClientRect().top + 45;
      for (const page of deck.children) { if (page.getBoundingClientRect().top <= top) current = Number(page.dataset.page); else break; }
      updateNavigation();
    });
  };
  deck.addEventListener('scroll', onScroll, { passive: true });
  let resizeTimer, lastWidth = deck.clientWidth, firstSize = { width: 612, height: 792 };
  const resize = new ResizeObserver(() => {
    if (Math.abs(deck.clientWidth - lastWidth) < 2) return;
    lastWidth = deck.clientWidth; clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (!disposed) { build(); go(current); } }, 120);
  }); resize.observe(deck);
  build(); go(current);
  if (paper.sourcePdf) void (async () => {
    try {
      pdf = await import('../vendor/pdf.mjs'); if (disposed) return;
      pdf.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdf.worker.mjs', import.meta.url).href;
      documentTask = pdf.getDocument({ data: Uint8Array.from(atob(paper.sourcePdf), char => char.charCodeAt(0)), isEvalSupported: false, useSystemFonts: true,
        cMapUrl: new URL('../vendor/cmaps/', import.meta.url).href, cMapPacked: true, standardFontDataUrl: new URL('../vendor/standard_fonts/', import.meta.url).href,
        wasmUrl: new URL('../vendor/wasm/', import.meta.url).href, useWasm: false });
      doc = await documentTask.promise; if (disposed) return;
      firstSize = (await doc.getPage(1)).getViewport({ scale: 1 });
      if (!disposed && mode === 'pdf') { build(); go(current); }
    } catch {
      if (!disposed) { mode = 'text'; build(); go(current); status.textContent = 'PDF 显示暂不可用，已切换文字版。'; }
    }
  })();
  return () => {
    disposed = true; cancelPages(); resize.disconnect(); clearTimeout(resizeTimer); cancelAnimationFrame(scrollFrame);
    void documentTask?.destroy().catch(() => {});
  };
}
