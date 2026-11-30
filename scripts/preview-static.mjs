// Development-only static file server; never copied into site/.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.pdf': 'application/pdf' };
export function staticServer(root = resolve(import.meta.dirname, '../site')) {
  return http.createServer(async (req, res) => {
  try {
    const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const filename = resolve(root, '.' + (path.endsWith('/') ? path + 'index.html' : path));
    if (!filename.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    const content = await readFile(filename); res.writeHead(200, { 'Content-Type': types[extname(filename)] || 'application/octet-stream' }); res.end(content);
  } catch { res.writeHead(404).end('Not found'); }
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = staticServer();
  server.listen(Number(process.env.STATIC_PORT || 4318), '127.0.0.1', () => console.log(`Static preview: http://127.0.0.1:${server.address().port}`));
}
