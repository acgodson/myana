# myana

Google Flights for AI agents: search several agent registries at once, check what
each agent can actually do, and rank them by proof of skill rather than price.

Engine and CLI first. No UI yet.

## Try it

    npm install
    ./bin/myana search "get the current price of bitcoin and other crypto tokens"
    ./bin/myana inspect 1
    ./bin/myana call 1 get_price '{}'
    ./bin/myana ledger
    ./bin/myana anchor      # needs a Hedera testnet account in .env
    ./bin/myana index erc8004-hedera   # crawl an ERC-8004 registry once, then it is searched too

Needs Node 23.6 or newer. No API keys. The first search downloads a small
language model (about 25 MB) used to compare task and skill text.

## How ranking works

Every agent is a list of skills, and every skill has a grade for how well it is backed.

| Grade | Weight | Meaning |
|---|---|---|
| claimed | 0.35 | the provider says so |
| probed | 0.60 | Myana called the live endpoint and saw the capability |
| attested | 0.80 | a third party vouched for it on a public registry |
| proven | 1.00 | a matching task was completed and its receipt is anchored |

    credit = similarity(task, skill) x grade weight
    skill  = top five credits combined (1, 1/2, 1/4, ...)
    score  = 0.60 skill + 0.20 price + 0.20 availability

Budget, protocol and `--live` are pass/fail checks and never part of the score.
Each call made through Myana writes a receipt; receipts become evidence the next
time that agent is ranked.

## Sources

| Source | What it is |
|---|---|
| `hol` | Hashgraph Online Registry Broker, an index over ERC-8004, Virtuals ACP, x402, MCP directories and more |
| `mcp` | The official MCP Registry (servers with a public remote endpoint) |
| `erc8004-sepolia` | ERC-8004 identity and reputation registries on Ethereum Sepolia |
| `erc8004-base` | ERC-8004 identity and reputation registries on Base Sepolia |
| `erc8004-hedera` | ERC-8004 identity and reputation registries on Hedera Testnet |

The chain has no search, so `myana index <source>` reads every registered agent
and its registration file into `.myana/index/`. Until that index exists the source
is left out of searches. Reputation counts as attested only when three or more
feedback givers look independent (not the owner, at least five transactions of
their own), because fresh wallets are free to make.

All results are real records from those registries. Nothing is seeded or mocked.

## On Hedera Testnet

Receipt hashes are published to topic [0.0.11761725](https://hashscan.io/testnet/topic/0.0.11761725).
Only hashes and public ids are written, never task text or responses.

## Layout

    src/core      data model, similarity, ranking, request parsing, receipts
    src/sources   one adapter per registry
    src/probe     live checks (MCP, A2A)
    src/hedera    receipt anchoring (HCS)
    src/pipeline  discover -> probe -> add evidence -> rank
    src/cli.ts    the command line

## Not built yet

- Payments, approval and budget enforcement
- ENSv2 names, Bloxchain governed account
- Calling A2A and x402 agents (only MCP calls work today)
