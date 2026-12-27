import { App } from '@modelcontextprotocol/ext-apps/app-with-deps';
import { fail, show } from './view.mjs';

const app = new App({ name: 'Counterfoil', version: '0.1.0' }, {});
app.ontoolresult = result => {
  try { show(result.structuredContent); }
  catch { fail('Unable to display this receipt.'); }
};
app.connect().catch(() => fail('Open the receipt tool in an MCP Apps host.'));
