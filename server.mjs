import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { readFileSync, mkdirSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join, extname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createStore, fail, textPages, pdfPages, downloadArxiv, MAX_FILE } from './lib/papers.mjs';
import { createBackend } from './lib/backend.mjs';
import { validateConfig } from './lib/config.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const json = (res, status, value) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
};
async function body(req, max = MAX_FILE * 1.4 + 10_000) {
  if (!String(req.headers['content-type'] || '').startsWith('application/json')) throw fail('Expected a JSON request.', 415);
  if (Number(req.headers['content-length']) > max) throw fail('Request is too large.', 413);
  let size = 0; const chunks = [];
  for await (const chunk of req) { size += chunk.length; if (size > max) throw fail('Request is too large.', 413); chunks.push(chunk); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw fail('Invalid JSON request.'); }
}
function loadConnection(filename, defaults) {
  try { return validateConfig(JSON.parse(readFileSync(filename, 'utf8')), defaults); }
  catch (error) {
    if (error.code === 'ENOENT') return defaults;
    throw new Error('Could not load the saved API connection. Check .data/connection.json.');
  }
}

function saveConnection(directory, filename, config) {
  const temporary = `${filename}.${randomUUID()}.tmp`;
  try {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    writeFileSync(temporary, JSON.stringify(config), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    renameSync(temporary, filename);
  } catch {
    throw fail('Could not save the API connection on this computer. Check write access to the .data folder.', 500);
  } finally { try { rmSync(temporary, { force: true }); } catch {} }
}

export function createApp({ dataDirectory = join(root, '.data'), config: initialConfig = {}, allowTestHost = false, researchFetch = fetch } = {}) {
  const store = createStore(dataDirectory);
  const connectionFile = join(dataDirectory, 'connection.json');
  let config = { ...loadConnection(connectionFile, { model: process.env.PAPER_MODEL || '', apiKey: process.env.PAPER_API_KEY || '', baseUrl: process.env.PAPER_API_BASE_URL || 'https://api.openai.com/v1' }), ...initialConfig };
  const backend = createBackend({ store, loadDemo: () => readFile(join(root, 'public', 'demo', 'spacing-study.pdf')), initialConfig: config, saveConfig: next => saveConnection(dataDirectory, connectionFile, next), pdfPages, downloadArxiv, decodePdf: value => Buffer.from(value, 'base64'), researchFetch, uuid: randomUUID });
  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    try {
      const host = req.headers.host || '';
      if (!allowTestHost && !/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host)) throw fail('This workspace accepts localhost connections only.', 403);
      if (req.headers.origin && ![`http://${host}`, `https://${host}`].includes(req.headers.origin)) throw fail('Cross-origin access is not allowed.', 403);
      if (req.headers['sec-fetch-site'] === 'cross-site') throw fail('Cross-site requests are not allowed.', 403);
      const url = new URL(req.url, `http://${host || 'localhost'}`);
      const route = url.pathname;
      if (route.startsWith('/api/')) {
        const result = await backend.request(route, req.method, max => body(req, max));
        return json(res, result.status, result.data);
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') throw fail('Method not allowed.', 405);
      if (route.startsWith('/vendor/')) {
        // Serve only the bundled PDF.js browser assets from the static build.
        const relative = route.slice('/vendor/'.length);
        if (!/^(?:pdf(?:\.worker)?\.mjs|(?:cmaps|standard_fonts|wasm)\/[a-zA-Z0-9_.-]+)$/.test(relative)) throw fail('Page not found.', 404);
        let content;
        try { content = await readFile(join(root, 'site', 'vendor', relative)); }
        catch { throw fail('PDF viewer assets unavailable. Run npm.cmd run build:site.', 404); }
        res.writeHead(200, { 'Content-Type': relative.endsWith('.mjs') ? 'text/javascript' : relative.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream', 'Cache-Control': 'no-cache' });
        return res.end(req.method === 'HEAD' ? undefined : content);
      }
      const files = { '/': 'index.html', '/app.js': 'app.js', '/source-reader.mjs': 'source-reader.mjs', '/reading-progress.mjs': 'reading-progress.mjs', '/style.css': 'style.css', '/related.html': 'related.html', '/related.js': 'related.js', '/related.css': 'related.css', '/map-layout.mjs': 'map-layout.mjs' };
      const filename = files[route]; if (!filename) throw fail('Page not found.', 404);
      const content = await readFile(join(root, 'public', filename));
      res.writeHead(200, { 'Content-Type': { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript' }[extname(filename)] + '; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(req.method === 'HEAD' ? undefined : content);
    } catch (error) { if (!res.headersSent) json(res, error.status || 500, { error: error.status ? error.message : 'An unexpected server error occurred.' }); else res.end(); }
  });
  return { server, store, close: () => { backend.close(); return new Promise(resolve => server.close(resolve)); } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const app = createApp();
  const port = Number(process.env.PORT || 4317);
  app.server.listen(port, '127.0.0.1', () => console.log(`Paper Lens · http://127.0.0.1:${port}`));
  app.server.on('error', error => { console.error(error.code === 'EADDRINUSE' ? `Port ${port} is in use. Set PORT to a different port.` : 'Could not start the local server.'); process.exitCode = 1; });
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { void app.close().then(() => process.exit()); });
}
