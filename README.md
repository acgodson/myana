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
    ./bin/myana defi        # DCA agent on Hedera Testnet: a dry run unless --execute
    ./bin/myana ens         # Myana's agent fleet on ENS (Sepolia): a plan unless --execute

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
| `ens` | ENS names on Sepolia: a catalogue of names whose agent records are read live (see below) |

The chain has no search, so `myana index <source>` reads every registered agent
and its registration file into `.myana/index/`. Until that index exists the source
is left out of searches. Reputation counts as attested only when three or more
feedback givers look independent (not the owner, at least five transactions of
their own), because fresh wallets are free to make.

All results are real records from those registries. Nothing is seeded or mocked.

## On Hedera Testnet

Receipt and DeFi decision hashes are published to topic [0.0.11761725](https://hashscan.io/testnet/topic/0.0.11761725).
Only hashes and public ids are written, never task text or responses.

## DeFi agent

`myana defi` decides whether to buy SAUCE with a small amount of HBAR on
SaucerSwap V1 (Hedera Testnet), and how much. A language model (Gemini, `GEMINI_API_KEY`
in `.env`, one short call per decision) reads the live data and proposes buy
or skip, a size and a written reason. Fixed rules then apply as hard limits it
cannot override: stale or disagreeing prices skip the trade, and the size is
capped per trade and per day. Without a key the size comes from a fixed rule.
The proposal and every rule that fires are printed and logged.

1. It finds an HBAR price agent through Myana's own search (live MCP agents
   with a price tool that needs no arguments), calls it and writes a receipt,
   so the agent earns evidence. Responses are treated as data: only numbers
   are read.
2. It reads the Chainlink HBAR/USD oracle on Hedera and the HBAR/SAUCE pool.
3. It skips if the oracle is older than 2 hours, if no agent gave a price, or
   if the agent and the oracle disagree by more than 2%.
4. Size is the base amount (1 HBAR) x1.5 when HBAR rose 5% or more in 24h
   (each HBAR buys more), x0.5 when it fell 5% or more, then capped at the
   per-trade maximum (3 HBAR) and what is left of the daily limit (5 HBAR,
   UTC day). It skips if the trade would move the pool more than 1%, and
   accepts at most 0.5% slippage.
5. Above 2 HBAR a human must confirm with `--approve`.

Without `--execute` nothing is spent: it prints the plan, the data and where
it came from, and the command to run. With `--execute` it associates SAUCE
with the account if needed, simulates the swap, sends it, then logs the
decision to `.myana/decisions.jsonl` and anchors its hash on the HCS topic
below. `myana defi history` lists every decision, skips included.

    ./bin/myana defi                      # dry run
    ./bin/myana defi --execute            # swap for real (needs .env)
    ./bin/myana defi --base 2 --execute --approve
    ./bin/myana defi history

Limits: `--base 1 --max 3 --daily 5 --auto-limit 2` (HBAR).

## ENS names

ENS cannot be listed, so the `ens` source works from a catalogue of names and
reads every record live from Sepolia ENSv2 at search time (through the
Universal Resolver, one call per name, cached for the run). The catalogue is
`catalogue/ens-sepolia.json` (names Myana publishes or lists) plus every ENS
name an ERC-8004 agent declares as its `ENS` service in the indexes built by
`myana index`. A name is used when it has agent records: `agent-context` and
`agent-endpoint[mcp|a2a|web]` (ENSIP-26). The offer gets one claimed skill
from `agent-context` (or `description`).

**Two-way check (ENSIP-25).** When the name came from an ERC-8004 agent,
Myana also reads `agent-registration[<registry>][<agentId>]` on the name. If it
is set, the registry entry names the ENS name and the name points back at the
entry. Search shows this as a `+` line and `inspect` as `check`. It proves the
same party controls both records. It does not prove the agent can do anything,
so it never changes the score or a grade. When the same agent is found through
both ERC-8004 and ENS, one offer is kept and it carries the check.

**Myana's own fleet.** `ens/fleet.json` describes the names Myana publishes
under `myana-agents.eth`: `dca` (the DeFi agent below) and `hederaoracle` (a
listing for a third-party MCP server, filled from its MCP Registry entry and
marked as operated by its provider, not by Myana).

    ./bin/myana ens                       # plan: price, balances, records, gas (nothing sent)
    ./bin/myana ens setup --execute       # register, deploy resolvers, subnames, records
    ./bin/myana ens delegate --execute    # a second key may set only agent-status on dca
    ./bin/myana ens show                  # live records

Setup pays the fee in MockUSDC (minted on testnet), saves its progress to
`.myana/ens.json` and skips every step already done, so it can be rerun after
a crash. `dca` has a resolver of its own because a delegated key may set its
key on every name its resolver serves. `delegate` grants a throwaway key the
right to set `agent-status` only, then sends one allowed write and one
forbidden write (`agent-context`), which the resolver reverts with
`EACUnauthorizedAccountRoles`. `--address 0x…` grants an existing address
instead. The owner key is `ENS_PRIVATE_KEY`, else `HEDERA_PRIVATE_KEY`.
Everything is on Sepolia testnet.

## Layout

    src/core      data model, similarity, ranking, request parsing, receipts
    src/sources   one adapter per registry
    src/probe     live checks (MCP, A2A)
    src/hedera    receipt and decision anchoring (HCS)
    src/defi      the DCA agent: price agent lookup, decision rules, SaucerSwap
    src/ens       ENS records, the name catalogue, fleet setup and delegation (Sepolia)
    src/pipeline  discover -> probe -> add evidence -> rank
    src/cli.ts    the command line

## Not built yet

- Payments, approval and budget enforcement
- Bloxchain governed account (`myana ens delegate --address` is the hook for it)
- ENS names on mainnet (the ens source reads Sepolia only)
- Calling A2A and x402 agents (only MCP calls work today)
