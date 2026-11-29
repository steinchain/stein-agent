// Runs the teller on the real runtime, with a script in place of the model and
// a small stand-in for a Stein node. The signing is real: the wallet core
// signs every transfer the stand-in receives.

import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';

import { Runtime } from '@cintelisai/agent-runtime';
import { loadPackage } from '@cintelisai/agent-runtime/node';
import { scriptedProvider } from '@cintelisai/agent-runtime/testing';

const SEED_HEX = '11'.repeat(32);
const SEED = `fn-dsa-512-draft:${SEED_HEX}`;
const OTHER = `fn-dsa-512-draft:${'22'.repeat(32)}`;

// ---------------------------------------------------------------- the node
const node = { chainId: 31337, balance: '10000000000', registered: false, nonce: 0, submitted: [], reject: null };
let server;
let endpoint;

before(async () => {
  server = createServer((request, response) => {
    const send = (code, body) => {
      response.writeHead(code, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    const { pathname } = new URL(request.url, 'http://node');
    if (pathname === '/status') {
      return send(200, {
        chain_id: node.chainId,
        genesis_hash: '00',
        height: 100,
        min_fee_per_byte: 1,
        max_tx_ttl_blocks: 600,
        role: 'validator',
        tx_schemes: ['fn-dsa-512-draft'],
        block_time_ms: 1000,
      });
    }
    if (pathname.endsWith('/txs')) return send(200, []);
    if (pathname.startsWith('/account/')) {
      return send(200, {
        address: pathname.slice(9),
        balance: node.balance,
        nonce: node.nonce,
        key_registered: node.registered,
      });
    }
    if (pathname === '/tx' && request.method === 'POST') {
      let body = '';
      request.on('data', (chunk) => (body += chunk));
      request.on('end', () => {
        if (node.reject) return send(400, { error: node.reject });
        node.submitted.push(JSON.parse(body).raw);
        node.registered = true;
        node.nonce += 1;
        send(200, {});
      });
      return;
    }
    if (pathname.startsWith('/tx/')) return send(200, { status: 'included', height: 101 });
    send(404, { error: 'not found' });
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  endpoint = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

// ------------------------------------------------------------------ helpers
const teller = await loadPackage('..', import.meta.dirname);
const address = async (seed) => {
  const { loadCore } = await import('../dist/core/core.mjs');
  const { readFileSync } = await import('node:fs');
  const core = await loadCore(readFileSync(new URL('../dist/core/stein_wallet_core.wasm', import.meta.url)));
  return core.addressFromSeed(Buffer.from(seed.split(':')[1], 'hex'));
};
const RECIPIENT = await address(OTHER);

/** Runs one message through the agent; the script calls the given tools, then answers. */
async function ask(calls, variables = {}) {
  const model = scriptedProvider([...calls.map((call) => ({ toolCalls: [call] })), { text: 'Done.' }]);
  const runtime = new Runtime({
    packages: [teller],
    providers: { anthropic: model },
    variables: { STEIN_RPC: endpoint, STEIN_AGENT_SEED: SEED, ...variables },
  });
  const t = await runtime.createThread('stein_teller');
  const results = [];
  for await (const event of t.send('go')) {
    if (event.type === 'tool_call_done') results.push(event.result);
  }
  return { results, model };
}
const transfer = (amount, to = RECIPIENT) => ({ name: 'stein_transfer', arguments: { to, amount, reason: 'a test' } });
const reset = () => Object.assign(node, { chainId: 31337, balance: '10000000000', registered: false, nonce: 0, submitted: [], reject: null });

// -------------------------------------------------------------------- tests
test('the agent reads its own account, with its limits', async () => {
  reset();
  const { results } = await ask([{ name: 'stein_account', arguments: {} }]);
  const account = JSON.parse(results[0].result);
  assert.equal(account.address, await address(SEED));
  assert.equal(account.balance_stein, '10');
  assert.equal(account.limit_per_transfer_stein, '1');
  assert.equal(account.limit_per_conversation_stein, '5');
});

test('a transfer is signed by the wallet core and sent', async () => {
  reset();
  const { results } = await ask([transfer('0.25')]);
  assert.equal(results[0].status, 'success', results[0].error);
  const sent = JSON.parse(results[0].result);
  assert.equal(sent.state, 'included');
  assert.equal(sent.amount_stein, '0.25');
  // The first transfer from an account carries its public key: 1,688 bytes.
  assert.equal(sent.size_bytes, 1688);
  assert.equal(node.submitted.length, 1);
  assert.equal(node.submitted[0].length, 1688 * 2);
});

test('a transfer over the limit for one transfer is refused, and nothing is sent', async () => {
  reset();
  const { results } = await ask([transfer('1.000000001')]);
  assert.equal(results[0].status, 'error');
  assert.match(results[0].error, /over the limit of 1 STEIN/);
  assert.equal(node.submitted.length, 0);
});

test("a conversation cannot pass its limit by sending in parts", async () => {
  reset();
  const { results } = await ask([transfer('1'), transfer('1'), transfer('1')], { STEIN_MAX_PER_THREAD: '2.5' });
  assert.deepEqual(results.map((r) => r.status), ['success', 'success', 'error']);
  assert.match(results[2].error, /would pass its limit of 2.5 STEIN/);
  assert.equal(node.submitted.length, 2);
});

test('a node on another chain is refused', async () => {
  reset();
  node.chainId = 1;
  const { results } = await ask([transfer('0.1')]);
  assert.match(results[0].error, /signs only for chain 31337/);
  assert.equal(node.submitted.length, 0);
});

test('the testnet and mainnet are refused by name until they are launched, and nothing is sent', async () => {
  for (const name of ['testnet', 'mainnet']) {
    reset();
    const { results } = await ask([transfer('0.1')], { STEIN_NETWORK: name, STEIN_RPC: '' });
    assert.match(results[0].error, new RegExp(`${name} is not launched yet`));
    // Endpoints alone are not enough: the chain to sign for must be named too.
    const named = await ask([transfer('0.1')], { STEIN_NETWORK: name });
    assert.match(named.results[0].error, new RegExp(`${name} is not launched yet`));
    assert.equal(node.submitted.length, 0);
  }
});

test('a network named with its endpoints and chain id is used, and an unknown name is refused', async () => {
  reset();
  const { results } = await ask([transfer('0.1')], { STEIN_NETWORK: 'testnet', STEIN_CHAIN_ID: '31337' });
  assert.equal(results[0].status, 'success');
  assert.equal(node.submitted.length, 1);
  const wrong = await ask([transfer('0.1')], { STEIN_NETWORK: 'moonnet' });
  assert.match(wrong.results[0].error, /STEIN_NETWORK must be devnet, testnet or mainnet/);
});

test('an address with a typo is refused', async () => {
  reset();
  const typo = RECIPIENT.slice(0, -1) + (RECIPIENT.endsWith('0') ? '1' : '0');
  const { results } = await ask([transfer('0.1', typo)]);
  assert.equal(results[0].status, 'error');
  assert.equal(node.submitted.length, 0);
});

test('a balance that does not cover the amount and the fee is refused', async () => {
  reset();
  node.balance = '100000000';
  const { results } = await ask([transfer('0.1')]);
  assert.match(results[0].error, /does not cover/);
  assert.equal(node.submitted.length, 0);
});

test("a node's refusal gives the spend back", async () => {
  reset();
  node.reject = 'nonce too low';
  const { results } = await ask([transfer('1'), { name: 'stein_account', arguments: {} }]);
  assert.match(results[0].error, /nonce too low/);
  assert.equal(JSON.parse(results[1].result).spent_this_conversation_stein, '0');
});

test('without a key the transfer tool does not run', async () => {
  reset();
  const model = scriptedProvider([{ toolCalls: [transfer('0.1')] }, { text: 'Done.' }]);
  const runtime = new Runtime({ packages: [teller], providers: { anthropic: model }, variables: { STEIN_RPC: endpoint } });
  const thread = await runtime.createThread('stein_teller');
  const results = [];
  for await (const event of thread.send('go')) if (event.type === 'tool_call_done') results.push(event.result);
  assert.equal(results[0].error_code, 'env_required');
  assert.equal(node.submitted.length, 0);
});

test('the key is never sent to the model', async () => {
  reset();
  const { model } = await ask([{ name: 'stein_account', arguments: {} }, transfer('0.1'), { name: 'stein_history', arguments: {} }]);
  assert.ok(model.requests.length >= 4);
  assert.ok(!JSON.stringify(model.requests).includes(SEED_HEX));
});
