import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

// This VM harness exercises drag/import only; the reader module has browser tests.
const source = (await readFile(new URL('../public/app.js', import.meta.url), 'utf8')).replace(/^import .* from '\.\/[^']+';\s*/gm, '');
const textFile = (name = 'paper.txt', text = 'Source text. '.repeat(20)) => new File([text], name);

async function workspace() {
  const nodes = new Map(), listeners = new Map(), storage = new Map(), requests = [];
  let imported, postHandler;
  function node(selector) {
    if (!nodes.has(selector)) nodes.set(selector, {
      hidden: true, open: false, value: '', textContent: '', maxLength: 600000, attributes: {}, handlers: {},
      classList: { toggle() {} }, append() {}, replaceChildren() {}, reset() {},
      setAttribute(name, value) { this.attributes[name] = String(value); },
      addEventListener(name, handler) { this.handlers[name] = handler; },
      showPopover() { this.popoverOpen = true; }, hidePopover() { this.popoverOpen = false; },
      close() { this.open = false; }
    });
    return nodes.get(selector);
  }
  const context = vm.createContext({
    document: {
      querySelector: node,
      querySelectorAll: selector => selector === 'dialog[open]' ? [...nodes.values()].filter(n => n.open) : [],
      createElement: () => node(Symbol()), addEventListener() {}
    },
    window: { location: { search: '' }, addEventListener: (name, handler) => listeners.set(name, handler) },
    URLSearchParams,
    localStorage: { setItem: (key, value) => storage.set(key, value), getItem: key => storage.get(key) },
    setTimeout: () => 1, clearTimeout() {},
    FileReader: class {
      readAsDataURL(file) { file.arrayBuffer().then(bytes => { this.result = `data:application/pdf;base64,${Buffer.from(bytes).toString('base64')}`; this.onload(); }, () => this.onerror()); }
    },
    fetch: async (path, options = {}) => {
      if (options.method === 'POST') {
        requests.push(JSON.parse(options.body));
        if (postHandler) await postHandler();
        imported = { id: 'imported-id', ...requests.at(-1), pages: [] };
        return { ok: true, json: async () => imported };
      }
      return { ok: true, json: async () => path === '/api/config' ? { configured: false } : imported ? [imported] : [] };
    }
  });
  vm.runInContext(source, context);
  await new Promise(resolve => setImmediate(resolve));
  // Rendering has its own DOM concerns; record that the shared import flow invokes it.
  vm.runInContext('render = () => { globalThis.rendered = true; };', context);
  async function dispatch(name, files = [], types = ['Files']) {
    const event = { dataTransfer: { types, files }, preventDefault() { this.prevented = true; } };
    await listeners.get(name)(event);
    assert.equal(event.prevented, true, `${name} must prevent browser navigation`);
    return event;
  }
  return { node, requests, storage, dispatch, context, setPostHandler: handler => { postHandler = handler; } };
}

test('window drag counter keeps the overlay visible across child elements and clears on exit/drop', async () => {
  const ui = await workspace(), overlay = ui.node('#dropOverlay');
  await ui.dispatch('dragenter');
  assert.equal(overlay.hidden, false);
  assert.equal(overlay.popoverOpen, true);
  await ui.dispatch('dragenter');
  await ui.dispatch('dragleave');
  assert.equal(overlay.hidden, false);
  assert.equal((await ui.dispatch('dragover')).dataTransfer.dropEffect, 'copy');
  await ui.dispatch('dragleave');
  assert.equal(overlay.hidden, true);
  await ui.dispatch('dragenter');
  await ui.dispatch('drop');
  assert.equal(overlay.hidden, true);
  assert.equal(overlay.popoverOpen, false);
  await ui.dispatch('dragenter', [], ['text/plain']);
  assert.equal(overlay.hidden, true);
  await ui.dispatch('drop', [], ['text/plain']);
  assert.equal(ui.requests.length, 0);
});

test('PDF drop closes open dialogs and uses the shared upload and success flow', async () => {
  const ui = await workspace();
  ui.node('#settingsDialog').open = true; ui.node('#importDialog').open = true;
  const contents = '%PDF-1.7 test bytes';
  await ui.dispatch('drop', [new File([contents], 'Research.v2.PDF')]);
  assert.deepEqual(ui.requests, [{ type: 'pdf', title: 'Research.v2', base64: Buffer.from(contents).toString('base64') }]);
  assert.equal(ui.node('#settingsDialog').open, false);
  assert.equal(ui.node('#importDialog').open, false);
  assert.equal(ui.storage.get('paper-lens-current'), 'imported-id');
  assert.equal(vm.runInContext('state.paper.id', ui.context), 'imported-id');
  assert.equal(vm.runInContext('state.papers.length', ui.context), 1);
  assert.equal(ui.context.rendered, true);
  assert.equal(ui.node('#importSubmit').disabled, false);
});

test('TXT and Markdown drops use the text path, including the multibyte character boundary', async () => {
  const ui = await workspace();
  for (const name of ['Notes.TXT', 'Notes.MD']) {
    const text = '论'.repeat(600000);
    await ui.dispatch('drop', [textFile(name, text)]);
    assert.deepEqual(ui.requests.at(-1), { type: 'text', title: 'Notes', text });
  }
});

test('unsupported, oversized, and unreadable files produce accessible toast errors without uploading', async () => {
  const ui = await workspace();
  const cases = [
    [textFile('image.png'), /Unsupported file type/],
    [{ name: 'large.pdf', size: 24 * 1024 * 1024 + 1 }, /24 MB/],
    [textFile('large.txt', 'a'.repeat(600001)), /600,000-character limit/],
    [{ name: 'huge.md', size: 10000000 }, /600,000-character limit/],
    [{ name: 'broken.txt', size: 100, text: async () => { throw new Error('read failed'); } }, /Could not read this file/]
  ];
  for (const [file, message] of cases) {
    await ui.dispatch('drop', [file]);
    assert.match(ui.node('#toast').textContent, message);
    assert.equal(ui.node('#toast').attributes.role, 'alert');
    assert.equal(ui.node('#importSubmit').disabled, false);
  }
  assert.equal(ui.requests.length, 0);
  await ui.dispatch('drop', [textFile()]);
  assert.equal(ui.requests.length, 1);
});

test('multiple drops import only the first file and report ignored files on success and failure', async () => {
  const ui = await workspace();
  await ui.dispatch('drop', [textFile('first.md'), textFile('second.txt'), textFile('third.txt')]);
  assert.equal(ui.requests.length, 1);
  assert.equal(ui.requests[0].title, 'first');
  assert.match(ui.node('#toast').textContent, /2 additional files were ignored/);
  await ui.dispatch('drop', [textFile('unsupported.png'), textFile('valid.txt')]);
  assert.equal(ui.requests.length, 1);
  assert.match(ui.node('#toast').textContent, /Unsupported file type.*1 additional file was ignored/);
});

test('in-flight imports show busy state and ignore further drops until the request settles', async () => {
  const ui = await workspace();
  let release;
  ui.setPostHandler(() => new Promise(resolve => { release = resolve; }));
  const pending = ui.dispatch('drop', [textFile()]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(ui.node('#importSubmit').disabled, true);
  assert.equal(ui.node('#importForm').attributes['aria-busy'], 'true');
  assert.match(ui.node('#toast').textContent, /Importing/);
  await ui.dispatch('dragenter');
  assert.equal(ui.node('#dropOverlay').hidden, true);
  assert.equal((await ui.dispatch('dragover')).dataTransfer.dropEffect, 'none');
  await ui.dispatch('drop', [textFile('ignored.txt')]);
  assert.equal(ui.requests.length, 1);
  release(); await pending;
  assert.equal(ui.node('#importSubmit').disabled, false);
  assert.equal(ui.node('#importForm').attributes['aria-busy'], 'false');
});

test('request errors clear busy state and allow a subsequent import', async () => {
  const ui = await workspace();
  ui.setPostHandler(() => { throw new Error('Import request failed.'); });
  await ui.dispatch('drop', [textFile()]);
  assert.match(ui.node('#toast').textContent, /Import request failed/);
  assert.equal(ui.node('#importSubmit').disabled, false);
  ui.setPostHandler(null);
  await ui.dispatch('drop', [textFile()]);
  assert.equal(ui.storage.get('paper-lens-current'), 'imported-id');
});
