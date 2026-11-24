import { defineTool } from '@cintelisai/agent-spec';
import { z } from 'zod';
import { formatStein, parseStein, transferFee } from '../chain/amount.js';
import { Rejected } from '../chain/rpc.js';
import { failed, SCHEME, setSpent, spent, wallet, WALLET_VARIABLES } from '../chain/wallet.js';

/** How long to wait for a block to take the transfer before answering "pending". */
const WAIT_MS = 20_000;

/**
 * Sends STEIN from the agent's account. The model chooses the recipient and
 * the amount; this code decides whether the transfer is allowed. Every check
 * is made here, where the model cannot talk its way past it:
 *
 *   - the node is on the one chain the operator named;
 *   - the amount is within the limit for one transfer;
 *   - this conversation's total, amounts and fees, stays within its limit;
 *   - the balance covers the amount and the fee.
 *
 * These limits are the operator's, kept by this process. The chain does not
 * know them: a key that leaks is not bound by them.
 */
export default defineTool({
  description:
    "Send STEIN from the agent's own account to an address. The operator's limits apply: a transfer over " +
    'the limit is refused, and the refusal says what the limit is. Returns the transaction id and the fee.',
  args: z.object({
    to: z.string().min(74).max(74).describe('The recipient: "st" and 72 hex characters.'),
    amount: z
      .string()
      .max(40)
      .describe('The amount in STEIN, as text, such as "0.25". Up to 9 decimal places. The fee is paid on top.'),
    reason: z.string().min(1).max(200).describe('One line on why this transfer is being made. Kept in the thread.'),
  }),
  variables: WALLET_VARIABLES,
  execute: async (state, args) => {
    try {
      const w = await wallet(state);
      w.core.decodeAddress(args.to); // throws on a typo: the checksum is checked
      if (args.to === w.address) throw new Error("The recipient is the agent's own address.");

      const amount = parseStein(args.amount);
      if (amount === null || amount <= 0n) {
        throw new Error('The amount must be more than zero, in STEIN, with at most 9 decimal places.');
      }
      if (amount > w.maxPerTransfer) {
        throw new Error(
          `Refused: ${formatStein(amount)} STEIN is over the limit of ${formatStein(w.maxPerTransfer)} STEIN for one transfer.`,
        );
      }

      // Read the chain afresh: the nonce and the height must be current.
      const [status, account] = await Promise.all([w.rpc.status(), w.rpc.account(w.address)]);
      if (BigInt(status.chain_id) !== w.chainId) {
        throw new Error(`Refused: the node is on chain ${status.chain_id}, and the agent signs only for chain ${w.chainId}.`);
      }
      if (!status.tx_schemes.includes(SCHEME)) throw new Error(`This chain does not accept ${SCHEME} accounts.`);

      const registerKey = !account.key_registered;
      const minFeePerByte = BigInt(status.min_fee_per_byte);
      const cost = amount + transferFee(minFeePerByte, registerKey);
      const used = await spent(state);
      if (used + cost > w.maxPerThread) {
        throw new Error(
          `Refused: this conversation has spent ${formatStein(used)} STEIN, and ${formatStein(cost)} more ` +
            `would pass its limit of ${formatStein(w.maxPerThread)} STEIN.`,
        );
      }
      if (BigInt(account.balance) < cost) {
        throw new Error(
          `The balance, ${formatStein(BigInt(account.balance))} STEIN, does not cover ${formatStein(cost)} STEIN (the amount and the fee).`,
        );
      }

      const tx = w.core.signTransfer({
        seed: w.seed,
        chainId: w.chainId,
        nonce: BigInt(account.nonce),
        expiresAt: BigInt(status.height) + BigInt(status.max_tx_ttl_blocks) / 2n,
        minFeePerByte,
        to: args.to,
        amount,
        registerKey,
      });

      // Count the spend before sending. If the answer is lost on the way, the
      // transfer may still have arrived, so only a node's refusal gives it back.
      await setSpent(state, used + amount + tx.fee);
      try {
        await w.rpc.submit(tx.raw);
      } catch (e) {
        if (e instanceof Rejected) await setSpent(state, used);
        throw e;
      }

      let height: number | null = null;
      const until = Date.now() + WAIT_MS;
      while (height === null && Date.now() < until) {
        await new Promise((r) => setTimeout(r, 1_000));
        try {
          const seen = await w.rpc.tx(tx.id);
          if (seen.status === 'included') height = seen.height ?? null;
        } catch {
          // not seen yet, or the node is busy: ask again
        }
      }

      return {
        status: 'success',
        result: JSON.stringify({
          transaction_id: tx.id,
          state: height === null ? 'pending' : 'included',
          height,
          from: w.address,
          to: args.to,
          amount_stein: formatStein(amount),
          fee_stein: formatStein(tx.fee),
          size_bytes: tx.raw.length,
          reason: args.reason,
          spent_this_conversation_stein: formatStein(used + amount + tx.fee),
          limit_per_conversation_stein: formatStein(w.maxPerThread),
        }),
      };
    } catch (e) {
      return failed(e);
    }
  },
});
