<img src="docs/images/stein-agent.png" width="96" height="96" alt="Stein agent" align="right">

# Stein agent (prototype)

An agent with a wallet of its own on [Stein Chain](https://steinchain.com). It
runs on [Open Agent Runtime](https://github.com/steinchain/open-agent-runtime),
off the chain: it reads the chain through a node and sends STEIN transfers
that it signs itself, within limits its operator sets.

This is a prototype for the devnet. It is not published and it is not audited.

**To build and deploy your own agent on Stein Chain, start with
[docs/BUILDING.md](docs/BUILDING.md):** set up, give it a wallet, run it as a
service, make it yours, and move it from the devnet to the testnet and
mainnet with one setting.

## Try it

It needs Node 22, pnpm, and the open-agent-runtime repository beside this
folder, built (`pnpm install && pnpm test` there).

```bash
pnpm install
pnpm test      # ten tests, against a stand-in node; no network, no API key
pnpm keygen    # makes agent.seed and prints the agent's address
pnpm demo      # the live devnet, with a script in place of the model
pnpm serve     # the agent as an HTTP service, with Claude: needs ANTHROPIC_API_KEY
```

`pnpm demo` reads the devnet, asks for a transfer over the limit (refused),
then one within it. The second needs coins: send the agent's address a little
devnet STEIN from your wallet first.

## What the agent can do

| Tool | What it does | Needs the key |
|---|---|---|
| `stein_status` | The chain now: id, height, minimum fee | No |
| `stein_account` | A balance; the agent's own with its limits | For its own |
| `stein_history` | An account's transfers, or one transaction's state | For its own |
| `stein_transfer` | Sends STEIN from the agent's account | Yes |

## What the operator sets

Given to the runtime as `variables`:

| Variable | Meaning | Default |
|---|---|---|
| `STEIN_NETWORK` | `devnet`, `testnet` or `mainnet`; the last two are refused until launched | `devnet` |
| `STEIN_AGENT_SEED` | The agent's key, as seed-file text | None: required |
| `STEIN_RPC` | Node endpoints, separated by commas | The network's |
| `STEIN_CHAIN_ID` | The only chain the agent signs for | The network's: 31337 on the devnet |
| `STEIN_MAX_PER_TRANSFER` | The most one transfer may move, in STEIN | 1 |
| `STEIN_MAX_PER_THREAD` | The most one conversation may spend, with fees | 5 |

## What keeps the money safe, and what does not

- **The model never has the key.** It is read from the runtime's variables
  inside the tools. No tool returns it, and a test checks that it is in no
  request sent to a model.
- **The limits are code.** `stein_transfer` checks the chain, the address, both
  limits and the balance before it signs. A model that is talked into asking
  for more gets a refusal.
- **The limits are not the chain's.** They are kept by this process. Whoever
  holds `agent.seed` can sign without them. Until the chain can hold a limit
  for an account, keep in the agent's account only what it may lose.
- **One conversation, one limit.** A new conversation starts a new count.
  There is no limit across conversations yet.

## One signature implementation

Transfers are signed by the Stein wallet core, the chain's own FN-DSA-512
compiled to WebAssembly, vendored in `vendor/`. Nothing else here signs.
