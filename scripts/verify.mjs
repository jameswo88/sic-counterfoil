import { readFile } from 'node:fs/promises';
import { verify } from '../src/receipt.mjs';
import { amount } from '../src/policy.mjs';

async function main() {
  const file = new URL(process.argv[2] === '--example' ? '../example/receipt.json' : '../run/receipt.json', import.meta.url);
  const r = verify(JSON.parse(await readFile(file, 'utf8')));
  console.log('Consistent local example: #' + r.taskId + ', ' + amount(r.net) + ' MockUSDC to worker.');
  console.log('Offline consistency check only. No network request or claim of mainnet payment.');
}

main().catch(() => {
  console.error('Invalid or missing receipt. Run npm run demo first, or use npm run verify -- --example.');
  process.exitCode = 1;
});
