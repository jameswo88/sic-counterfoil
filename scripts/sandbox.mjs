import { spawn } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { once } from 'node:events';
import { createPublicClient, createWalletClient, http, parseEther, toHex, erc20Abi } from 'viem';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';
import { foundry } from 'viem/chains';
import solc from 'solc';
import { requireThat, allowChain, endpoint, CHAIN, FEE_BPS, MINT, distinct } from '../src/policy.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

function compile() {
  const sources = {};
  for (const name of ['SicSupportedChain', 'SICEscrow', 'MockUSDC']) {
    const path = 'src/' + name + '.sol';
    sources[path] = { content: readFileSync(join(root, 'vendor/sic', path), 'utf8') };
  }
  const settings = {
    optimizer: { enabled: true, runs: 200 }, viaIR: true, evmVersion: 'cancun',
    outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } },
  };
  const input = JSON.stringify({ language: 'Solidity', settings, sources });
  const output = JSON.parse(solc.compile(input, {
    import(name) {
      requireThat(/^@openzeppelin\/contracts\/(?:[\w-]+\/)*[\w-]+\.sol$/.test(name), 'unexpected import');
      return { contents: readFileSync(join(root, 'node_modules', name), 'utf8') };
    },
  }));
  requireThat(!output.errors?.some(e => e.severity === 'error'), 'vendor compilation failed');
  return name => {
    const contract = output.contracts['src/' + name + '.sol'][name];
    return { abi: contract.abi, bytecode: '0x' + contract.evm.bytecode.object };
  };
}

function binary() {
  const arch = { x64: 'amd64', arm64: 'arm64' }[process.arch];
  const tool = 'anvil-' + process.platform + '-' + arch;
  const pkg = dirname(fileURLToPath(import.meta.resolve('@foundry-rs/anvil/package.json')));
  const path = join(pkg, '..', tool, 'bin', process.platform === 'win32' ? 'anvil.exe' : 'anvil');
  requireThat(arch && existsSync(path), 'missing native Anvil package (install optional dependencies)');
  return path;
}

async function launch() {
  const env = { NO_COLOR: '1', FOUNDRY_DISABLE_NIGHTLY_WARNING: '1' };
  for (const name of ['SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR']) {
    if (process.env[name]) env[name] = process.env[name];
  }
  const child = spawn(binary(), [
    '--host', '127.0.0.1', '--port', '0', '--chain-id', String(CHAIN), '--no-cors',
    '--hardfork', 'cancun', '--accounts', '0',
  ], { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  const stop = () => { if (child.exitCode === null && !child.killed) child.kill(); };
  const interrupt = () => { stop(); process.exit(130); };
  process.once('exit', stop);
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);
  const close = async () => {
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      const done = once(child, 'close').catch(() => {});
      stop();
      await done;
    }
    process.off('exit', stop);
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
  };
  let timer;
  try {
    const url = await new Promise((resolve, reject) => {
      let buffer = '';
      const fail = () => reject(new Error('Anvil did not become ready'));
      timer = setTimeout(fail, 10_000);
      child.once('error', fail);
      child.once('exit', fail);
      function listen(chunk) {
        buffer = (buffer + chunk.toString()).slice(-8192);
        const match = buffer.match(/Listening on 127\.0\.0\.1:(\d+)\s/);
        if (match) {
          child.stdout.off('data', listen);
          child.stdout.resume();
          resolve('http://127.0.0.1:' + match[1]);
        }
      }
      child.stdout.on('data', listen);
    });
    const options = { chain: foundry, transport: http(endpoint(url), {
      timeout: 4000, retryCount: 0, fetchOptions: { redirect: 'error' },
    }), cacheTime: 0 };
    const rpc = createPublicClient(options);
    allowChain(await rpc.getChainId(), await rpc.request({ method: 'web3_clientVersion' }));
    return { url, rpc, options, close };
  } catch (error) {
    await close();
    throw error;
  } finally { clearTimeout(timer); }
}

function actor() {
  const key = generatePrivateKey();
  return { key, account: privateKeyToAccount(key) };
}

// Fixed, local equivalent of upstream script/DeployLocal.s.sol. No wallet inputs.
export async function withSandbox(use) {
  const artifact = compile();
  const { url, rpc, options, close } = await launch();
  try {
    const owner = actor(), poster = actor(), worker = actor();
    const treasury = actor().account.address, arbiter = actor().account.address;
    const addresses = { poster: poster.account.address, worker: worker.account.address, treasury, arbiter };
    distinct(owner.account.address, ...Object.values(addresses));
    for (const account of [owner.account, poster.account, worker.account]) {
      await rpc.request({ method: 'anvil_setBalance', params: [account.address, toHex(parseEther('10'))] });
    }
    const wallet = createWalletClient({ ...options, account: owner.account });
    async function receipt(hash) {
      const r = await rpc.waitForTransactionReceipt({ hash, timeout: 12_000, pollingInterval: 50 });
      requireThat(r.status === 'success', 'transaction reverted');
      return r;
    }
    async function deploy(name, args) {
      const hash = await wallet.deployContract({ ...artifact(name), args });
      return (await receipt(hash)).contractAddress;
    }
    const usdc = await deploy('MockUSDC', []);
    const escrow = await deploy('SICEscrow', [usdc, treasury, arbiter, FEE_BPS, 259_200n, false]);
    distinct(usdc, escrow, ...Object.values(addresses));
    async function write(name, address, functionName, args) {
      const hash = await wallet.writeContract({ abi: artifact(name).abi, address, functionName, args });
      await receipt(hash);
    }
    await write('SICEscrow', escrow, 'setMaxTaskAmount', [100_000_000n]);
    await write('SICEscrow', escrow, 'setMaxTotalEscrowed', [1_000_000_000n]);
    await write('MockUSDC', usdc, 'mint', [addresses.poster, MINT]);
    const token = (functionName, args) => rpc.readContract({ abi: erc20Abi, address: usdc, functionName, args });
    async function balances() {
      const [p, w, t, e, allowance] = await Promise.all([
        ...[addresses.poster, addresses.worker, treasury, escrow].map(a => token('balanceOf', [a])),
        token('allowance', [addresses.poster, escrow]),
      ]);
      return { poster: String(p), worker: String(w), treasury: String(t), escrow: String(e), allowance: String(allowance) };
    }
    return await use({ context: { url, usdc, escrow }, addresses, balances, receipt, rpc,
      keys: { poster: poster.key, worker: worker.key } });
  } finally { await close(); }
}
