import { hashPayload } from 'sic-escrow-mcp';
import { isAddressEqual, zeroAddress, zeroHash } from 'viem';
import { amount, GROSS, FEE_BPS, requireThat } from './policy.mjs';

// A tiny off-chain job. The poster and worker have different implementations.
const rows = ['L-01,845', 'L-02,1200', 'L-01,845', 'L-03,-150', 'L-04,99', 'L-02,1200'];
export const spec = [
  'Reconcile the ferry kiosk. Deduplicate by ticket and reject conflicting amounts.',
  'Return compact JSON with keys count and cents, in that order.',
  'ticket,cents', ...rows,
].join('\n');
export const order = Object.freeze({ amountUsdc: amount(GROSS), inSeconds: '86400', spec });

export function reconcile(text) {
  const [, csv] = text.split('\nticket,cents\n');
  requireThat(csv && csv.length < 4096, 'no ticket data');
  const tickets = new Map();
  for (const line of csv.split('\n')) {
    requireThat(/^L-\d{2},-?[0-9]{1,7}$/.test(line), 'invalid ticket');
    const [id, raw] = line.split(',');
    const cents = Number(raw);
    requireThat(!tickets.has(id) || tickets.get(id) === cents, 'conflicting duplicate');
    tickets.set(id, cents);
  }
  return JSON.stringify({ count: tickets.size, cents: [...tickets.values()].reduce((a, b) => a + b, 0) });
}

export function verifyAnswer(answer) {
  // Independent poster check against source entries, including the refund.
  const unique = [...new Set(rows)];
  let expected = 0;
  for (const line of unique) expected += Number(line.slice(line.indexOf(',') + 1));
  requireThat(answer === JSON.stringify({ count: unique.length, cents: expected }), 'incorrect delivery');
}

export const states = ['Open', 'Assigned', 'Submitted', 'Accepted'];
export const actors = ['poster', 'worker', 'worker', 'poster'];
export const tools = ['sic_post_task', 'sic_claim', 'sic_submit', 'sic_accept'];

export function verifyTask(task, id, parties, stage, result) {
  const index = states.indexOf(stage);
  requireThat(index >= 0 && task.id === id && task.statusName === stage, 'unexpected task or state');
  requireThat(isAddressEqual(task.poster, parties.poster)
    && isAddressEqual(task.worker, index ? parties.worker : zeroAddress), 'wrong party');
  // SICEscrow._close clears the remaining principal. TaskPosted retains the price.
  requireThat(task.amount === (stage === 'Accepted' ? '0' : String(GROSS)) && task.feeBpsSnapshot === FEE_BPS
    && task.specHash === hashPayload(spec), 'contract terms changed');
  requireThat(BigInt(task.deadline) > BigInt(task.postedAt), 'invalid deadline');
  if (index >= 2) {
    verifyAnswer(result);
    requireThat(task.resultHash === hashPayload(result)
      && BigInt(task.submittedAt) >= BigInt(task.postedAt)
      && BigInt(task.submittedAt) <= BigInt(task.deadline), 'bad submission');
  } else {
    requireThat(task.resultHash === zeroHash && task.submittedAt === '0', 'unexpected submission');
  }
}
