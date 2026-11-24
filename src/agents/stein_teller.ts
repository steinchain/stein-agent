import { defineAgent } from '@cintelisai/agent-spec';

/** A model drives side A with the `stein_teller` prompt, and a person is on side B. */
export default defineAgent({
  name: 'stein_teller',
  title: 'Stein Teller',
  description: 'Reads Stein Chain and sends STEIN from an account of its own, within limits its operator sets.',
  sideA: { label: 'Teller', prompt: 'stein_teller' },
  sideB: { label: 'Requester', human: true },
  // Not exposed as a tool: another agent must not be able to ask this one to pay.
  exposeAsTool: false,
});
