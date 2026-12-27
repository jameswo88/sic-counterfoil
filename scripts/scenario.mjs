import { isDeepStrictEqual } from 'node:util';
import { isAddressEqual } from 'viem';
import { sic } from '../src/bridge.mjs';
import { amount, CHAIN, GROSS, FEE_BPS, requireThat, split } from '../src/policy.mjs';
import { order, reconcile, spec, states, verifyTask } from '../src/job.mjs';
import { observe, verify } from '../src/receipt.mjs';
import { withSandbox } from './sandbox.mjs';

// State and funds are always read back. A successful tools/call is not a receipt.
export async function runScenario({ report = () => {}, inspectOpen } = {}) {
  return withSandbox(async ({ context, addresses, balances, keys, rpc, receipt }) => {
    const clients = [];
    const start = async role => {
      const agent = await sic(role, context, keys[role]);
      clients.push(agent);
      return agent;
    };
    const parties = { ...addresses, escrow: context.escrow, usdc: context.usdc };
    const before = await balances();
    try {
      const reader = await start('preview');
      const c = reader.config;
      requireThat(c.nextTaskId === '1' && c.totalEscrowed === '0' && c.version === 'SICEscrow-0.3.0'
        && isAddressEqual(c.feeRecipient, parties.treasury) && isAddressEqual(c.arbiter, parties.arbiter)
        && c.maxTaskAmount === '100000000' && c.maxTotalEscrowed === '1000000000'
        && c.reviewWindow === '259200', 'unexpected deployment');
      report('LOCAL    Anvil 31337 | ' + c.version + ' | MockUSDC (no monetary value)');
      const height = await rpc.getBlockNumber();
      const dry = await reader.call('sic_post_task', order);
      const unchanged = dry.dryRun === true && !dry.tx && dry.writesEnabled === false
        && (await reader.call('sic_list_tasks')).length === 0
        && height === await rpc.getBlockNumber() && isDeepStrictEqual(before, await balances());
      requireThat(unchanged, 'preview changed the chain');
      report('PREVIEW  sic_post_task | no signer, no new block, no balance change');

      const poster = await start('poster');
      const worker = await start('worker');
      const quote = await poster.call('sic_quote', { amountUsdc: order.amountUsdc });
      const { net, fee } = split(GROSS, FEE_BPS);
      requireThat(quote.amount === String(GROSS) && quote.withinSpendLimit && quote.withinTaskCap
        && quote.workerNet === String(net) && quote.fee === String(fee) && quote.feeBps === FEE_BPS,
      'bad quote');
      report('POSTER   sic_quote | ' + amount(GROSS) + ' gross = ' + amount(net) + ' worker + ' + amount(fee) + ' fee');

      const post = await poster.call('sic_post_task', order);
      const taskId = post.taskId;
      requireThat(taskId === '1' && post.dryRun === false && post.tx, 'missing post');
      const steps = [];
      async function capture(index, tx, task, answer) {
        requireThat(tx.dryRun === false && tx.tx, 'expected local transaction');
        verifyTask(task, taskId, parties, states[index], answer);
        const row = observe(await receipt(tx.tx), tx.tx, task, parties, index);
        steps.push(row.observed);
        const s = row.observed;
        report(s.actor.toUpperCase().padEnd(9) + s.tool + ' | #' + taskId + ' ' + s.state + ' | ' + s.event + ' @ block ' + s.block);
        return row;
      }
      const open = (await worker.call('sic_list_tasks')).filter(t => t.status === 'Open');
      requireThat(open.length === 1 && open[0].id === taskId, 'expected one open task');
      const read = agent => agent.call('sic_read_task', { taskId });
      const listing = await read(worker);
      const posted = await capture(0, post, listing);
      const funded = await balances();
      requireThat(funded.escrow === String(GROSS) && funded.allowance === '0', 'funding mismatch');
      report('WORKER   sic_list_tasks -> 1 open | sic_read_task -> #1, spec hash matched');
      if (inspectOpen) await inspectOpen(context, listing);

      const claim = await worker.call('sic_claim', { taskId });
      await capture(1, claim, await read(reader));
      const result = reconcile(spec);
      report('WORKER   reconcile 6 rows | ' + result);
      const submitted = await worker.call('sic_submit', { taskId, result });
      const delivery = await read(poster);
      // Includes an independent answer check and the hash of the exact bytes supplied.
      await capture(2, submitted, delivery, result);
      requireThat(isDeepStrictEqual(funded, await balances()), 'funds moved before acceptance');
      report('POSTER   independent recount + result hash matched | still locked ' + amount(funded.escrow));
      const acceptedTx = await poster.call('sic_accept', { taskId });
      const settled = await capture(3, acceptedTx, await read(reader), result);
      const after = await balances();
      const final = await reader.call('sic_config');
      requireThat(final.totalEscrowed === '0' && final.nextTaskId === '2', 'residual escrow');
      const proof = verify({
        format: 'counterfoil/1', network: 'local Anvil', chainId: CHAIN, asset: 'MockUSDC',
        taskId, dryRunUnchanged: unchanged, parties, gross: quote.amount, fee: quote.fee,
        net: quote.workerNet, bps: listing.feeBpsSnapshot, spec, result, specHash: listing.specHash,
        resultHash: delivery.resultHash, steps, funding: posted.transfers[0],
        payments: settled.transfers, accepted: settled.accepted, before, funded, after,
      });
      report('CHECK    TaskAccepted + two ERC-20 transfers + balances agree');
      report('SETTLED  worker +' + amount(after.worker) + ' | fee +' + amount(after.treasury)
        + ' | locked ' + amount(after.escrow) + ' | allowance ' + amount(after.allowance));
      return proof;
    } finally {
      await Promise.allSettled(clients.map(c => c.close()));
    }
  });
}
