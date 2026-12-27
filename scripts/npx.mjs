import { dirname, join } from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { connect } from '../src/bridge.mjs';
import { checkConfig, endpoint, requireThat } from '../src/policy.mjs';

// A literal npx -y sic-escrow-mcp client, independent of the poster and worker.
// npm run provides the adjacent npx CLI. Offline mode resolves the installed pin.
export async function inspectWithNpx(context, task) {
  const cli = process.env.npm_execpath;
  requireThat(cli && /[\\/]npm-cli\.js$/.test(cli), 'start this check with npm run demo');
  const npx = join(dirname(cli), 'npx-cli.js');
  requireThat(existsSync(npx), 'npx is required');
  const runtime = fileURLToPath(new URL('../run/', import.meta.url));
  const client = await connect('npx-viewer', npx, {
    npm_config_offline: 'true', npm_config_ignore_scripts: 'true', npm_config_update_notifier: 'false',
    npm_config_userconfig: join(runtime, 'no-user.npmrc'), npm_config_globalconfig: join(runtime, 'no-global.npmrc'),
    npm_config_cache: join(runtime, 'npm-cache'),
    SIC_MCP_ALLOW_WRITES: 'false', SIC_MAINNET: 'false', SIC_MCP_MAX_TASK_USDC: '5',
    SIC_RPC_URL: endpoint(context.url), SIC_ESCROW_ADDRESS: context.escrow, SIC_USDC_ADDRESS: context.usdc,
  }, ['-y', 'sic-escrow-mcp']);
  try {
    async function call(name, args = {}) {
      const result = await client.callTool({ name, arguments: args });
      requireThat(!result.isError && result.content[0]?.type === 'text', 'npx read failed');
      return JSON.parse(result.content[0].text);
    }
    checkConfig(await call('sic_config'), context);
    const open = (await call('sic_list_tasks')).filter(row => row.status === 'Open');
    requireThat(open.length === 1 && open[0].id === task.id, 'npx board mismatch');
    const selected = await call('sic_read_task', { taskId: open[0].id });
    requireThat(isDeepStrictEqual(selected, task), 'npx detail mismatch');
    console.log('NPX      sic_list_tasks -> 1 open | sic_read_task -> #' + selected.id + ' ' + selected.statusName);
  } finally { await client.close(); }
}
