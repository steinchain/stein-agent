import { defineTool } from '@cintelisai/agent-spec';
import { z } from 'zod';
import { formatStein } from '../chain/amount.js';
import { core, failed, rpc, wallet, WALLET_VARIABLES } from '../chain/wallet.js';

/** The newest transfers into and out of an account. */
export default defineTool({
  description:
    "List an account's newest transfers, in and out. Leave the address out for the agent's own account. " +
    'Give a transaction id instead to ask whether that one transaction is in a block yet.',
  args: z.object({
    address: z.string().max(80).optional().describe('An address. Default: the agent\'s own.'),
    transaction_id: z.string().max(80).optional().describe('A transaction id, 64 hex characters.'),
    limit: z.number().int().min(1).max(25).optional().describe('How many transfers to list. Default: 10.'),
  }),
  variables: WALLET_VARIABLES.map((v) => ({ ...v, required: false })),
  execute: async (state, args) => {
    try {
      if (args.transaction_id) {
        if (!/^[0-9a-fA-F]{64}$/.test(args.transaction_id)) throw new Error('A transaction id is 64 hex characters.');
        const t = await (await rpc(state)).tx(args.transaction_id.toLowerCase());
        return { status: 'success', result: JSON.stringify(t) };
      }
      let address = args.address;
      let node = await rpc(state);
      if (address) (await core()).decodeAddress(address);
      else {
        const w = await wallet(state);
        address = w.address;
        node = w.rpc;
      }
      const all = await node.accountTxs(address);
      const newest = [...all].sort((a, b) => b.height - a.height).slice(0, args.limit ?? 10);
      return {
        status: 'success',
        result: JSON.stringify({
          address,
          total: all.length,
          transfers: newest.map((t) => ({
            id: t.id,
            direction: t.sender === address ? 'out' : 'in',
            other_party: t.sender === address ? t.to : t.sender,
            amount_stein: formatStein(BigInt(t.amount)),
            fee_stein: formatStein(BigInt(t.fee)),
            height: t.height,
          })),
        }),
      };
    } catch (e) {
      return failed(e);
    }
  },
});
