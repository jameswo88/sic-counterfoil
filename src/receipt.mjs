import { z } from 'zod';
import { erc20Abi, isAddressEqual as same, parseEventLogs } from 'viem';
import { hashPayload, sicEscrowAbi } from 'sic-escrow-mcp';
import { distinct, GROSS, MINT, FEE_BPS, requireThat, split } from './policy.mjs';
import { actors, spec, states, tools, verifyAnswer } from './job.mjs';

const amount = z.string().regex(/^(0|[1-9][0-9]{0,17})$/);
const hash = z.string().regex(/^0x[0-9a-f]{64}$/);
const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const balances = z.object({ poster: amount, worker: amount, treasury: amount,
  escrow: amount, allowance: amount }).strict();
const events = ['TaskPosted', 'TaskClaimed', 'ResultSubmitted', 'TaskAccepted'];
const step = z.object({
  state: z.enum(states), tool: z.enum(tools), actor: z.enum(['poster', 'worker']),
  event: z.enum(events), tx: hash, block: amount, locked: amount,
}).strict();
const transfer = z.object({ from: address, to: address, units: amount }).strict();

const shape = z.object({
  format: z.literal('counterfoil/1'), network: z.literal('local Anvil'), chainId: z.literal(31337),
  asset: z.literal('MockUSDC'), taskId: z.literal('1'), dryRunUnchanged: z.literal(true),
  parties: z.object({ poster: address, worker: address, treasury: address,
    arbiter: address, escrow: address, usdc: address }).strict(),
  gross: amount, fee: amount, net: amount, bps: z.literal(FEE_BPS),
  spec: z.literal(spec), result: z.string().max(100), specHash: hash, resultHash: hash,
  steps: z.array(step).length(4), funding: transfer, payments: z.array(transfer).length(2),
  accepted: z.object({ taskId: amount, worker: address, workerNet: amount, fee: amount }).strict(),
  before: balances, funded: balances, after: balances,
}).strict();

// Parse successful receipts at the actual contract addresses, not just tool return values.
export function observe(r, hash, task, parties, index) {
  const actor = actors[index], event = events[index];
  requireThat(r.status === 'success' && r.transactionHash === hash
    && same(r.to, parties.escrow) && same(r.from, parties[actor]), 'unexpected transaction');
  const named = (contract, abi, eventName) => parseEventLogs({
    logs: r.logs.filter(log => same(log.address, contract)), abi, eventName, strict: true,
  });
  const logs = named(parties.escrow, sicEscrowAbi, event);
  requireThat(logs.length === 1 && String(logs[0].args.taskId) === task.id, 'missing or wrong SIC event');
  const args = logs[0].args;
  if (index === 0) {
    requireThat(same(args.poster, parties.poster) && args.amount === GROSS
      && args.feeBpsSnapshot === FEE_BPS && args.specHash === task.specHash
      && String(args.deadline) === task.deadline, 'post mismatch');
  } else {
    requireThat(same(args.worker, parties.worker), 'event names wrong worker');
    if (index === 2) requireThat(args.resultHash === task.resultHash, 'result mismatch');
  }
  const transfers = named(parties.usdc, erc20Abi, 'Transfer')
    .map(({ args: a }) => ({ from: a.from, to: a.to, units: String(a.value) }));
  requireThat(transfers.length === [1, 0, 0, 2][index], 'unexpected token movements');
  const observed = { state: task.statusName, tool: tools[index], actor, event, tx: hash,
    block: String(r.blockNumber), locked: task.amount };
  const accepted = index === 3 ? { taskId: String(args.taskId), worker: args.worker,
    workerNet: String(args.workerNet), fee: String(args.fee) } : null;
  return { observed, transfers, accepted };
}

function movement(rows, from, to, units) {
  requireThat(rows.filter(row => same(row.from, from) && same(row.to, to)
    && BigInt(row.units) === units).length === 1, 'wrong transfer');
}

// Offline checks establish internal consistency. A JSON file alone cannot prove finality.
export function verify(input) {
  const r = shape.parse(input);
  const p = r.parties;
  distinct(...Object.values(p));
  const { net, fee } = split(GROSS, r.bps);
  requireThat(BigInt(r.gross) === GROSS && BigInt(r.net) === net && BigInt(r.fee) === fee,
    'quote and integer split disagree');
  verifyAnswer(r.result);
  requireThat(hashPayload(r.spec) === r.specHash && hashPayload(r.result) === r.resultHash, 'payload mismatch');
  const ids = new Set();
  let block = 0n;
  for (const [i, s] of r.steps.entries()) {
    requireThat(s.state === states[i] && s.actor === actors[i] && s.tool === tools[i]
      && s.event === events[i] && BigInt(s.locked) === (i === 3 ? 0n : GROSS), 'invalid lifecycle');
    requireThat(BigInt(s.block) > block && !ids.has(s.tx), 'replayed or reordered transaction');
    ids.add(s.tx);
    block = BigInt(s.block);
  }
  requireThat(r.accepted.taskId === r.taskId && same(r.accepted.worker, p.worker)
    && r.accepted.workerNet === r.net && r.accepted.fee === r.fee, 'TaskAccepted mismatch');
  movement([r.funding], p.poster, p.escrow, GROSS);
  movement(r.payments, p.escrow, p.worker, net);
  movement(r.payments, p.escrow, p.treasury, fee);
  for (const [b, poster, worker, treasury, escrow] of [
    [r.before, MINT, 0n, 0n, 0n],
    [r.funded, MINT - GROSS, 0n, 0n, GROSS],
    [r.after, MINT - GROSS, net, fee, 0n],
  ]) {
    requireThat(BigInt(b.poster) === poster && BigInt(b.worker) === worker
      && BigInt(b.treasury) === treasury && BigInt(b.escrow) === escrow
      && b.allowance === '0', 'balances or allowance do not reconcile');
  }
  return r;
}
