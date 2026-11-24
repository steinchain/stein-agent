import { defineModel, namedProvider } from '@cintelisai/agent-spec';

/**
 * The model the teller runs on. The prompt refers to the name, so changing
 * the model is a change to this file only. The package names a provider and
 * carries none: the runtime that hosts the agent supplies it, and its API key.
 */
export default defineModel({
  name: 'teller_model',
  provider: namedProvider('anthropic'),
  model: 'claude-fable-5-2',
});
