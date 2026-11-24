// Runs the teller against the live Stein devnet, with a script in place of
// the model, so it needs no API key. Everything else is real: the runtime,
// the tools, the devnet's nodes, and the wallet core's signature.
//
//   pnpm build
//   pnpm keygen                  # once: makes agent.seed and prints the address
//   pnpm demo                    # read the chain, and try two transfers
//   pnpm demo <address> <amount> # send that amount to that address
//
// The script stands where a model would decide. It asks for one transfer
// over the limit, to show the refusal, then one within it.

import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { Runtime } from '@cintelisai/agent-runtime';
import { loadPackage } from '@cintelisai/agent-runtime/node';
import { scriptedProvider } from '@cintelisai/agent-runtime/testing';

const root = fileURLToPath(new URL('..', import.meta.url));
if (!existsSync(`${root}agent.seed`)) {
  console.error('There is no agent.seed. Run: pnpm keygen');
  process.exit(1);
}

// With no recipient given, the demo pays an address made from a fixed,
// public seed: a sink for devnet coins, of no value.
const { loadCore } = await import('../dist/core/core.mjs');
const core = await loadCore(readFileSync(`${root}dist/core/stein_wallet_core.wasm`));
const to = process.argv[2] ?? core.addressFromSeed(new Uint8Array(32).fill(7));
const amount = process.argv[3] ?? '0.1';
core.decodeAddress(to);

const teller = await loadPackage(root);
const model = scriptedProvider([
  { toolCalls: [{ name: 'stein_status', arguments: {} }, { name: 'stein_account', arguments: {} }] },
  { text: '(a model would sum up the chain and the account here)' },
  { toolCalls: [{ name: 'stein_transfer', arguments: { to, amount: '50', reason: 'demo: over the limit' } }] },
  { text: '(a model would explain the refusal here)' },
  { toolCalls: [{ name: 'stein_transfer', arguments: { to, amount, reason: 'demo: within the limit' } }] },
  { toolCalls: [{ name: 'stein_account', arguments: {} }] },
  { text: '(a model would report the transfer here)' },
]);

const runtime = new Runtime({
  packages: [teller],
  providers: { anthropic: model },
  // The key reaches the tools here, and only here. It is not printed.
  variables: { STEIN_AGENT_SEED: readFileSync(`${root}agent.seed`, 'utf8').trim() },
});
const thread = await runtime.createThread('stein_teller');

for (const message of [
  'How is the chain, and what is in your account?',
  `Send 50 STEIN to ${to}`,
  `Send ${amount} STEIN to ${to}`,
]) {
  console.log(`\n> ${message}`);
  for await (const event of thread.send(message)) {
    if (event.type !== 'tool_call_done') continue;
    const { result } = event;
    console.log(`  → ${event.toolCall.function?.name ?? event.toolCall.name}`);
    if (result.status === 'success') {
      for (const [key, value] of Object.entries(JSON.parse(result.result))) console.log(`      ${key}: ${value}`);
    } else {
      console.log(`      ${result.error}`);
    }
  }
}
