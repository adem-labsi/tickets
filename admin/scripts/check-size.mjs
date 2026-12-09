// Bundle budget (plan: initial JS ≤ 300 kB gzip). Run after `npm run build` (`npm run build:check`).
// "Initial JS" is what the first page needs before it runs: every script index.html preloads or
// imports, plus everything those import statically. Route pages loaded later do not count.
// Exit code 1 when over budget or when the build is missing.
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

export const BUDGET_BYTES = 300 * 1024;
const BASE = '/admin/';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const build = join(root, 'build');

/** Absolute paths of the JS the first page loads, static imports followed. */
export function initial_scripts(build_dir = build) {
  const html = readFileSync(join(build_dir, 'index.html'), 'utf8');
  const to_file = (href) => join(build_dir, href.startsWith(BASE) ? href.slice(BASE.length) : href.replace(/^\//, ''));
  const queue = [...html.matchAll(/(?:href|import\()\s*=?\s*["']([^"']+\.js)["']/g)].map((m) => to_file(m[1]));
  const seen = new Set();
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const code = readFileSync(file, 'utf8');
    // Static imports only (`import … from "./x.js"`, `import "./x.js"`); `import("…")` is lazy.
    for (const m of code.matchAll(/(?:\bfrom\s*|\bimport\s*)["'](\.{1,2}\/[^"']+\.js)["']/g)) queue.push(resolve(dirname(file), m[1]));
  }
  return [...seen].sort();
}

export const gzip_size = (file) => gzipSync(readFileSync(file), { level: 9 }).length;

const format_kb = (n) => `${(n / 1024).toFixed(1)} kB`;

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!existsSync(join(build, 'index.html'))) {
    console.error('admin/build/index.html is missing: run `npm run build` first.');
    process.exit(1);
  }
  const files = initial_scripts().map((f) => ({ name: relative(build, f), raw: readFileSync(f).length, gzip: gzip_size(f) }));
  files.sort((a, b) => b.gzip - a.gzip);
  const total = files.reduce((s, f) => s + f.gzip, 0);
  for (const f of files) console.log(`${format_kb(f.gzip).padStart(10)}  ${f.name}`);
  console.log(`${format_kb(total).padStart(10)}  initial JS, gzip (${files.length} files; budget ${format_kb(BUDGET_BYTES)})`);
  if (total > BUDGET_BYTES) {
    console.error(`Over budget by ${format_kb(total - BUDGET_BYTES)}.`);
    process.exit(1);
  }
}
