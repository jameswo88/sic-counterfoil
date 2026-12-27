import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';

const read = file => readFileSync(new URL('../ui/' + file, import.meta.url), 'utf8');
const cache = new Map();

export function page(receipt = null) {
  const entry = receipt ? 'standalone' : 'host';
  if (!cache.has(entry)) {
    const result = buildSync({
      entryPoints: [fileURLToPath(new URL('../ui/' + entry + '.mjs', import.meta.url))],
      platform: 'browser', target: 'es2020', bundle: true, write: false, minify: true,
      charset: 'utf8', legalComments: 'inline', logLevel: 'silent', format: 'iife',
    });
    const js = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
    cache.set(entry, read('index.html')
      .replace('/* style */', () => read('styles.css'))
      .replace('/* entry */', () => js));
  }
  const data = JSON.stringify(receipt).replace(/</g, '\\u003c');
  return cache.get(entry).replace('<!-- payload -->', () => data);
}
