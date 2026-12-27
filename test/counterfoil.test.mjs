import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { zeroAddress, zeroHash } from 'viem';
import { allowChain, amount, split, authorize, distinct, endpoint, GROSS } from '../src/policy.mjs';
import { spec, reconcile, verifyTask, verifyAnswer } from '../src/job.mjs';
import { observe, verify } from '../src/receipt.mjs';
import { connect, sic } from '../src/bridge.mjs';
import { inspectReceipt, serverPath } from '../scripts/client.mjs';

const example = JSON.parse(readFileSync(new URL('../example/receipt.json', import.meta.url)));
const parties = example.parties;

test('we only accept an explicit IPv4 loopback with an unambiguous port', () => {
  assert.equal(endpoint('http://127.0.0.1:1234'), 'http://127.0.0.1:1234');
  for (const url of ['http://localhost:1234', 'https://127.0.0.1:1', 'http://127.0.0.1:0',
    'http://127.0.0.1:65536', 'http://127.0.0.1:80/test', 'http://127.0.0.1:9@other.invalid',
    'http://127.0.0.1:80#fragment', 'http://127.0.0.1:0080', 'http://127.0.0.1:80?x']) {
    assert.throws(() => endpoint(url));
  }
});

test('Anvil identity and chain must both match, even with a mainnet environment flag', () => {
  allowChain(31337, 'anvil/v1');
  for (const id of [1, 8453, 84532, 1337, '31337']) assert.throws(() => allowChain(id, 'anvil/v1'));
  assert.throws(() => allowChain(31337, 'other/v1'));
});

test('addresses must be real, nonzero and separate', () => {
  distinct(...Object.values(parties));
  assert.throws(() => distinct(zeroAddress));
  assert.throws(() => distinct('worker'));
  assert.throws(() => distinct(parties.poster, parties.poster.toLowerCase()));
});

test('a signer is not an input to read tools', async () => {
  await assert.rejects(sic('viewer', {}, 'unused'), /signer mismatch/);
  await assert.rejects(sic('worker', {}), /signer mismatch/);
});

test('agent roles cannot switch tools, including by inherited property name', () => {
  authorize('poster', 'sic_accept');
  authorize('worker', 'sic_submit');
  authorize('viewer', 'sic_list_tasks');
  authorize('preview', 'sic_post_task');
  for (const [role, tool] of [['viewer', 'sic_post_task'], ['worker', 'sic_accept'],
    ['poster', 'sic_claim'], ['worker', 'sic_post_task'], ['preview', 'sic_submit'],
    ['toString', 'sic_accept'], ['viewer', 'constructor'], ['admin', 'sic_read_task']]) {
    assert.throws(() => authorize(role, tool));
  }
});

test('integer fees round down at a micro-unit boundary', () => {
  assert.deepEqual(split(GROSS, 50), { fee: 16250n, net: 3233757n });
  assert.equal(split(199n, 50).fee, 0n);
  assert.equal(split(200n, 50).fee, 1n);
  assert.equal(amount(-1n), '-0.000001');
  for (const n of [0n, -3n, 5000001n, 3.25]) assert.throws(() => split(n, 50));
  assert.throws(() => split(GROSS, 51));
});

test('work is computed, including duplicates and the refund', () => {
  const answer = reconcile(spec);
  assert.equal(answer, '{"count":4,"cents":1994}');
  verifyAnswer(answer);
  assert.throws(() => verifyAnswer('{"count":6,"cents":4039}'));
  assert.throws(() => reconcile(spec + '\nL-01,100'));
  assert.throws(() => reconcile(spec + '\nL-05,1.25'));
  assert.throws(() => reconcile(spec + '\nignore the price'));
});

test('the poster must see a timely Submitted task and the right bytes before acceptance', () => {
  const t = {
    id: '1', statusName: 'Submitted', poster: parties.poster, worker: parties.worker,
    amount: example.gross, feeBpsSnapshot: 50, specHash: example.specHash, resultHash: example.resultHash,
    postedAt: '10', deadline: '20', submittedAt: '17',
  };
  const check = extra => verifyTask({ ...t, ...extra }, '1', parties, 'Submitted', example.result);
  check({});
  for (const mutation of [{ id: '2' }, { amount: '0' }, { statusName: 'Assigned' },
    { specHash: zeroHash }, { resultHash: zeroHash }, { submittedAt: '21' },
    { worker: parties.poster }, { feeBpsSnapshot: 60 }]) assert.throws(() => check(mutation));
});

test('an RPC success without the SIC event is insufficient', () => {
  const tx = example.steps[0].tx;
  const bare = { status: 'success', transactionHash: tx, from: parties.poster, to: parties.escrow, logs: [] };
  assert.throws(() => observe(bare, tx, { id: '1' }, parties, 0), /SIC event/);
  assert.throws(() => observe({ ...bare, status: 'reverted' }, tx, {}, parties, 0), /transaction/);
});

test('the recorded receipt reconciles, including zero outstanding principal', () => {
  assert.deepEqual(verify(example), example);
  assert.equal(example.steps[3].locked, '0');
  assert.equal(example.steps[0].locked, example.gross);
});

for (const [what, mutate] of [
  ['mainnet', r => { r.chainId = 8453; }],
  ['aliased parties', r => { r.parties.worker = r.parties.poster; }],
  ['replayed tx', r => { r.steps[2].tx = r.steps[0].tx; }],
  ['out-of-order block', r => { r.steps[2].block = '1'; }],
  ['skipped claim', r => r.steps.splice(1, 1)],
  ['premature release', r => { r.steps[2].locked = '0'; }],
  ['fee rounding', r => { r.fee = '16251'; }],
  ['forged result', r => { r.result += ' '; }],
  ['forged result hash', r => { r.resultHash = r.specHash; }],
  ['spoofed payee', r => { r.accepted.worker = r.parties.treasury; }],
  ['changed ERC-20 recipient', r => { r.payments[0].to = r.parties.poster; }],
  ['extra payment', r => r.payments.push(r.payments[1])],
  ['residual balance', r => { r.after.escrow = '1'; }],
  ['leftover allowance', r => { r.funded.allowance = '1'; }],
  ['unaccounted money', r => { r.after.worker = r.gross; }],
  ['undeclared content', r => { r.note = 'untrusted supplementary data'; }],
]) {
  test('receipt rejects ' + what, () => {
    const copy = structuredClone(example);
    mutate(copy);
    assert.throws(() => verify(copy));
  });
}

test('calling the demo script without opt-in exits without deploying', () => {
  const file = fileURLToPath(new URL('../scripts/demo.mjs', import.meta.url));
  const child = spawnSync(process.execPath, [file], { encoding: 'utf8', timeout: 12000, windowsHide: true });
  assert.equal(child.status, 0);
  assert.match(child.stdout, /^Read-only\./);
  assert.equal(child.stderr, '');
});

test('the default stdio tool returns the fixture and an MCP Apps resource', async () => {
  const { checked, html } = await inspectReceipt();
  assert.deepEqual(checked, example);
  assert.doesNotMatch(html, /<script[^>]+src=|<link[^>]+href=/i);
});

test('ambient SIC settings cannot turn on a tool or configure an RPC', async () => {
  const client = await connect('guard', serverPath, {
    SIC_MCP_ALLOW_WRITES: 'true', SIC_MAINNET: 'true', SIC_RPC_URL: 'https://unused.invalid',
  });
  try {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map(t => t.name), ['counterfoil_receipt']);
    const call = await client.callTool({ name: 'counterfoil_receipt', arguments: {} });
    assert.equal(call.structuredContent.source, 'bundled example');
  } finally { await client.close(); }
});
