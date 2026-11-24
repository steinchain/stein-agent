/**
 * The package entry point.
 *
 * An agent package exports one registry for each kind of definition. Each
 * entry is a function that returns a promise, so a runtime can list what the
 * package contains and load only what it needs.
 */

import { PACKAGE_ID, PACKAGE_VERSION, PACKED_AT } from './generated/package-info.js';

export const agents = {
  stein_teller: async () => (await import('./agents/stein_teller.js')).default,
};

export const prompts = {
  stein_teller: async () => (await import('./prompts/stein_teller.js')).default,
};

export const tools = {
  stein_status: async () => (await import('./tools/stein_status.js')).default,
  stein_account: async () => (await import('./tools/stein_account.js')).default,
  stein_history: async () => (await import('./tools/stein_history.js')).default,
  stein_transfer: async () => (await import('./tools/stein_transfer.js')).default,
};

export const models = {
  teller_model: async () => (await import('./models/teller_model.js')).default,
};

// This package has no handlers or hooks. The registries are still required.
export const handlers = {};
export const hooks = {};

/** What a runtime reads first: the package, and the agents it can start. */
export const __meta = {
  packageId: PACKAGE_ID,
  version: PACKAGE_VERSION,
  entryAgents: ['stein_teller'],
  packedAt: PACKED_AT,
  description: 'Reads Stein Chain and sends STEIN from an account of its own, within limits its operator sets.',
};
