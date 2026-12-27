import { buildSync } from 'esbuild';
import { writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { inspectReceipt } from './client.mjs';

async function main() {
  const mode = process.argv[2] === '--latest' ? ['--latest'] : [];
  const { result, html } = await inspectReceipt(mode);
  const payload = JSON.stringify({ result, html }).replace(/</g, '\\u003c');
  const bundle = buildSync({
    entryPoints: [fileURLToPath(new URL('../ui/replay.mjs', import.meta.url))],
    platform: 'browser', target: 'es2020', bundle: true, write: false, minify: true,
    legalComments: 'inline', format: 'iife', logLevel: 'silent',
  }).outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  const source = [
    '<!doctype html><html lang="en"><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>Counterfoil · MCP Apps replay</title>',
    '<style>body{margin:0}iframe{display:block;width:100%;height:100vh;border:none}</style>',
    '<iframe title="Counterfoil MCP App" sandbox="allow-scripts"></iframe>',
    '<script type="application/json" id="payload">' + payload + '</script>',
    '<script>' + bundle + '</script></html>',
  ].join('\n');
  const dir = new URL('../run/', import.meta.url);
  await mkdir(dir, { recursive: true });
  await writeFile(new URL('replay.html', dir), source);
  console.log('Open run/replay.html to replay the MCP result through AppBridge. No RPC or signer.');
}

main().catch(() => {
  console.error('Could not create the offline replay. Check the receipt and dependencies.');
  process.exitCode = 1;
});
