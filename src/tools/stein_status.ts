import { defineTool } from '@cintelisai/agent-spec';
import { z } from 'zod';
import { failed, NETWORK_VARIABLES, rpc } from '../chain/wallet.js';

/** The chain as it is now. Needs no key. */
export default defineTool({
  description:
    'Read the state of the Stein chain: its chain id, the height of the newest block, the minimum fee, ' +
    'and how many transactions are waiting.',
  args: z.object({}),
  variables: NETWORK_VARIABLES,
  execute: async (state) => {
    try {
      const s = await (await rpc(state)).status();
      return {
        status: 'success',
        result: JSON.stringify({
          chain_id: s.chain_id,
          height: s.height,
          min_fee_per_byte: s.min_fee_per_byte,
          block_time_ms: s.block_time_ms,
          account_schemes: s.tx_schemes,
          node_role: s.role,
        }),
      };
    } catch (e) {
      return failed(e);
    }
  },
});
