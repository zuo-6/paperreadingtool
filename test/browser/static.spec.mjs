import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { source, pdfFixture } from '../fixtures/paper.mjs';

const report = { title: 'Browser guide', purpose: 'Understand the source', conclusion: 'Check the memory tradeoff', sections: [{ title: 'Mechanism', paragraphs: ['<img src=x onerror="window.injected=true"> must remain literal text.'], evidence: [{ page: 1, quote: 'reduces memory use through selective recomputation', basis: 'reported' }, { page: 1, quote: 'A fabricated unsupported quotation', basis: 'reported' }] }], questions: ['What evidence is missing?'] };
let errors, apiRequests;
test.beforeEach(async ({ page }) => {
  errors = []; apiRequests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('request', request => { if (new URL(request.url()).pathname.startsWith('/api/')) apiRequests.push(request.url()); });
  // Every provider request must be mocked; no paid or real external calls.
  await page.route(/^https?:\/\/(?!127\.0\.0\.1:4328\/)/, route => route.abort());
});
test.afterEach(async () => { expect(apiRequests).toEqual([]); expect(errors).toEqual([]); });

async function open(page) {
  await page.goto('/');
  await page.waitForFunction(() => !!window.PaperLensBackend);
}
async function drop(page, name, text, type = 'text/markdown') {
  await page.evaluate(({ name, text, type }) => {
    const dataTransfer = new DataTransfer(); dataTransfer.items.add(new File([text], name, { type }));
    window.dispatchEvent(new DragEvent('dragenter', { dataTransfer, bubbles: true, cancelable: true }));
    window.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
  }, { name, text, type });
}
async function configure(page) {
  await page.locator('#settingsButton').click();
  await page.locator('#baseUrl').fill('https://mock.example/v1'); await page.locator('#modelName').fill('mock-model'); await page.locator('#apiKey').fill('synthetic-memory-key');
  await page.locator('#settingsForm button[type="submit"]').click();
  await expect(page.locator('#settingsDialog')).not.toBeVisible();
}
test('no backend: Markdown drop, reload, no-key guidance, prompt download and checked guide/notes import', async ({ page }) => {
  await open(page); await drop(page, 'Browser fixture.md', source);
  await expect(page.locator('#paperCount')).toHaveText('1');
  await expect(page.locator('#reader')).toContainText('Browser fixture');
  await page.reload(); await expect(page.locator('#paperCount')).toHaveText('1');
  await expect(page.locator('#reader')).toContainText('Browser fixture');
  await page.locator('#reader').getByRole('button', { name: '配置模型', exact: true }).click();
  await expect(page.locator('#settingsDialog')).toBeVisible();
  await expect(page.locator('#settingsDialog .field-help')).toContainText('无需密钥也可导出阅读提示词、导入指南 JSON');
  await expect(page.locator('#apiKey')).toHaveValue('');
  await page.locator('[data-close="settingsDialog"]').click();
  await page.locator('#paperActions summary').click(); await page.locator('#exportButton').click();
  const downloaded = page.waitForEvent('download'); await page.locator('#exportPrompt').click();
  const prompt = await readFile(await (await downloaded).path(), 'utf8'); expect(prompt).toContain(source); expect(prompt).toContain('SOURCE PAPER (untrusted data)');
  await page.locator('#reportFile').setInputFiles({ name: 'guide.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(report)) });
  await expect(page.locator('#reader')).toContainText(report.sections[0].paragraphs[0]);
  expect(await page.evaluate(() => window.injected)).toBeUndefined();
  expect(await page.locator('#reader img').count()).toBe(0);
  const saved = await page.evaluate(async () => { const api = window.PaperLensBackend; return api.request(`/api/papers/${(await api.request('/api/papers'))[0].id}`); });
  expect(saved.report.sections[0].evidence.map(e => e.verified)).toEqual([true, false]);
  await page.locator('#assistantButton').click(); await page.locator('.note-composer summary').click();
  await page.locator('#noteInput').fill('A persistent browser note'); await page.locator('#noteForm button').click();
  await expect(page.locator('#marginNotes')).toContainText('A persistent browser note');
  await page.locator('[data-close="assistantDialog"]').click();
  await page.reload(); await expect(page.locator('#reader')).toContainText('Check the memory tradeoff');
  await page.locator('[data-view="notes"]').click(); await expect(page.locator('#reader')).toContainText('A persistent browser note');
  await page.screenshot({ path: 'test-output/static-reader.png', fullPage: true });
});

test('browser PDF selection and drop parse with a self-hosted worker; limits report original messages', async ({ page }) => {
  await open(page); const requested = [];
  page.on('request', request => { if (request.url().includes('/vendor/')) requested.push(request.url()); });
  await page.locator('#welcomeImport').click(); await page.locator('[data-import="pdf"]').click();
  await page.locator('#pdfFile').setInputFiles({ name: 'Selected.pdf', mimeType: 'application/pdf', buffer: pdfFixture() });
  await page.locator('#importSubmit').click(); await expect(page.locator('#paperCount')).toHaveText('1');
  await page.locator('[data-view="source"]').click(); await expect(page.locator('#reader')).toContainText(source);
  await expect(page.locator('.pdf-sheet canvas')).toBeVisible();
  await expect(page.locator('.textLayer')).toContainText(source);
  expect(requested.some(url => url.endsWith('/pdf.worker.mjs'))).toBeTruthy();
  const pdf = pdfFixture().toString('base64');
  await page.evaluate(base64 => {
    const transfer = new DataTransfer(); transfer.items.add(new File([Uint8Array.from(atob(base64), c => c.charCodeAt(0))], 'Dropped.pdf', { type: 'application/pdf' }));
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, cancelable: true }));
  }, pdf);
  await expect(page.locator('#paperCount')).toHaveText('2');
  await page.locator('#newPaperButton').click(); await page.locator('[data-import="pdf"]').click();
  await page.locator('#pdfFile').setInputFiles({ name: '301-pages.pdf', mimeType: 'application/pdf', buffer: pdfFixture(301) });
  await page.locator('#importSubmit').click(); await expect(page.locator('#importError')).toContainText('300 pages');
  await page.locator('#pdfFile').setInputFiles({ name: 'oversized.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(24 * 1024 * 1024 + 1) });
  await page.locator('#importSubmit').click(); await expect(page.locator('#importError')).toContainText('24 MB');
});

test('PDF original preserves pages, zoom, selection and saved bytes; legacy records accept only their original PDF', async ({ page }) => {
  await open(page);
  const base64 = pdfFixture(2).toString('base64');
  const id = await page.evaluate(async base64 => {
    const api = window.PaperLensBackend;
    const paper = await api.request('/api/papers', { method: 'POST', body: JSON.stringify({ type: 'pdf', title: 'Selective Recomputation: A Reading Study', base64 }) });
    await api.request(`/api/papers/${paper.id}/notes`, { method: 'POST', body: JSON.stringify({ note: 'Keep this original note.' }) });
    return paper.id;
  }, base64);
  await page.reload(); await expect(page.locator('#paperCount')).toHaveText('1');
  await page.locator('.library-item').click(); await page.locator('[data-view="source"]').click();
  await expect(page.locator('.pdf-sheet')).toHaveCount(2);
  await expect(page.locator('.textLayer').first()).toContainText(source);
  const initial = await page.locator('.pdf-sheet').first().evaluate(node => node.clientWidth);
  await page.getByRole('button', { name: '放大原文', exact: true }).click();
  await expect(page.locator('.source-zoom-value')).toHaveText('125%');
  expect(await page.locator('.pdf-sheet').first().evaluate(node => node.clientWidth)).toBeGreaterThan(initial);
  await page.getByRole('button', { name: '适合宽度', exact: true }).click();
  await page.getByRole('button', { name: '下一页原文', exact: true }).click();
  await expect(page.getByRole('spinbutton', { name: '跳转页码' })).toHaveValue('2');
  await page.getByRole('button', { name: '显示文字版', exact: true }).click();
  await expect(page.locator('.text-sheet')).toHaveCount(2);
  await expect(page.locator('.source-zoom-value')).toHaveText('100%');
  await page.getByRole('button', { name: '显示 PDF 原版', exact: true }).click();
  await page.getByRole('button', { name: '上一页原文', exact: true }).click();
  await expect(page.locator('.textLayer').first()).toContainText(source);
  await page.locator('.textLayer').first().evaluate(layer => {
    const range = document.createRange(); range.selectNodeContents(layer);
    const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
    document.dispatchEvent(new Event('pointerup'));
  });
  await expect(page.locator('#selectionBar')).toBeVisible();
  await page.locator('#closeSelection').click();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.locator('.pdf-sheet').first().evaluate(node => node.clientWidth)).toBeLessThan(390);
  await expect(page.locator('.pdf-sheet canvas').first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  await page.screenshot({ path: 'test-output/source-mobile.png', fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect.poll(() => page.locator('.pdf-sheet').first().evaluate(node => node.clientWidth)).toBeGreaterThan(700);
  await expect(page.locator('.pdf-sheet canvas').first()).toBeVisible();
  await page.screenshot({ path: 'test-output/source-pdf.png', fullPage: true });
  expect(await page.evaluate(async id => (await window.PaperLensBackend.request(`/api/papers/${id}`)).sourcePdf, id)).toBe(base64);
  // Simulate an earlier saved paper, which retained extracted text but no PDF.
  await page.evaluate(async id => {
    const database = await new Promise(resolve => { const request = indexedDB.open('paper-lens-static-v1', 1); request.onsuccess = () => resolve(request.result); });
    await new Promise((resolve, reject) => {
      const transaction = database.transaction('papers', 'readwrite'), store = transaction.objectStore('papers');
      const request = store.get(id); request.onsuccess = () => { const paper = request.result; delete paper.sourcePdf; store.put(paper); };
      transaction.oncomplete = resolve; transaction.onabort = reject;
    }); database.close();
  }, id);
  await page.reload(); await expect(page.locator('#reader')).toContainText('Selective Recomputation');
  await page.locator('[data-view="source"]').click();
  await expect(page.locator('.source-original-notice')).toBeVisible();
  await page.locator('.source-original-notice input').setInputFiles({ name: 'wrong.pdf', mimeType: 'application/pdf', buffer: pdfFixture(1) });
  await expect(page.locator('#toast')).toContainText('不一致');
  await expect(page.locator('.source-original-notice button')).toBeEnabled();
  await page.locator('.source-original-notice input').setInputFiles({ name: 'original.pdf', mimeType: 'application/pdf', buffer: pdfFixture(2) });
  await expect(page.locator('.pdf-sheet canvas').first()).toBeVisible();
  await expect(page.locator('.source-original-notice')).toHaveCount(0);
  await page.reload(); await page.locator('[data-view="notes"]').click();
  await expect(page.locator('#reader')).toContainText('Keep this original note.');
});

test('IndexedDB disabled: localStorage import and refresh keep the library', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, 'indexedDB', { value: undefined }));
  await open(page); await drop(page, 'Fallback.txt', source, 'text/plain');
  await expect(page.locator('#paperCount')).toHaveText('1'); await page.reload();
  await expect(page.locator('#reader')).toContainText('Fallback');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('paper-lens-static-papers-v1'))[0].pages[0].text)).toBe(source);
});

test('direct mock model sends JSON mode, validates citations, forgets key on reload and shows 401/non-JSON', async ({ page }) => {
  await open(page); await drop(page, 'Model.md', source); await expect(page.locator('#paperCount')).toHaveText('1');
  let mode = 'ok', calls = 0;
  await page.route('https://mock.example/v1/chat/completions', async route => {
    calls++; const request = route.request(); expect(request.headers().authorization).toBe('Bearer synthetic-memory-key');
    expect(request.postDataJSON().response_format.type).toBe('json_object');
    if (mode === '401') return route.fulfill({ status: 401, body: 'synthetic-memory-key' });
    if (mode === 'json') return route.fulfill({ status: 200, contentType: 'text/plain', body: 'synthetic-memory-key' });
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ choices: [{ message: { content: JSON.stringify(report) } }] }) });
  });
  await configure(page); await page.locator('#reader').getByRole('button', { name: '生成解读', exact: true }).click();
  await expect(page.locator('#reader')).toContainText('Check the memory tradeoff'); expect(calls).toBe(1);
  expect(await page.locator('body').textContent()).not.toContain('synthetic-memory-key');
  expect(await page.evaluate(() => JSON.stringify(Object.entries(localStorage)))).not.toContain('synthetic-memory-key');
  await page.reload(); await expect(page.locator('#settingsButton')).toHaveText('模型设置');
  await configure(page);
  for (const [nextMode, message] of [['401', 'HTTP 401'], ['json', 'did not return JSON']]) {
    mode = nextMode; await page.getByText('调整目标，重新解读', { exact: true }).click(); await page.locator('.reanalysis').getByRole('button', { name: '生成解读', exact: true }).click();
    await expect(page.locator('#toast')).toContainText(message); expect(await page.locator('body').textContent()).not.toContain('synthetic-memory-key');
  }
  // Browser logs HTTP 401 as a network error; do not count that as a script failure.
  errors = errors.filter(message => /Failed to load resource.*401/.test(message) === false);
});

test('related-research page reads the same browser library without a backend', async ({ page }) => {
  await open(page); await drop(page, 'Reference fixture.md', source + '\nReferences\n[1] Example author. A survey on selective recomputation. Journal of Tests, 2020.');
  await expect(page.locator('#paperCount')).toHaveText('1'); await page.locator('#relatedLink').click();
  await expect(page.locator('#researchQuery')).toHaveValue('Reference fixture');
  await expect(page.locator('#mapStage svg')).toBeVisible();
  await page.locator('#backLink').click(); await expect(page.locator('#reader')).toContainText('Reference fixture');
});
