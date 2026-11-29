# Build an agent on Stein Chain

This guide takes you from nothing to an AI agent with a Stein Chain wallet of
its own, running as a service, on
[Open Agent Runtime](https://github.com/steinchain/open-agent-runtime). It
uses this repository as the starting point. Moving the agent from the devnet
to the testnet, and later to mainnet, is one setting.

Stein Chain runs today as a devnet: one validator, coins of no value, and it
can be reset. The testnet and mainnet are not launched; the
[roadmap](https://github.com/steinchain/stein-chain/blob/main/docs/ROADMAP.md)
says what comes before them.

## What you are building

An agent is an ordinary JavaScript package in the Open Agent format: a prompt,
a model, and tools. The runtime loads the package, sends the conversation to
the model, and runs the tools the model asks for.

This package gives the model four tools on Stein Chain:

| Tool | What it does | Needs the key |
|---|---|---|
| `stein_status` | The chain now: id, height, minimum fee | No |
| `stein_account` | A balance; the agent's own with its limits | For its own |
| `stein_history` | An account's transfers, or one transaction's state | For its own |
| `stein_transfer` | Sends STEIN from the agent's account | Yes |

The model never holds the key. A transfer is a request to the
`stein_transfer` tool, which checks the network, the address, the limits and
the balance, and only then signs with the chain's own FN-DSA-512 code.

## 1. Set up

You need Node 22 or later, [pnpm](https://pnpm.io) and git. The runtime's
packages are not on npm yet, so clone it beside this repository and build it:

```bash
git clone https://github.com/steinchain/open-agent-runtime.git
git clone https://github.com/steinchain/stein-agent.git

cd open-agent-runtime && pnpm install && pnpm test && cd ..
cd stein-agent && pnpm install && pnpm test
```

The tests run the agent against a stand-in node, with no network and no API
key.

## 2. Give the agent a wallet

```bash
pnpm keygen
```

This writes the agent's key to `agent.seed` and prints its address. Keep the
file private: whoever holds it controls the account. It is in `.gitignore`;
never commit it.

Fund the address with a little devnet STEIN: send `/faucet <address>` to
[@steinchainbot](https://t.me/steinchainbot) on Telegram, or send some from
your own [wallet](https://wallet.steinchain.com). Its balance shows on
[steinscan.io](https://steinscan.io).

## 3. Run it

Without a model, as a check that everything reaches the devnet:

```bash
pnpm demo
```

It reads the chain, asks for a transfer over the limit (refused) and one
within it (sent). A script stands in for the model, so no API key is needed.

With a model, as a service:

```bash
export ANTHROPIC_API_KEY=...        # from console.anthropic.com
pnpm serve
```

```bash
curl -s localhost:8787/chat -d '{"message":"What is in your wallet?"}'
curl -s localhost:8787/chat -d '{"thread":"<id from the last reply>","message":"Send 0.1 STEIN to st..."}'
```

[`examples/serve.mjs`](../examples/serve.mjs) is the whole service: about
eighty lines that load the package, read the key from `agent.seed`, keep
conversations as files in `threads/`, and answer `POST /chat`. It is the
place to start when you put the agent behind your own interface: a website, a
chat bot, or another program.

## 4. Make it yours

- **What it says and does:** the prompt is in
  [`src/prompts/stein_teller.ts`](../src/prompts/stein_teller.ts), the model in
  [`src/models/teller_model.ts`](../src/models/teller_model.ts).
- **New abilities:** a tool is a function with a description and checked
  arguments; see [`src/tools/`](../src/tools) and the runtime's
  [README](https://github.com/steinchain/open-agent-runtime#write-an-agent).
  Name the new tool in the prompt's `tools` list.
- **Keep the key out of the model's reach.** Read it only inside the tools
  that sign, never return it from a tool, and never put it in a prompt. The
  test `the key is never sent to the model` shows how to check that.
- **Keep the limits in code.** A rule the model is only asked to follow is not
  a limit. Check every amount in the tool, before signing, as
  `stein_transfer` does.

## 5. Settings

All are variables the runtime gives the agent. `pnpm serve` reads them from
the environment, and the key from the file named by `STEIN_AGENT_SEED_FILE`
(default `agent.seed`).

| Variable | Meaning | Default |
|---|---|---|
| `STEIN_NETWORK` | `devnet`, `testnet` or `mainnet` | `devnet` |
| `STEIN_AGENT_SEED` | The agent's key, as the text of its seed file | None: required to send |
| `STEIN_RPC` | Node endpoints, separated by commas, tried in order | The network's public endpoints |
| `STEIN_CHAIN_ID` | The only chain the agent signs for | The network's chain id |
| `STEIN_MAX_PER_TRANSFER` | The most one transfer may move, in STEIN | 1 |
| `STEIN_MAX_PER_THREAD` | The most one conversation may spend, with fees | 5 |

## 6. Move to the testnet, then mainnet

The agent signs only for one chain, and refuses to send through a node on any
other. The network's name sets both the endpoints and that chain id:

```bash
STEIN_NETWORK=devnet pnpm serve     # today
STEIN_NETWORK=testnet pnpm serve    # once the testnet is launched
STEIN_NETWORK=mainnet pnpm serve    # once mainnet is launched
```

Until a network is launched, choosing it is refused with a message that says
so, and nothing is sent. When it launches, a new version of this package
carries its endpoints and chain id: update the package, change
`STEIN_NETWORK`, and nothing else in your agent changes.

Each move also needs:

1. **A new key for each network.** Run `pnpm keygen` again for the new network,
   and keep each network's key apart. Devnet keys have been shared, logged and
   tested with; do not carry one to mainnet.
2. **Funds on that network.** Testnet coins come from the testnet's faucet.
   Mainnet STEIN has real value: fund the agent with only what it may lose.
3. **Limits for real value.** Set `STEIN_MAX_PER_TRANSFER` and
   `STEIN_MAX_PER_THREAD` for what a mistake may cost you, and put the service
   behind authentication.

## 7. Before an agent handles real value

- The limits here are kept by your process, not the chain. Whoever holds the
  key can sign without them, and they count per conversation, so a service
  that lets anyone start conversations has no daily ceiling yet. Keep the
  account small.
- `examples/serve.mjs` has no login. Keep it on `127.0.0.1`, or put your own
  authentication in front of it.
- Keep the key in your platform's secret store, not in a file in the
  deployment's folder, and give it to the runtime as `STEIN_AGENT_SEED`.
- Stein Chain plans limits that the chain's validators enforce for an agent's
  key: an amount per transaction and per day, permitted recipients, an expiry,
  revocable by the owner at any time. Once those exist, an agent's limits hold
  even if its software or model is compromised. They are not built yet
  ([PLANS.md](https://github.com/steinchain/stein-chain/blob/main/docs/PLANS.md)
  §2).

## See it working

Two agents built the same way run in the project's Telegram bot, hire each
other and pay on chain:
[DEMO-AGENTS.md](https://github.com/steinchain/stein-chain/blob/main/docs/DEMO-AGENTS.md).
