import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { analyze, modelJson } from '../lib/analysis.mjs';

test('long-paper analysis reads every chunk before synthesis and retains only checked note citations', async t => {
  const calls = [];
  const exactQuote = 'A precise source quotation about the proposed mechanism.';
  const provider = http.createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk); const data = JSON.parse(Buffer.concat(chunks)); calls.push(data);
    const notesCall = data.messages[0].content.includes('one portion of a larger paper');
    const output = notesCall ? { summary: 'Notes about this source portion.', evidence: [{ page: 1, quote: exactQuote, basis: 'reported' }, { page: 1, quote: 'Invented evidence that must be rejected.', basis: 'reported' }] } : { purpose: 'Understand the source.', conclusion: 'A scope-limited reading.', sections: [{ title: 'What changes?', paragraphs: ['A detailed explanation.'], evidence: [{ page: 1, quote: exactQuote, basis: 'reported' }] }] };
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(output) } }] }));
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => provider.close(resolve)));
  const paper = { pages: [{ number: 1, text: exactQuote + ' A'.repeat(10_000) }, { number: 2, text: 'END_OF_DOCUMENT ' + ' B'.repeat(10_000) }] };
  const progress = [];
  const report = await analyze(paper, { model: 'mock', apiKey: 'test', baseUrl: `http://127.0.0.1:${provider.address().port}` }, { language: 'en' }, (message, percent) => progress.push({ message, percent }), new AbortController().signal);
  assert.ok(report.sourceChunks > 1);
  assert.equal(calls.length, report.sourceChunks + 1);
  assert.ok(calls.slice(0, -1).some(call => call.messages[1].content.includes('END_OF_DOCUMENT')));
  assert.equal(calls.at(-1).messages[1].content.includes('Invented evidence that must be rejected.'), false);
  assert.ok(calls.at(-1).messages[1].content.includes(exactQuote));
  assert.equal(report.sections[0].evidence[0].verified, true);
  assert.equal(progress.at(-1).percent, 97);
});

test('cancelled model requests fail clearly before sending a request', async () => {
  const controller = new AbortController(); controller.abort();
  await assert.rejects(() => modelJson({ model: 'mock', apiKey: 'test', baseUrl: 'http://127.0.0.1:1' }, [], controller.signal), /cancelled/);
});
