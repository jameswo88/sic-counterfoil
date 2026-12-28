# Counterfoil

**An interactive [SIC](https://github.com/siccfo/sic-escrow) receipt for Claude Desktop and other [MCP Apps](https://modelcontextprotocol.io/extensions/apps/overview) hosts.**

A ferry kiosk hires a second agent to reconcile six ticket rows. The worker finds two duplicates and a refund. The poster checks the answer before releasing **3.233757 MockUSDC**. Scrub through the four states to see where the funds were at each block.

[View the sample JSON](example/receipt.json) · [SIC live task board](https://siccfo.github.io/sic-escrow/) · [Official npm package](https://www.npmjs.com/package/sic-escrow-mcp) · [MIT](LICENSE)

![Counterfoil showing a local payment, a four-stage history and the poster, escrow, worker and treasury balances](example/receipt.png)

## Reproduce the hire

Use Node.js 22.16+ with npm and npx. Start in the repository root. The command below explicitly opts into writes on a **fresh, disposable local Anvil**. No API key, funded account, LLM subscription, preinstalled Foundry or external RPC is needed.

```sh
npm run reproduce
```

This runs `npm ci --ignore-scripts --no-audit --no-fund` and `npm run demo`. The install needs registry access and optional native packages. Keep dev dependencies enabled. The demo compiles locally, launches Anvil on a random loopback port, verifies payment, stops Anvil and reads the receipt back through MCP. Subsequent `npm run demo` runs use installed dependencies.

Open **`run/receipt.html`** in a browser. Select Posted, Claimed, Submitted and Accepted. The Balances tab shows deltas since the initial mint. Delivery shows the task and exact result. Evidence shows local transaction hashes, parties and transfer amounts. All values are simulated.

### Recorded output

```text
LOCAL    Anvil 31337 | SICEscrow-0.3.0 | MockUSDC (no monetary value)
PREVIEW  sic_post_task | no signer, no new block, no balance change
POSTER   sic_quote | 3.250007 gross = 3.233757 worker + 0.016250 fee
POSTER   sic_post_task | #1 Open | TaskPosted @ block 7
WORKER   sic_list_tasks -> 1 open | sic_read_task -> #1, spec hash matched
NPX      sic_list_tasks -> 1 open | sic_read_task -> #1 Open
APP      read-only client listed 1 open task and independently read #1
WORKER   sic_claim | #1 Assigned | TaskClaimed @ block 8
WORKER   reconcile 6 rows | {"count":4,"cents":1994}
WORKER   sic_submit | #1 Submitted | ResultSubmitted @ block 9
POSTER   independent recount + result hash matched | still locked 3.250007
POSTER   sic_accept | #1 Accepted | TaskAccepted @ block 10
CHECK    TaskAccepted + two ERC-20 transfers + balances agree
SETTLED  worker +3.233757 | fee +0.016250 | locked 0.000000 | allowance 0.000000
APP      receipt tool + MCP Apps resource + text fallback passed
DONE     Open run/receipt.html or inspect run/receipt.json. Local chain stopped.
```

The recorded example uses a separate rehearsal. Addresses and transaction hashes change on each run. Block 6 is the exact token approval performed by the published SIC client.

## Explore it without starting a chain

After installation, run `npm run replay` and open **`run/replay.html`**. The [scripted host](scripts/replay.mjs) asks the default server for an MCP tool result and its HTML resource. The generated file delivers the result to the sandboxed view through the official `AppBridge` and `PostMessageTransport`. It works offline. `npm run replay -- --latest` uses your last completed demo.

To use Claude Desktop, go to **Settings → Developer → Edit Config** and merge the entry below into your existing `mcpServers`. Replace the example path with the absolute path to this checkout. On Windows use forward slashes such as `C:/projects/sic-counterfoil/src/server.mjs`. If Node is missing from the desktop app's PATH, supply its absolute executable path. Restart the client. See the [local server guide](https://modelcontextprotocol.io/docs/develop/connect-local-servers).

```json
{
  "mcpServers": {
    "counterfoil": {
      "command": "node",
      "args": ["/absolute/path/to/sic-counterfoil/src/server.mjs"]
    }
  }
}
```

Ask **“Use counterfoil_receipt and show me the worker's net payment. Why is the final amount in escrow zero?”** MCP Apps hosts can render the interactive receipt. Text clients get the status timeline, gross, fee and net. Verification used scripted MCP clients and the official browser bridge. The Claude Desktop configuration is provided for manual use.

| Extra arguments after `server.mjs` | Tools and scope |
| --- | --- |
| None | `counterfoil_receipt` verifies the bundled fixture. No chain, network request or signer. |
| `--latest` | Same tool, pointing at `run/receipt.json`. |
| `--watch PORT ESCROW USDC` | Adds `counterfoil_open_tasks` and `counterfoil_read_task` for a local Anvil deployment. Pass a decimal port and two public contract addresses. The watcher requires the demo's configuration and up to 50 tasks. No signer. |
| `--enable-local-demo` | Adds `counterfoil_run_local`, a no-argument tool for a fresh rehearsal. Explicit local writes, disposable keys, fixed job. Never points at an existing deployment. |

These modes are mutually exclusive. A watcher always labels its live queries separately from the fixture tool. The disposable chain exists only while the demo is running. To try the watcher yourself, keep a separate compatible local Anvil running.

## What is verified

1. **Discover.** The [worker](scripts/scenario.mjs) uses `sic_list_tasks` and `sic_read_task`. A second [scripted client](scripts/npx.mjs) launches **`npx -y sic-escrow-mcp`** offline against the installed npm pin, repeats the reads without a signer and checks that the results agree. The [app client](scripts/client.mjs) also checks both watch tools while the task is Open.
2. **Deliver.** Separate deterministic poster and worker clients run the published `sic-escrow-mcp@0.1.1` stdio binary with different ephemeral signers and [role limits](src/policy.mjs). The spec and result travel off-chain in this example. The worker checks the task hash and computes the answer. The poster independently recounts tickets and checks the submitted bytes and deadline before accepting. [Job logic](src/job.mjs)
3. **Reconcile.** At acceptance SIC clears the remaining principal. The original price comes from `TaskPosted`. At 50 basis points, integer division floors the fee to 16,250 micro-units. The [receipt checker](src/receipt.mjs) matches `TaskAccepted` to two token transfers from escrow and compares all four balance changes. It also checks that the approval was consumed.
4. **Inspect.** `counterfoil_receipt` exposes a text fallback, structured result and `ui://counterfoil/receipt.html`. The resource bundles the official Apps SDK locally. The view requests no external origins.

| Command | Effect |
| --- | --- |
| `npm test` | Offline safety, accounting, tampering and stdio tests. |
| `npm run verify -- --example` | Check the bundled receipt without a running chain or wallet. |
| `npm run verify` | Check the last run. This tests internal consistency. A JSON file alone cannot prove settlement. |
| `node scripts/demo.mjs` | Explain the opt-in and exit without deploying. |

## Boundaries and source

The lockfile uses Zod 4.6.7 throughout for [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5). The upstream MCP package declares Zod 3, so the root project provides an npm override. We keep solc 0.8.26 and pin its transitive [tmp](https://github.com/advisories/GHSA-ph9p-34f9-6g65) package to 0.2.7. The local scenario exercises the pinned CLI and SDK. Recheck compatibility before changing either version.

- The only supported chain is a local Anvil reporting ID 31337. Base mainnet is refused even with `SIC_MAINNET=true`. No mainnet mode is offered. MockUSDC has no monetary value. SIC describes its contracts as unaudited.
- No user key is requested or read. Signers are generated in memory per rehearsal. Only the poster and worker subprocesses receive their own disposable keys. Keep the local machine trusted. Child environments are visible to sufficiently privileged local processes.
- The [sandbox](scripts/sandbox.mjs) reproduces the [upstream local deploy flow](https://github.com/siccfo/sic-escrow/blob/834b12def092c0008672f57defca35391e0a1e04/script/DeployLocal.s.sol) with solc 0.8.26, OpenZeppelin 5.4.0 and viem. It uses separate random roles, a 3-day review window, 100 / 1,000 MockUSDC caps and a 10,000 MockUSDC poster mint. The MCP spending cap is 5 MockUSDC.
- [Three unmodified Solidity files](vendor/sic/src) come from [SIC commit 834b12d](https://github.com/siccfo/sic-escrow/tree/834b12def092c0008672f57defca35391e0a1e04/src) under the [upstream MIT license](vendor/sic/LICENSE). Counterfoil code and artwork are [MIT licensed](LICENSE). The published SIC package and other dependencies retain their own licenses.
- This is a scripted teaching integration. It demonstrates the open-task path through acceptance. It leaves dispute handling, job discovery on public networks and custody outside its scope.
