// The Stein node RPC, with failover across endpoints. A follower serves reads
// and forwards transactions when the validator cannot be reached.

/** The devnet's public endpoints, tried in order. */
export const DEVNET_ENDPOINTS = ['https://rpc.steinchain.com', 'https://stein-follower.nick-598.workers.dev'];
/** The devnet's chain id. The agent signs for this chain unless told otherwise. */
export const DEVNET_CHAIN_ID = 31337n;

/** A Stein Chain network the agent can be pointed at by name. */
export interface Network {
  name: 'devnet' | 'testnet' | 'mainnet';
  /** Public endpoints, tried in order. Empty while the network is not launched. */
  endpoints: string[];
  /** Its chain id; null while the network is not launched. */
  chainId: bigint | null;
}

/**
 * The networks by name. The testnet and mainnet are not launched: when each
 * is, a new version of this package fills in its endpoints and chain id, and
 * an agent moves to it by changing STEIN_NETWORK alone.
 */
export const NETWORKS: Record<Network['name'], Network> = {
  devnet: { name: 'devnet', endpoints: DEVNET_ENDPOINTS, chainId: DEVNET_CHAIN_ID },
  testnet: { name: 'testnet', endpoints: [], chainId: null },
  mainnet: { name: 'mainnet', endpoints: [], chainId: null },
};

export interface Status {
  chain_id: number;
  genesis_hash: string;
  height: number;
  /** Base units per encoded byte. */
  min_fee_per_byte: number;
  max_tx_ttl_blocks: number;
  role: string;
  tx_schemes: string[];
  block_time_ms: number;
}

export interface Account {
  address: string;
  /** Base units, as a decimal string. */
  balance: string;
  nonce: number;
  key_registered: boolean;
}

export interface TxView {
  id: string;
  sender: string;
  to: string;
  /** Base units, as a decimal string. */
  amount: string;
  fee: string;
  nonce: number;
  size: number;
  height: number;
}

/** A node answered and refused the request. Trying another node will not help. */
export class Rejected extends Error {}

export class Rpc {
  constructor(readonly endpoints: string[]) {}

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    let last: unknown = new Error('no endpoint is configured');
    for (const endpoint of this.endpoints) {
      let response: Response;
      try {
        response = await fetch(`${endpoint}${path}`, { ...init, signal: AbortSignal.timeout(10_000) });
      } catch (e) {
        last = e;
        continue;
      }
      const text = await response.text();
      if (response.ok) return JSON.parse(text) as T;
      let message = text.slice(0, 200) || `HTTP ${response.status}`;
      try {
        const parsed = JSON.parse(text) as { error?: string };
        if (parsed.error) message = parsed.error;
      } catch {
        // not JSON: keep the text
      }
      // 4xx is the node's verdict on the request; 5xx is the endpoint's trouble.
      if (response.status < 500) throw new Rejected(message);
      last = new Error(message);
    }
    throw new Error(`Cannot reach the Stein network: ${last instanceof Error ? last.message : String(last)}`);
  }

  status = () => this.request<Status>('/status');
  account = (address: string) => this.request<Account>(`/account/${address}`);
  accountTxs = (address: string) => this.request<TxView[]>(`/account/${address}/txs`);
  tx = (id: string) => this.request<{ status: string; height?: number }>(`/tx/${id}`);

  /** Submits a signed transaction. Throws `Rejected` with the node's reason. */
  async submit(raw: Uint8Array): Promise<void> {
    await this.request<unknown>('/tx', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ raw: Buffer.from(raw).toString('hex') }),
    });
  }
}
