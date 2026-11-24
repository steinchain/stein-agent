// Makes the agent a key of its own and prints its address. The key goes to
// agent.seed, which git ignores, in the seed-file format the chain's
// command-line wallet reads. It is never printed.
//
//   pnpm build
//   pnpm keygen

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { loadCore } from '../dist/core/core.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const file = `${root}agent.seed`;
const SCHEME = 'fn-dsa-512-draft';

const core = await loadCore(readFileSync(`${root}dist/core/stein_wallet_core.wasm`));

let seed;
if (existsSync(file)) {
  seed = Buffer.from(readFileSync(file, 'utf8').trim().split(':')[1], 'hex');
  console.log('agent.seed is already there. Kept it.');
} else {
  seed = webcrypto.getRandomValues(new Uint8Array(32));
  writeFileSync(file, `${SCHEME}:${Buffer.from(seed).toString('hex')}\n`, { mode: 0o600 });
  console.log('Wrote agent.seed. Keep it out of git and out of chat.');
}

console.log(`The agent's address:\n  ${core.addressFromSeed(seed)}`);
console.log('Send it a little devnet STEIN from your wallet, and it can make transfers.');
