import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { RESOURCE_MIME_TYPE, EXTENSION_ID } from '@modelcontextprotocol/ext-apps/server';
import { connect } from '../src/bridge.mjs';
import { inspectWithNpx } from './npx.mjs';
import { verify } from '../src/receipt.mjs';
import { requireThat } from '../src/policy.mjs';

export const serverPath = fileURLToPath(new URL('../src/server.mjs', import.meta.url));
export const capabilities = { extensions: { [EXTENSION_ID]: { mimeTypes: [RESOURCE_MIME_TYPE] } } };

export async function inspectOpen(context, task) {
  await inspectWithNpx(context, task);
  const client = await connect('watch', serverPath, {}, [
    '--watch', new URL(context.url).port, context.escrow, context.usdc,
  ], capabilities);
  try {
    const { tools } = await client.listTools();
    requireThat(tools.length === 3 && tools.every(t => t.annotations.readOnlyHint), 'write tool on watcher');
    const result = await client.callTool({ name: 'counterfoil_open_tasks', arguments: {} });
    const open = result.structuredContent?.tasks;
    requireThat(!result.isError && open?.length === 1 && open[0].id === task.id, 'open task check failed');
    const detail = await client.callTool({ name: 'counterfoil_read_task', arguments: { taskId: task.id } });
    requireThat(!detail.isError && isDeepStrictEqual(detail.structuredContent?.task, task), 'watcher read mismatch');
    console.log('APP      read-only client listed 1 open task and independently read #' + task.id);
  } finally { await client.close(); }
}

export async function inspectReceipt(mode = [], expected = null) {
  const client = await connect('host', serverPath, {}, mode, capabilities);
  try {
    const { tools } = await client.listTools();
    const tool = tools.find(t => t.name === 'counterfoil_receipt');
    const uri = tool?._meta?.ui?.resourceUri;
    requireThat(uri === 'ui://counterfoil/receipt.html' && tools.length === 1
      && tool.annotations?.readOnlyHint, 'expected a single read-only receipt tool');
    const result = await client.callTool({ name: tool.name, arguments: {} });
    requireThat(!result.isError && result.content?.[0]?.text?.includes('MockUSDC'), 'missing text fallback');
    const checked = verify(result.structuredContent.receipt);
    if (expected) requireThat(isDeepStrictEqual(checked, expected), 'host read different receipt');
    const { contents } = await client.readResource({ uri });
    requireThat(contents[0]?.mimeType === RESOURCE_MIME_TYPE && contents[0].text.includes('<!doctype html>'),
      'app resource missing');
    return { checked, result, html: contents[0].text };
  } finally { await client.close(); }
}
