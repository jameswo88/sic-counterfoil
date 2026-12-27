import { isAddress, isAddressEqual, zeroAddress } from 'viem';

export const CHAIN = 31337;
export const GROSS = 3_250_007n;
export const FEE_BPS = 50;
export const MINT = 10_000_000_000n;

export function requireThat(ok, label) {
  if (!ok) throw new Error(label);
}

export function amount(units) {
  const n = BigInt(units);
  const v = n < 0n ? -n : n;
  return (n < 0n ? '-' : '') + v / 1_000_000n + '.' + String(v % 1_000_000n).padStart(6, '0');
}

export function split(gross, bps) {
  requireThat(typeof gross === 'bigint' && gross > 0n && gross <= 5_000_000n, 'amount outside demo budget');
  requireThat(Number.isInteger(bps) && bps === FEE_BPS, 'unexpected fee');
  const fee = gross * BigInt(bps) / 10_000n;
  return { fee, net: gross - fee };
}

export function endpoint(url) {
  requireThat(typeof url === 'string' && /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(url)
    && Number(url.split(':')[2]) <= 65535, 'expected a loopback Anvil endpoint');
  return url;
}

export function allowChain(chainId, version) {
  requireThat(chainId === CHAIN && /^anvil\//i.test(version), 'only local Anvil 31337 is supported');
}

export function distinct(...addresses) {
  requireThat(addresses.every(a => typeof a === 'string' && isAddress(a) && !isAddressEqual(a, zeroAddress))
    && new Set(addresses.map(a => a.toLowerCase())).size === addresses.length, 'invalid or reused address');
}

const permissions = {
  preview: ['sic_post_task'],
  viewer: [],
  poster: ['sic_post_task', 'sic_accept'],
  worker: ['sic_claim', 'sic_submit'],
};
const reads = ['sic_config', 'sic_quote', 'sic_list_tasks', 'sic_read_task'];

export function authorize(role, name) {
  requireThat(Object.hasOwn(permissions, role) && (reads.includes(name)
    || permissions[role].includes(name)), 'role disallows this tool');
}

export function checkConfig(c, context, signer = null) {
  requireThat(c.chainId === CHAIN && c.mainnetEnabled === false && c.decimals === 6
    && c.feeBps === FEE_BPS && !c.newTasksPaused && c.mcpSpendLimitBaseUnits === '5000000'
    && isAddressEqual(c.escrow, context.escrow) && isAddressEqual(c.usdc, context.usdc)
    && c.writesEnabled === Boolean(signer)
    && (signer ? isAddressEqual(c.signer, signer) : c.signer === null), 'SIC configuration mismatch');
}
