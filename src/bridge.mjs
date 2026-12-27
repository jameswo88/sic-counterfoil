import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createPublicClient, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { allowChain, authorize, checkConfig, distinct, endpoint, requireThat } from './policy.mjs';

export const bin = fileURLToPath(new URL('dist/mcp.js', import.meta.resolve('sic-escrow-mcp/package.json')));

// Only the SDK's standard OS paths and the entries below reach a subprocess.
// No shell, no inherited SIC_*, no installation or registry request at runtime.
export async function connect(label, script, env = {}, args = [], capabilities = {}) {
  const client = new Client({ name: 'counterfoil-' + label, version: '0.1.0' }, { capabilities });
  const transport = new StdioClientTransport({
    command: process.execPath, args: [script, ...args], env, stderr: 'ignore',
  });
  try {
    await client.connect(transport, { timeout: 10_000 });
    return client;
  } catch {
    await transport.close().catch(() => {});
    throw new Error('could not start ' + label);
  }
}

export async function sic(role, context, key) {
  authorize(role, 'sic_config');
  const signing = role === 'poster' || role === 'worker';
  requireThat(signing === Boolean(key), 'role and signer mismatch');
  distinct(context.usdc, context.escrow);
  const url = endpoint(context.url);
  const rpc = createPublicClient({ transport: http(url, {
    timeout: 4000, retryCount: 0, fetchOptions: { redirect: 'error' },
  }) });
  allowChain(await rpc.getChainId(), await rpc.request({ method: 'web3_clientVersion' }));
  const client = await connect(role, bin, {
    SIC_RPC_URL: url, SIC_USDC_ADDRESS: context.usdc, SIC_ESCROW_ADDRESS: context.escrow,
    SIC_MAINNET: 'false', SIC_MCP_ALLOW_WRITES: String(signing), SIC_MCP_MAX_TASK_USDC: '5',
    ...(signing ? { SIC_PRIVATE_KEY: key } : {}),
  });
  const call = async (name, args = {}) => {
    authorize(role, name);
    const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 25_000 });
    requireThat(!result.isError && result.content?.[0]?.type === 'text', role + ' failed: ' + name);
    return JSON.parse(result.content[0].text);
  };
  try {
    const config = await call('sic_config');
    checkConfig(config, context, signing ? privateKeyToAccount(key).address : null);
    return { call, config, close: () => client.close() };
  } catch (error) {
    await client.close().catch(() => {});
    throw error;
  }
}
