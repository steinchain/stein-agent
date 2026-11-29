// The agent as a small HTTP service: the starting point for deploying it.
//
//   ANTHROPIC_API_KEY=... node examples/serve.mjs
//   curl -s localhost:8787/chat -d '{"message":"What is in your wallet?"}'
//   curl -s localhost:8787/chat -d '{"thread":"<id from the last answer>","message":"Send 0.1 STEIN to st..."}'
//
// POST /chat with {"message", "thread"?} answers {"thread", "reply"}. A thread
// is a conversation: send its id back to go on with it. Conversations are kept
// as files in ./threads.
//
// Settings, from the environment:
//   ANTHROPIC_API_KEY        the model provider's key (required)
//   STEIN_AGENT_SEED_FILE    the agent's key file (default ./agent.seed)
//   STEIN_NETWORK            devnet, testnet or mainnet (default devnet)
//   STEIN_RPC, STEIN_CHAIN_ID, STEIN_MAX_PER_TRANSFER, STEIN_MAX_PER_THREAD
//                            as in the README, when set
//   HOST, PORT               where to listen (default 127.0.0.1:8787)
//
// It has no login. Anyone who can reach it can talk to the agent and have it
// spend within its limits, and the limits count per conversation. Keep it on
// 127.0.0.1, or put your own authentication in front of it, and keep in the
// agent's account only what it may lose.

import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

import { anthropic } from '@cintelisai/agent-anthropic';
import { Runtime } from '@cintelisai/agent-runtime';
import { FileStore, loadPackage } from '@cintelisai/agent-runtime/node';

const root = fileURLToPath(new URL('..', import.meta.url));
const seedFile = process.env.STEIN_AGENT_SEED_FILE ?? `${root}agent.seed`;

// The variables the agent's tools read. The key is read here and passed to
// the runtime; it is never printed, and the model never sees it.
const variables = { STEIN_AGENT_SEED: readFileSync(seedFile, 'utf8').trim() };
for (const name of ['STEIN_NETWORK', 'STEIN_RPC', 'STEIN_CHAIN_ID', 'STEIN_MAX_PER_TRANSFER', 'STEIN_MAX_PER_THREAD']) {
  if (process.env[name]) variables[name] = process.env[name];
}

const runtime = new Runtime({
  packages: [await loadPackage(root)],
  env: { ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY ?? '' },
  providers: { anthropic },
  variables,
  store: new FileStore(`${root}threads`),
});

const MAX_BODY = 8 * 1024;

async function body(request) {
  let text = '';
  for await (const chunk of request) {
    text += chunk;
    if (text.length > MAX_BODY) throw new Error('too long');
  }
  return JSON.parse(text);
}

const answer = (response, status, value) => {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(value));
};

createServer(async (request, response) => {
  if (request.method !== 'POST' || request.url !== '/chat') return answer(response, 404, { error: 'POST /chat' });
  let input;
  try {
    input = await body(request);
  } catch {
    return answer(response, 400, { error: 'Send JSON: {"message": "...", "thread": "..."}' });
  }
  if (typeof input.message !== 'string' || input.message.trim() === '') {
    return answer(response, 400, { error: 'message is required' });
  }
  try {
    const thread =
      (typeof input.thread === 'string' && (await runtime.getThread(input.thread))) ||
      (await runtime.createThread('stein_teller'));
    const result = await thread.send(input.message).done;
    answer(response, 200, { thread: thread.id, reply: result.text ?? '' });
  } catch (error) {
    // Errors name what went wrong; none of them carries the key.
    answer(response, 500, { error: error instanceof Error ? error.message : String(error) });
  }
}).listen(Number(process.env.PORT ?? 8787), process.env.HOST ?? '127.0.0.1', function () {
  const { address, port } = this.address();
  console.log(`The agent answers on http://${address}:${port}/chat`);
});
