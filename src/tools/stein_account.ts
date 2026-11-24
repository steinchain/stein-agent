import { defineTool } from '@cintelisai/agent-spec';
import { z } from 'zod';
import { formatStein } from '../chain/amount.js';
import { core, failed, rpc, spent, wallet, WALLET_VARIABLES } from '../chain/wallet.js';

/**
 * An account's balance. With no address it is the agent's own account, and
 * the answer also carries the limits the operator set.
 */
export default defineTool({
  description:
    "Read an account's balance and nonce. Leave the address out to read the agent's own account, " +
    'which also returns its address, its spending limits, and what this conversation has spent.',
  args: z.object({
    address: z.string().max(80).optional().describe('An address: "st" and 72 hex characters. Default: the agent\'s own.'),
  }),
  // The seed is needed only for the agent's own account, so it is not required here.
  variables: WALLET_VARIABLES.map((v) => ({ ...v, required: false })),
  execute: async (state, args) => {
    try {
      if (args.address) {
        (await core()).decodeAddress(args.address); // throws on a typo
        const a = await (await rpc(state)).account(args.address);
        return {
          status: 'success',
          result: JSON.stringify({
            address: a.address,
            balance_stein: formatStein(BigInt(a.balance)),
            nonce: a.nonce,
            key_registered: a.key_registered,
          }),
        };
      }
      const w = await wallet(state);
      const a = await w.rpc.account(w.address);
      const used = await spent(state);
      return {
        status: 'success',
        result: JSON.stringify({
          address: w.address,
          own_account: true,
          balance_stein: formatStein(BigInt(a.balance)),
          nonce: a.nonce,
          key_registered: a.key_registered,
          signs_for_chain_id: Number(w.chainId),
          limit_per_transfer_stein: formatStein(w.maxPerTransfer),
          limit_per_conversation_stein: formatStein(w.maxPerThread),
          spent_this_conversation_stein: formatStein(used),
        }),
      };
    } catch (e) {
      return failed(e);
    }
  },
});
