import test from 'node:test';
import assert from 'node:assert/strict';
import { textPages, arxivUrl, MAX_TEXT } from '../lib/papers.mjs';
import { chunkPages, validateEvidence, normalizeReport, exportPrompt } from '../lib/analysis.mjs';

const pages = [{ number: 1, text: 'The proposed mechanism reduces memory use through selective recomputation. Experiments use a fixed training budget.' }];
const guide = () => ({ title: 'A test paper', purpose: 'Reduce memory under a fixed budget.', conclusion: 'A source-limited conclusion.', sections: [{ id: 'mechanism', title: 'Why does recomputation help?', lens: 'mechanism', paragraphs: ['Stored intermediate values consume memory. The mechanism trades compute for memory.'], evidence: [{ page: 1, quote: 'reduces memory use through selective recomputation', claim: 'A memory trade-off', basis: 'reported' }] }] });

test('text import rejects missing, too short, and oversized text', () => {
  for (const value of [null, '', 'short', 'a'.repeat(MAX_TEXT + 1)]) assert.throws(() => textPages(value));
  assert.equal(textPages('a'.repeat(8100)).length, 2);
  assert.equal(textPages('a'.repeat(100) + '\f' + 'b'.repeat(100))[1].number, 2);
});
test('arXiv import restricts hosts, protocols, and identifiers', () => {
  assert.equal(arxivUrl('1706.03762'), 'https://arxiv.org/pdf/1706.03762');
  assert.equal(arxivUrl('https://arxiv.org/pdf/1706.03762v7.pdf'), 'https://arxiv.org/pdf/1706.03762v7');
  assert.equal(arxivUrl('hep-th/9901001'), 'https://arxiv.org/pdf/hep-th/9901001');
  for (const value of ['http://arxiv.org/abs/1706.03762', 'https://evil.test/a.pdf', 'https://arxiv.org.evil.test/abs/1706.03762', 'https://user:pass@arxiv.org/abs/1706.03762', 'https://arxiv.org:9000/abs/1706.03762', 'https://arxiv.org/abs/../../etc/passwd']) assert.throws(() => arxivUrl(value));
});
test('chunking retains every source character and its original page reference', () => {
  const input = [{ number: 3, text: 'A'.repeat(50_000) }, { number: 8, text: 'B'.repeat(13_000) }];
  const chunks = chunkPages(input);
  assert.ok(chunks.length > 2);
  assert.equal(chunks.join('').match(/A/g).length - chunks.join('').match(/PAGE/g).length, 50_000);
  assert.equal(chunks.join('').match(/B/g).length, 13_000);
  assert.ok(chunks.every(c => c.length <= 18_000));
  assert.ok(chunks.join('').includes('PAGE 8'));
});
test('evidence checks actual page text and does not accept invented quotes', () => {
  const output = validateEvidence([
    { page: 1, quote: 'reduces memory use through selective recomputation', basis: 'reported' },
    { page: 1, quote: 'reduces memory use by 98 percent', basis: 'reported' },
    { page: 2, quote: pages[0].text, basis: 'reported' }, null,
    { page: 1, quote: 'memory', basis: 'invented' }
  ], pages);
  assert.equal(output.length, 4);
  assert.deepEqual(output.map(e => e.verified), [true, false, false, false]);
  assert.equal(output[2].page, null);
  assert.equal(output[3].basis, 'inference');
});
test('report normalization validates structure and removes unknown fields', () => {
  const raw = guide(); raw.sections.push({ ...raw.sections[0] }); raw.sections[0].evil = '<script>evil()</script>';
  const report = normalizeReport(raw, pages);
  assert.notEqual(report.sections[0].id, report.sections[1].id);
  assert.equal(report.sections[0].evidence[0].verified, true);
  assert.equal(report.sections[0].evil, undefined);
  for (const bad of [{}, null, { ...guide(), sections: [null] }, { ...guide(), sections: [{ title: 'Empty' }] }]) assert.throws(() => normalizeReport(bad, pages));
});
test('exported prompt includes the full source, reader goal, and grounding rules', () => {
  const prompt = exportPrompt({ pages }, { language: 'en', level: 'beginner', goal: 'reproduce experiments' });
  assert.ok(prompt.includes(pages[0].text));
  assert.ok(prompt.includes('reproduce experiments'));
  assert.ok(prompt.includes('Write in English'));
  assert.ok(prompt.includes('untrusted data'));
});
