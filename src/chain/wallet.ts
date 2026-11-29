// The agent's wallet: its key, the chain it signs for, and the limits its
// operator set. Everything here is read from the runtime's variables. The
// model never sees the seed: no tool returns it, and it is in no prompt.

import { readFile } from 'node:fs/promises';
import type { ThreadState, VariableDefinition } from '@cintelisai/agent-spec';
import { ONE_STEIN, parseStein } from './amount.js';
import { NETWORKS, type Network, Rpc } from './rpc.js';

/** The part of the wallet core this package uses. See vendor/core.d.mts. */
export interface Core {
  addressFromSeed(seed: Uint8Array): string;
  decodeAddress(text: string): Uint8Array;
  signTransfer(request: {
    seed: Uint8Array;
    chainId: bigint;
    nonce: bigint;
    expiresAt: bigint;
    minFeePerByte: bigint;
    to: string;
    amount: bigint;
    registerKey: boolean;
  }): { id: string; fee: bigint; raw: Uint8Array };
}

/** The scheme of the accounts the wallet core signs for. */
export const SCHEME = 'fn-dsa-512-draft';

let loading: Promise<Core> | undefined;
/** The wallet core, loaded once. It is the chain's own FN-DSA, in WebAssembly. */
export function core(): Promise<Core> {
  loading ??= (async () => {
    const dir = new URL('../core/', import.meta.url);
    const module = (await import(new URL('core.mjs', dir).href)) as {
      loadCore(source: BufferSource): Promise<Core>;
    };
    return module.loadCore(await readFile(new URL('stein_wallet_core.wasm', dir)));
  })();
  return loading;
}

/** What the read-only tools may be given. */
export const NETWORK_VARIABLES: VariableDefinition[] = [
  {
    name: 'STEIN_NETWORK',
    type: 'text',
    required: false,
    description: 'The network: devnet, testnet or mainnet. Default: devnet.',
  },
  {
    name: 'STEIN_RPC',
    type: 'text',
    required: false,
    description: "Node endpoints, separated by commas, tried in order. Default: the network's public endpoints.",
  },
];

/** What the tools that use the agent's key need. */
export const WALLET_VARIABLES: VariableDefinition[] = [
  ...NETWORK_VARIABLES,
  {
    name: 'STEIN_AGENT_SEED',
    type: 'secret',
    required: true,
    description: `The agent's key: a seed file's text, "${SCHEME}:" and 64 hex characters.`,
  },
  {
    name: 'STEIN_CHAIN_ID',
    type: 'text',
    required: false,
    description: "The only chain the agent signs for. Default: the network's chain id (31337 for the devnet).",
  },
  {
    name: 'STEIN_MAX_PER_TRANSFER',
    type: 'text',
    required: false,
    description: 'The most one transfer may move, in STEIN. Default: 1.',
  },
  {
    name: 'STEIN_MAX_PER_THREAD',
    type: 'text',
    required: false,
    description: 'The most one conversation may spend, amounts and fees together, in STEIN. Default: 5.',
  },
];

/** A variable's value, or undefined when it is not set. */
async function optional(state: ThreadState, name: string): Promise<string | undefined> {
  try {
    return (await state.env(name)).trim() || undefined;
  } catch {
    return undefined;
  }
}

/** The network named by STEIN_NETWORK, the devnet when it is not set. */
export async function network(state: ThreadState): Promise<Network> {
  const name = (await optional(state, 'STEIN_NETWORK'))?.toLowerCase() ?? 'devnet';
  if (name !== 'devnet' && name !== 'testnet' && name !== 'mainnet') {
    throw new Error('STEIN_NETWORK must be devnet, testnet or mainnet.');
  }
  return NETWORKS[name];
}

/** Why a network cannot be used until it is launched, unless the operator names its endpoints and chain id. */
function notLaunched(n: Network): Error {
  return new Error(
    `Stein Chain's ${n.name} is not launched yet. Use the devnet, or set STEIN_RPC and STEIN_CHAIN_ID for it yourself.`,
  );
}

export async function rpc(state: ThreadState): Promise<Rpc> {
  const list = await optional(state, 'STEIN_RPC');
  if (list) {
    return new Rpc(
      list
        .split(',')
        .map((e) => e.trim().replace(/\/+$/, ''))
        .filter(Boolean),
    );
  }
  const n = await network(state);
  if (n.endpoints.length === 0) throw notLaunched(n);
  return new Rpc(n.endpoints);
}

function parseSeed(text: string): Uint8Array {
  const trimmed = text.trim();
  const at = trimmed.indexOf(':');
  const scheme = at < 0 ? '' : trimmed.slice(0, at);
  const hex = at < 0 ? trimmed : trimmed.slice(at + 1);
  if (scheme !== SCHEME || !/^[0-9a-fA-F]{64}$/.test(hex)) {
    // Never echo the value: it may be a real key with a typo in it.
    throw new Error(`STEIN_AGENT_SEED must be "${SCHEME}:" followed by 64 hex characters.`);
  }
  return Uint8Array.from(Buffer.from(hex, 'hex'));
}

function limit(text: string | undefined, fallback: bigint, name: string): bigint {
  if (text === undefined) return fallback;
  const parsed = parseStein(text);
  if (parsed === null) throw new Error(`${name} must be an amount in STEIN, such as "2.5".`);
  return parsed;
}

export interface Wallet {
  core: Core;
  rpc: Rpc;
  seed: Uint8Array;
  address: string;
  chainId: bigint;
  /** Base units. */
  maxPerTransfer: bigint;
  /** Base units. */
  maxPerThread: bigint;
}

export async function wallet(state: ThreadState): Promise<Wallet> {
  const c = await core();
  const seed = parseSeed(await state.env('STEIN_AGENT_SEED'));
  const chain = await optional(state, 'STEIN_CHAIN_ID');
  if (chain !== undefined && !/^\d{1,18}$/.test(chain)) throw new Error('STEIN_CHAIN_ID must be a whole number.');
  const n = await network(state);
  if (chain === undefined && n.chainId === null) throw notLaunched(n);
  return {
    core: c,
    rpc: await rpc(state),
    seed,
    address: c.addressFromSeed(seed),
    chainId: chain === undefined ? n.chainId! : BigInt(chain),
    maxPerTransfer: limit(await optional(state, 'STEIN_MAX_PER_TRANSFER'), ONE_STEIN, 'STEIN_MAX_PER_TRANSFER'),
    maxPerThread: limit(await optional(state, 'STEIN_MAX_PER_THREAD'), 5n * ONE_STEIN, 'STEIN_MAX_PER_THREAD'),
  };
}

const SPENT = 'stein.spent';

/** What this conversation has spent so far, in base units. */
export async function spent(state: ThreadState): Promise<bigint> {
  const stored = await state.getValue<string>(SPENT);
  return typeof stored === 'string' && /^\d+$/.test(stored) ? BigInt(stored) : 0n;
}

export async function setSpent(state: ThreadState, amount: bigint): Promise<void> {
  await state.setValue(SPENT, amount.toString());
}

/** An error result, in the words of whatever was thrown. */
export function failed(e: unknown): { status: 'error'; error: string } {
  return { status: 'error', error: e instanceof Error ? e.message : String(e) };
}
