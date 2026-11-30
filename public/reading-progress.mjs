// Reading position is local UI state, independent of papers, guides and notes.
export function mountReadingProgress({ reader, paper, view, storage }) {
  const tray = document.getElementById('readingProgress');
  tray.hidden = view === 'notes' || (view === 'guide' && !paper.report);
  if (tray.hidden) return () => {};
  const meter = document.getElementById('readingMeter');
  const label = document.getElementById('readingLocation');
  const percent = document.getElementById('readingPercent');
  const resume = document.getElementById('resumeReading');
  const deck = view === 'source' ? reader.querySelector('.source-deck') : null;
  const target = deck || window;
  const key = `paper-lens-position:${paper.id}:${view}`;
  let saved, frame, timer, dirty = false, disposed = false, position = 0;
  try { saved = JSON.parse(storage.getItem(key)); } catch { /* Storage can be unavailable. */ }
  const savedRatio = Number(saved?.ratio);
  resume.hidden = !(Number.isFinite(savedRatio) && savedRatio > .01 && savedRatio <= 1);
  resume.textContent = `继续上次 · ${Math.round(savedRatio * 100)}%`;
  resume.title = '回到这篇论文上次保存的阅读位置';
  function bounds() {
    if (deck) return { top: deck.scrollTop, range: Math.max(0, deck.scrollHeight - deck.clientHeight), start: 0 };
    const start = reader.getBoundingClientRect().top + window.scrollY - tray.getBoundingClientRect().bottom;
    return { top: Math.max(0, window.scrollY - start), range: Math.max(0, reader.offsetHeight - (innerHeight - tray.getBoundingClientRect().bottom)), start };
  }
  function update() {
    if (disposed) return;
    const { top, range } = bounds();
    position = range > 1 ? Math.max(0, Math.min(1, top / range)) : 1;
    const value = Math.round(position * 100);
    meter.value = value; percent.textContent = `${value}%`;
    if (deck) {
      const threshold = deck.getBoundingClientRect().top + 50;
      let page = 1;
      for (const sheet of deck.querySelectorAll('.source-sheet')) {
        if (sheet.getBoundingClientRect().top <= threshold) page = Number(sheet.dataset.page);
        else break;
      }
      label.textContent = `${paper.sourceType === 'text' ? '文本段' : '原文'} ${page} / ${paper.pages.length}`;
    } else {
      const entries = [...reader.querySelectorAll('#purpose, section[id]')];
      const threshold = tray.getBoundingClientRect().bottom + 80;
      let current = entries[0];
      for (const entry of entries) { if (entry.getBoundingClientRect().top <= threshold) current = entry; else break; }
      label.textContent = current?.querySelector('h2, .purpose-label')?.textContent || '解读 · 开篇';
      for (const link of document.querySelectorAll('#readingMap a')) {
        const active = link.hash === `#${current?.id}`;
        link.classList.toggle('active', active);
        if (active) link.setAttribute('aria-current', 'location'); else link.removeAttribute('aria-current');
      }
    }
    meter.setAttribute('aria-valuetext', `${label.textContent}，位置 ${value}%`);
    if (range <= 1) label.textContent += ' · 全文已呈现';
  }
  function save() {
    clearTimeout(timer);
    if (!dirty) return;
    try { storage.setItem(key, JSON.stringify({ ratio: position })); } catch { /* Reading remains usable when storage is full. */ }
    dirty = false;
  }
  function onScroll() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      update(); dirty = true; clearTimeout(timer); timer = setTimeout(save, 250);
    });
  }
  function onResume() {
    const { start, range } = bounds();
    const top = start + savedRatio * range;
    if (deck) deck.scrollTo({ top, behavior: 'instant' }); else window.scrollTo({ top, behavior: 'instant' });
    resume.hidden = true; onScroll();
  }
  resume.addEventListener('click', onResume);
  target.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('pagehide', save);
  // PDF canvases and text pages can change size after their initial render.
  const resize = new ResizeObserver(update); resize.observe(reader);
  if (deck) resize.observe(deck);
  const changes = new MutationObserver(update);
  if (deck) changes.observe(deck, { childList: true, subtree: true, attributes: true, attributeFilter: ['style'] });
  frame = requestAnimationFrame(update);
  return () => {
    save(); disposed = true; cancelAnimationFrame(frame); clearTimeout(timer);
    target.removeEventListener('scroll', onScroll); window.removeEventListener('pagehide', save);
    resume.removeEventListener('click', onResume); resize.disconnect(); changes.disconnect();
  };
}
