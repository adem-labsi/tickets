// FR-038: the dashboard works with no internet access. Every file of `admin/build/` is read and
// any http:// or https:// URL fails the test, except names that are never fetched: XML namespace
// names (w3.org) and Svelte's links to its error and docs pages, which only appear inside
// error and warning message text. Pages, scripts and styles must load from /admin/ or be inline (data:).
// The build is made first when it is missing or older than the sources.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const build = join(root, 'build');

/** URLs that are names, not addresses: nothing ever loads them. */
const NEVER_FETCHED = [/^http:\/\/www\.w3\.org\//, /^https:\/\/svelte\.dev\/(?:e|docs)\//];
const TEXT = new Set(['.html', '.js', '.css', '.json', '.svg', '.txt', '.webmanifest']);

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));
}

const newest = (dir: string): number => Math.max(0, ...files(dir).map((f) => statSync(f).mtimeMs));

function ensure_build(): void {
  const index = join(build, 'index.html');
  const sources = Math.max(newest(join(root, 'src')), ...['svelte.config.js', 'vite.config.ts', 'package.json'].map((f) => statSync(join(root, f)).mtimeMs));
  if (existsSync(index) && statSync(index).mtimeMs >= sources) return;
  execFileSync(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), 'build'], { cwd: root, stdio: 'pipe', timeout: 240_000 });
}

describe('offline build (FR-038)', () => {
  let texts: { name: string; text: string }[] = [];

  beforeAll(() => {
    ensure_build();
    texts = files(build)
      .filter((f) => TEXT.has(extname(f)))
      .map((f) => ({ name: relative(build, f), text: readFileSync(f, 'utf8') }));
  }, 300_000);

  it('has an index page and scripts', () => {
    expect(texts.some((f) => f.name === 'index.html')).toBe(true);
    expect(texts.filter((f) => f.name.endsWith('.js')).length).toBeGreaterThan(0);
  });

  it('names no web address', () => {
    const found = texts.flatMap(({ name, text }) =>
      [...text.matchAll(/https?:\/\/[^\s"'`)<>\\]+/g)].map((m) => m[0]).filter((url) => !NEVER_FETCHED.some((ok) => ok.test(url))).map((url) => `${name}: ${url}`),
    );
    expect(found).toEqual([]);
  });

  it('loads nothing from another host in pages and styles', () => {
    const found = texts
      .filter((f) => f.name.endsWith('.html') || f.name.endsWith('.css'))
      .flatMap(({ name, text }) => {
        const refs = [
          ...[...text.matchAll(/\b(?:src|href)\s*=\s*["']([^"']*)["']/g)].map((m) => m[1]!),
          ...[...text.matchAll(/url\(\s*["']?([^"')]*)["']?\s*\)/g)].map((m) => m[1]!),
          ...[...text.matchAll(/@import\s+["']([^"']+)["']/g)].map((m) => m[1]!),
        ];
        // Same-site paths, inline data, or relative files only; `//host/…` is another host.
        return refs.filter((r) => r.startsWith('//') || /^[a-z][a-z0-9+.-]*:/i.test(r) && !r.startsWith('data:')).map((r) => `${name}: ${r}`);
      });
    expect(found).toEqual([]);
  });

  it('serves everything under /admin/', () => {
    const index = texts.find((f) => f.name === 'index.html')!.text;
    const paths = [...index.matchAll(/(?:href|src)\s*=\s*["'](\/[^"']*)["']|import\(\s*["'](\/[^"']*)["']/g)].map((m) => m[1] ?? m[2]!);
    expect(paths.length).toBeGreaterThan(0);
    expect(paths.filter((p) => !p.startsWith('/admin/'))).toEqual([]);
  });
});
