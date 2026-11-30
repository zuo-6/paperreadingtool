import { build } from 'esbuild';
import { readFile, writeFile, mkdir, cp, readdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const site = join(root, 'site');
await mkdir(join(site, 'vendor'), { recursive: true });
for (const dir of ['lib', 'public']) await mkdir(join(site, dir), { recursive: true });
const portable = ['backend', 'analysis', 'paper-core', 'config', 'related', 'sha256', 'browser-store', 'browser-backend', 'demo-paper'];
for (const file of portable) await cp(join(root, 'lib', `${file}.mjs`), join(site, 'lib', `${file}.mjs`));
for (const name of ['app.js', 'related.js', 'map-layout.mjs', 'source-reader.mjs', 'reading-progress.mjs']) await cp(join(root, 'public', name), join(site, 'public', name));
await cp(join(root, 'public', 'demo'), join(site, 'demo'), { recursive: true });
for (const name of ['style.css', 'related.css']) await cp(join(root, 'public', name), join(site, name));
await cp(join(root, 'static', 'boot.mjs'), join(site, 'boot.mjs'));
// boot lives at the site root; imports in the reusable adapter remain relative to lib/.
let boot = await readFile(join(site, 'boot.mjs'), 'utf8');
await writeFile(join(site, 'boot.mjs'), boot.replaceAll("'../lib/", "'./lib/").replaceAll("'../public/", "'./public/"));
const csp = "default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self' https: http://localhost:* http://127.0.0.1:*; object-src 'none'; base-uri 'none'; form-action 'none'";
for (const name of ['index.html', 'related.html']) {
  let html = await readFile(join(root, 'public', name), 'utf8');
  html = html.replace('<meta charset="UTF-8">', `<meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="referrer" content="same-origin"><link rel="icon" href="data:,">`)
    .replace(/(href|src)="\//g, '$1="./')
    .replace(/<script[^>]*src="\.\/(?:app|related)\.js"[^>]*><\/script>/, '<script type="module" src="./boot.mjs"></script>');
  await writeFile(join(site, name), html);
}

// PDF.js distributes a universal bundle. Compile out its Node-only branches;
// dead-code elimination then removes filesystem/stream factories entirely.
for (const name of ['pdf.mjs', 'pdf.worker.mjs']) {
  const filename = join(root, 'node_modules', 'pdfjs-dist', 'build', name);
  let source = await readFile(filename, 'utf8');
  if (!source.includes('const isNodeJS =')) throw Error('PDF.js changed its environment detection; review the browser build.');
  source = source.replace(/^const isNodeJS = .*;$/m, 'const isNodeJS = false;');
  await build({ stdin: { contents: source, sourcefile: name, resolveDir: root }, outfile: join(site, 'vendor', name), bundle: true, platform: 'browser', format: 'esm', target: 'es2022', treeShaking: true, minifySyntax: true, minifyWhitespace: true, minifyIdentifiers: false, legalComments: 'eof' });
}
for (const dir of ['cmaps', 'standard_fonts', 'wasm']) await cp(join(root, 'node_modules', 'pdfjs-dist', dir), join(site, 'vendor', dir), { recursive: true });
await cp(join(root, 'node_modules', 'pdfjs-dist', 'LICENSE'), join(site, 'vendor', 'PDFJS-LICENSE.txt'));
await cp(join(root, 'third_party', 'paper-reading'), join(site, 'licenses', 'paper-reading'), { recursive: true });

async function audit(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const filename = join(directory, entry.name);
    if (entry.isDirectory()) { await audit(filename); continue; }
    if (!/\.(?:m?js|html|css)$/.test(filename)) continue;
    const source = await readFile(filename, 'utf8');
    // A compressed font string contains the letters "fs"; check module/runtime
    // references, not coincidental glyph bytes or ordinary "node" object keys.
    if (/server\.mjs|["'](?:node:|fs(?:\/|["']))|getBuiltinModule|require\(|process\.versions/.test(source)) throw Error(`Server reference in ${filename}`);
    if (entry.name.endsWith('.html') && /(?:src|href)="https?:/.test(source)) throw Error(`Remote dependency in ${filename}`);
  }
}
await audit(site);
console.log('Static site built and audited: site/');
