// Tiny offline host. No server forwarding, links, network capabilities or permissions.
import { AppBridge, PostMessageTransport } from '@modelcontextprotocol/ext-apps/app-bridge';

async function start() {
  const { result, html } = JSON.parse(document.getElementById('payload').textContent);
  const frame = document.querySelector('iframe');
  const bridge = new AppBridge(null, { name: 'counterfoil-replay', version: '0.1.0' }, {});
  const channel = new PostMessageTransport(frame.contentWindow, frame.contentWindow);
  bridge.oninitialized = async () => {
    await bridge.sendToolInput({ arguments: {} });
    await bridge.sendToolResult(result);
  };
  await bridge.connect(channel);
  frame.srcdoc = html;
}

start().catch(() => { document.body.textContent = 'Cannot start local MCP Apps replay.'; });
