import { mkdir, writeFile } from 'node:fs/promises';
import { inspectOpen, inspectReceipt } from './client.mjs';
import { page } from '../src/page.mjs';

async function main() {
  if (process.argv.length !== 3 || process.argv[2] !== '--local-writes') {
    console.log('Read-only. Use npm run demo to opt into disposable local writes.');
    return;
  }
  const { runScenario } = await import('./scenario.mjs');
  const proof = await runScenario({ report: console.log, inspectOpen });
  const dir = new URL('../run/', import.meta.url);
  await mkdir(dir, { recursive: true });
  await writeFile(new URL('receipt.json', dir), JSON.stringify(proof, null, 2) + '\n');
  await inspectReceipt(['--latest'], proof);
  await writeFile(new URL('receipt.html', dir), page(proof));
  console.log('APP      receipt tool + MCP Apps resource + text fallback passed');
  console.log('DONE     Open run/receipt.html or inspect run/receipt.json. Local chain stopped.');
}

main().catch(() => {
  // RPC and signing errors can include sensitive arguments. Never echo them.
  console.error('Rehearsal failed. Check the last completed stage, Node version and native dependencies.');
  process.exitCode = 1;
});
