import { readFile } from 'node:fs/promises';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { sic } from './bridge.mjs';
import { amount, distinct, endpoint, requireThat } from './policy.mjs';
import { verify } from './receipt.mjs';
import { page } from './page.mjs';

const uri = 'ui://counterfoil/receipt.html';
const server = new McpServer({ name: 'counterfoil', version: '0.1.0' });
const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const meta = { ui: { resourceUri: uri } };

function response(receipt, source) {
  const lines = [
    'Anvil 31337 / MockUSDC, no monetary value. Source: ' + source + '.',
    'Task #' + receipt.taskId + ' | ' + receipt.steps.map(x => x.state).join(' -> '),
    amount(receipt.gross) + ' gross, ' + amount(receipt.net) + ' to worker, ' + amount(receipt.fee) + ' fee.',
    'Escrow and allowance both zero. Receipt checks passed. No mainnet transaction.',
  ];
  return { content: [{ type: 'text', text: lines.join('\n') }], structuredContent: { receipt, source } };
}

function failed(text) {
  return { isError: true, content: [{ type: 'text', text }] };
}

async function watch(context, run) {
  let client;
  try {
    client = await sic('viewer', context);
    requireThat(BigInt(client.config.nextTaskId) <= 51n, 'watch supports 50 local tasks');
    const data = await run(client.call);
    return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data };
  } catch {
    return failed('Local SIC read failed. Check the task id, chain and deployment.');
  } finally { await client?.close().catch(() => {}); }
}

function registerWatch(port, escrow, usdc) {
  const context = { url: endpoint('http://127.0.0.1:' + port), escrow, usdc };
  distinct(escrow, usdc);
  server.registerTool('counterfoil_open_tasks', {
    description: 'List Open tasks on this local Anvil (up to 50 total tasks). Units are micro MockUSDC.',
    inputSchema: {}, annotations: readOnly,
  }, () => watch(context, async call => ({
    tasks: (await call('sic_list_tasks')).filter(t => t.status === 'Open'),
  })));
  server.registerTool('counterfoil_read_task', {
    description: 'Read one local SIC task. The remaining principal is zero after settlement.',
    inputSchema: { taskId: z.string().regex(/^[1-9]\d{0,17}$/) }, annotations: readOnly,
  }, ({ taskId }) => watch(context, async call => ({ task: await call('sic_read_task', { taskId }) })));
}

function registerLocalDemo() {
  let busy = false;
  registerAppTool(server, 'counterfoil_run_local', {
    title: 'Rehearse a hire on a disposable Anvil',
    description: 'Start and stop a fresh local 31337 simulation. Uses disposable agents and mock tokens only.',
    inputSchema: {}, annotations: {
      readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false,
    }, _meta: meta,
  }, async () => {
    if (busy) return failed('A rehearsal is already running.');
    busy = true;
    try {
      const { runScenario } = await import('../scripts/scenario.mjs');
      return response(await runScenario(), 'fresh rehearsal');
    } catch {
      return failed('The local rehearsal failed. Run npm run demo in the project for a stage trace.');
    } finally { busy = false; }
  });
}

async function start(args) {
  const [mode] = args;
  const watchMode = mode === '--watch' && args.length === 4;
  requireThat(!args.length || watchMode || (args.length === 1 &&
    ['--latest', '--enable-local-demo'].includes(mode)), 'unknown mode');
  if (watchMode) registerWatch(...args.slice(1));
  if (mode === '--enable-local-demo') registerLocalDemo();
  const latest = mode === '--latest';
  const source = latest ? 'last local run' : 'bundled example';
  const file = new URL(latest ? '../run/receipt.json' : '../example/receipt.json', import.meta.url);
  registerAppTool(server, 'counterfoil_receipt', {
    title: 'Inspect the SIC payment receipt',
    description: 'Read and check a local MockUSDC example. No wallet, RPC or payment required.',
    inputSchema: {}, annotations: readOnly, _meta: meta,
  }, async () => {
    try { return response(verify(JSON.parse(await readFile(file, 'utf8'))), source); }
    catch { return failed('Receipt missing or invalid. Run npm run demo and try --latest.'); }
  });
  registerAppResource(server, 'Counterfoil', uri, { mimeType: RESOURCE_MIME_TYPE }, async () => ({
    contents: [{ uri, mimeType: RESOURCE_MIME_TYPE, text: page(),
      _meta: { ui: { prefersBorder: true, csp: { connectDomains: [], resourceDomains: [] } } } }],
  }));
  await server.connect(new StdioServerTransport());
}

start(process.argv.slice(2)).catch(() => {
  process.stderr.write('Use no args, --latest, --enable-local-demo, or --watch PORT ESCROW USDC.\n');
  process.exitCode = 1;
});
