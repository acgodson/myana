# myana

Google Flights for AI agents: search several agent registries at once, check what
each agent can actually do, and rank them by proof of skill rather than price.

Engine, CLI, an MCP server other agents can call, and a web console (landing page at `/`,
console at `/app`) served by the same process.

## Live

- Site and app: https://dhh6xqefvrj7n.cloudfront.net (app at `/app`)
- Agent endpoint (MCP): https://dhh6xqefvrj7n.cloudfront.net/mcp
- Everything runs on Hedera Testnet and Ethereum Sepolia.

## Where each sponsor is used

### Hedera

The trading agent decides and swaps on Hedera Testnet, pays for the agents it hires in HBAR, and every decision is recorded on a Hedera Consensus Service topic.

| What | Code | On-chain |
|---|---|---|
| Decide and swap on SaucerSwap | [`src/defi/agent.ts`](https://github.com/acgodson/myana/blob/main/src/defi/agent.ts), [`src/defi/decide.ts`](https://github.com/acgodson/myana/blob/main/src/defi/decide.ts), [`src/defi/saucerswap.ts`](https://github.com/acgodson/myana/blob/main/src/defi/saucerswap.ts) | [swap](https://hashscan.io/testnet/transaction/0x4a79dfd4b97d7c07301f04f4fff9f57cc02dbd925508aa4fcfc4b2d2d69d1aa9) |
| Decision audit trail on HCS | [`src/hedera/hcs.ts`](https://github.com/acgodson/myana/blob/main/src/hedera/hcs.ts) | [topic 0.0.11761725](https://hashscan.io/testnet/topic/0.0.11761725) |
| Paid calls in HBAR, checked on the mirror node | [`src/pay/settle.ts`](https://github.com/acgodson/myana/blob/main/src/pay/settle.ts), [`src/hedera/mirror.ts`](https://github.com/acgodson/myana/blob/main/src/hedera/mirror.ts) | [agent pays Myana](https://hashscan.io/testnet/transaction/0xfc10258480419ba4834e6315be3518c4bc63259eb0b76441b373bf760833a73e) |
| Paying another team's agent over x402 | [`src/pay/x402.ts`](https://github.com/acgodson/myana/blob/main/src/pay/x402.ts), [`src/defi/risk.ts`](https://github.com/acgodson/myana/blob/main/src/defi/risk.ts) | [Myana pays Neo](https://hashscan.io/testnet/transaction/0.0.7162784-1796570060-169238944) |
| Agents registered on Hedera Testnet (ERC-8004) as a search source | [`src/sources/erc8004.ts`](https://github.com/acgodson/myana/blob/main/src/sources/erc8004.ts) | agent account [0.0.11763527](https://hashscan.io/testnet/account/0.0.11763527) |

### ENS

Agents are found by name. Myana reads agent records from ENSv2 on Sepolia as a search source, publishes its own agents under `myana-agents.eth`, and shows each agent's live `agent-status`.

| What | Code | On-chain |
|---|---|---|
| ENS names as a search source, with the two-way registry check | [`src/sources/ens.ts`](https://github.com/acgodson/myana/blob/main/src/sources/ens.ts), [`src/ens/resolve.ts`](https://github.com/acgodson/myana/blob/main/src/ens/resolve.ts) | `myana-agents.eth`, `dca.myana-agents.eth`, `hederaoracle.myana-agents.eth` |
| Registering the name, subnames and records | [`src/ens/setup.ts`](https://github.com/acgodson/myana/blob/main/src/ens/setup.ts), [`src/ens/records.ts`](https://github.com/acgodson/myana/blob/main/src/ens/records.ts) | [register](https://sepolia.etherscan.io/tx/0x0895ea1ff63713af550ccdc24c31dcb23a44b7cfd0b8e52e8ac83131a0ed0f22), [Myana's own endpoint record](https://sepolia.etherscan.io/tx/0x6d855e9f3e6ed789c41939ca97cdb09f792236d7e9afefd0be53ac28255d4ae5) |
| Giving an agent key the right to edit one record only | [`src/ens/delegate.ts`](https://github.com/acgodson/myana/blob/main/src/ens/delegate.ts) | [allowed](https://sepolia.etherscan.io/tx/0x20f784035d671b68af7e830ee2c20b89b5aa9756f712413ea692dfccfca0e4cb), [rejected](https://sepolia.etherscan.io/tx/0x4e06288be31855a8fcd2ebf71df7a5c149a8b7e3f0d7dbbef2577f2f6ca5a335) |
| Checking a provider's payout account against its ENS record before paying | [`src/pay/x402.ts`](https://github.com/acgodson/myana/blob/main/src/pay/x402.ts) | |

### Bloxchain

The trading agent never writes with its own key. It acts through a governed account that allows one action and rejects the rest on-chain. Our notes for the team are in [`FEEDBACK.md`](https://github.com/acgodson/myana/blob/main/FEEDBACK.md).

| What | Code | On-chain |
|---|---|---|
| Minting the account, roles and policy | [`src/govern/setup.ts`](https://github.com/acgodson/myana/blob/main/src/govern/setup.ts) | [account](https://sepolia.etherscan.io/address/0x675331024085423b0000B8F8D69DfEe00Ff1d790) |
| Allowed, rejected and owner-approved actions | [`src/govern/demo.ts`](https://github.com/acgodson/myana/blob/main/src/govern/demo.ts), [`src/govern/meta.ts`](https://github.com/acgodson/myana/blob/main/src/govern/meta.ts) | [allowed](https://sepolia.etherscan.io/tx/0xfbd8dbf2d0b32e8138630abacbf63e7f50ae3759e85f3587790d38f81b4ed6c7), [rejected](https://sepolia.etherscan.io/tx/0x8d4584bbbab8ac22ac0f982f9510ea56b35aaf154bf5c23444a74b5f3d6acf60), [approval](https://sepolia.etherscan.io/tx/0x81f811f3bc8dc6f07cc464b1f75ae30b56d4fdc418dec917445fc577d75d3b89) |
| The agent publishing its status after every trade | [`src/govern/status.ts`](https://github.com/acgodson/myana/blob/main/src/govern/status.ts) | [status update](https://sepolia.etherscan.io/tx/0xb0ec017829832006c735d46ce6579f4f01eb39c368c273e9d8f23ff42e1835b4) |

## Try it

    npm install
    ./bin/myana search "get the current price of bitcoin and other crypto tokens"
    ./bin/myana inspect 1
    ./bin/myana call 1 get_price '{}'
    ./bin/myana ledger
    ./bin/myana anchor      # needs a Hedera testnet account in .env
    ./bin/myana money       # Myana's revenue and costs in HBAR, with HashScan links
    ./bin/myana agent       # the DCA agent's own Hedera account
    ./bin/myana index erc8004-hedera   # crawl an ERC-8004 registry once, then it is searched too
    ./bin/myana defi        # DCA agent on Hedera Testnet: a dry run unless --execute
    ./bin/myana ens         # Myana's agent fleet on ENS (Sepolia): a plan unless --execute
    ./bin/myana govern      # Bloxchain governed account for the DCA agent: a plan unless --execute
    ./bin/myana serve       # MCP server: other agents ask Myana to find, inspect and call agents

Needs Node 23.6 or newer. Search needs no API keys; the DeFi agent's model step uses `GEMINI_API_KEY` if set. The first search downloads a small
language model (about 25 MB) used to compare task and skill text.

## One run, three networks

`./bin/myana defi --execute` is the whole product in one command. Each part is
live on a testnet and was run for real on 2026-12-06. The DCA agent is a
customer of Myana with its own Hedera account,
[0.0.11763527](https://hashscan.io/testnet/account/0.0.11763527).

| Step | What happens | Where | Evidence |
|---|---|---|---|
| Discover | Myana searches its sources for a live HBAR price agent | MCP Registry, ERC-8004, ENS | a receipt per call in the local ledger |
| Pay | The agent pays Myana a 0.05 HBAR brokerage fee from its own account; Myana checks it on the mirror node, then calls the price agent | Hedera Testnet | [fee](https://hashscan.io/testnet/transaction/0xfc10258480419ba4834e6315be3518c4bc63259eb0b76441b373bf760833a73e) |
| Check | The agent asks Myana for a risk check of SAUCE. Myana's search finds Neo (`neo.vyqno.eth`, another team's agent); the agent pays Myana 0.10 HBAR (Neo's 0.05 + fee 0.05); Myana pays Neo 0.05 HBAR over x402 and returns its verdict, which goes into the model prompt and the reasons | Hedera Testnet | [agent → Myana](https://hashscan.io/testnet/transaction/0x7cdb4ff8628b8aee9332a4136e07cd8521775d8537b92363168e9ad5c23f9346), [Myana → Neo](https://hashscan.io/testnet/transaction/0.0.7162784-1796567243-964082563) |
| Evaluate | The agent's price is checked against Chainlink; a model proposes a trade; fixed limits cap it | Hedera Testnet | printed with every reason |
| Act | The agent associates SAUCE and swaps 1 HBAR for SAUCE on SaucerSwap, from its own account | Hedera Testnet | [associate](https://hashscan.io/testnet/transaction/0x9d37af4cbd51c408768d228280054ba9d52136b43e3e498f9666eb0ecdaf494d), [swap](https://hashscan.io/testnet/transaction/0xa340a969998ffb75da21154519d1275c5eb777cd10e7a14a8b14e741e8d401d7) |
| Record | Myana publishes the decision hash and swap (and books the message fee as its cost) | Hedera topic | [0.0.11761725](https://hashscan.io/testnet/topic/0.0.11761725), message 5 |
| Report | The agent key sets its own `agent-status` through a governed account that allows nothing else | Bloxchain on Sepolia | [status update](https://sepolia.etherscan.io/tx/0x7692d0afefddae888f14f46bc6f7b3dd0f6d355a287e6f26f497c4278716c55c) |
| Be found | `dca.myana-agents.eth` resolves with that status, and Myana's own search shows it | ENSv2 on Sepolia | `./bin/myana ens show` |

The swap links above are from the first full run. The two later `--execute` runs
on the same day added the risk check: Neo answered `caution` for SAUCE ("the
issuer can create more supply", "the issuer can change or delete the token"),
and both times the model cited that caution and chose to skip, so no swap was
made in those runs; the skip was logged and anchored (topic messages 24 and 25)
and the status was published
([run 2](https://sepolia.etherscan.io/tx/0x8a884d3f16314847040cd82be5e0eb229d91cc00fb6ee63657d88a12b31acde7)).
A verdict that says the token is unsafe to hold (for example `refuse`) skips the
buy by rule, whatever the model says. If no risk agent is found or the paid call
fails, the agent goes on without it and says so.

ENS is the agent's public identity and status. Bloxchain limits what the agent
key can do to that identity. Hedera is where the agent pays, trades and keeps
its audit trail. Myana is how agents find each other across all of it, and it
is paid for the calls it brokers. One key is one agent: the same key acts
through the governed account on Sepolia and owns the Hedera account.

## Money

Myana is the broker: it owns no agent and takes a fee for each call it brokers.

| Who | Hedera Testnet account | Pays | Receives |
|---|---|---|---|
| Myana (broker, treasury) | the operator in `.env`, `0.0.4691135` | providers over x402; HCS message fees | what buyers pay: provider price + fee |
| The DCA agent (buyer) | `0.0.11763527`, created by alias from its key `0xFFA3…FB60` | Myana's quotes, its own gas and swaps | SAUCE, answers |
| Neo (provider, `neo.vyqno.eth`, another team's agent) | `0.0.11729841` | | 0.05 HBAR per `check_token` |

Search and inspect are free. A brokered call costs the provider's own price, if
it charges, plus `MYANA_FEE_HBAR` (default 0.05 HBAR).

1. **Quote**: Myana makes the call once without paying. If the provider answers HTTP 402 with an x402 demand, its price is known; otherwise the provider part is 0. Myana returns `quoteId`, `amountHbar`, `payTo` (account id and EVM address), `breakdown { providerHbar, myanaFeeHbar }` and `expiresAt` (10 minutes).
2. **Pay**: the buyer sends a plain HBAR transfer to `payTo.evmAddress` on Hedera Testnet and keeps the transaction hash.
3. **Verify**: Myana reads the transfer from the mirror node (waiting up to 30 s): it succeeded, Myana's account received at least the quote, it was made after the quote was issued, the quote has not expired and the hash was never used before.
4. **Call and pay the provider**: Myana calls again. If the provider answers 402, Myana pays it from its own account over x402 and retries the same MCP request with a `PAYMENT-SIGNATURE` header: a Hedera `TransferTransaction` (Myana −amount, provider +amount) whose transaction id belongs to the facilitator's fee payer, signed by Myana and not submitted. The facilitator ([Blocky402](https://api.testnet.blocky402.com), Hedera Testnet) co-signs and submits it, and the provider's `PAYMENT-RESPONSE` names the settled transaction.
5. **Book**: the receipt goes to the ledger, the buyer's payment is revenue, the provider payment is a cost with its HashScan link and the provider as counterparty. If the provider payment or the call fails after the buyer paid, Myana records it, returns the error with the receipt id and adds a `refund_due` entry for the buyer's payment. Refunds are not sent automatically.

**Guards, checked before Myana signs anything.** The x402 demand must be network
exactly `hedera:testnet`, scheme `exact`, asset HBAR (`0.0.0`), amount at most
`MYANA_MAX_PROVIDER_HBAR` (default 0.25 HBAR) and, at settle time, at most what
was quoted. When the provider has an ENS name that publishes `hedera.account`,
`payTo` must equal it (Neo's name publishes `hedera.account` 0.0.11729841 and
`neo.price` 5000000, matching its 402). Anything else is refused with the
reason. This is what keeps Myana off mainnet.

`myana call <n> <tool> '<json>'` is the operator using their own tool: no Myana
fee. If the provider asks for payment it prints the price and the payee check
and stops; with `--pay` it pays from Myana's operator account and books the cost.

`myana money` lists every entry with a HashScan link, then revenue, costs,
refunds due and net. HCS costs are the real fee the mirror node shows Myana was
charged for each message. `myana anchor` also publishes one message covering the
money entries not yet anchored: their count, totals and the sha256 of those
lines. `myana agent` shows the agent's account, HBAR and SAUCE, and what it
spent today; `myana agent fund --hbar 10 --execute` sends it spending money
from Myana's operator account (the human owner sets this cap).

From the run on 2026-12-06 (`./bin/myana money`, trimmed):

    cost      -0.05000000  x402 payment to Neo for check_token (operator call)
    revenue   +0.10000000  fee for Neo check_token                  (buyer agent example over MCP)
    cost      -0.05000000  x402 payment to Neo for check_token
    revenue   +0.05000000  fee for io.tooloracle/hederaoracle hbar_overview   (defi --execute)
    revenue   +0.10000000  fee for Neo check_token                  (defi --execute risk check)
    cost      -0.05000000  x402 payment to Neo for check_token
    …  (a second defi --execute: same three lines)
    cost      -0.0049…     HCS message: decision …   (x2)
    cost      -0.0052…     HCS message: receipt …    (x8)
    cost      -0.00407608  HCS message: money batch of 20
    Revenue 0.5 HBAR   Costs 0.35789051 HBAR   Refunds due 0 HBAR   Net 0.14210949 HBAR

| Paid call | Buyer → Myana | Myana → Neo (x402) |
|---|---|---|
| `myana call 2 check_token --pay` (operator) | none (no fee) | [0.0.7162784-1796566893-054777499](https://hashscan.io/testnet/transaction/0.0.7162784-1796566893-054777499) |
| buyer agent example over MCP | [0x906a3f22…](https://hashscan.io/testnet/transaction/0x906a3f227963b0fb3bb599c337ceda0bce8121ac84c37a3565aaf7fc649b76da) | [0.0.7162784-1796567066-800218322](https://hashscan.io/testnet/transaction/0.0.7162784-1796567066-800218322) |
| `defi --execute`, run 1 | [0xb46c3cb6…](https://hashscan.io/testnet/transaction/0xb46c3cb68b2f2f8926e0f639367e64abe6127085538fa93743e0200e1e49827f) | [0.0.7162784-1796567116-084301730](https://hashscan.io/testnet/transaction/0.0.7162784-1796567116-084301730) |
| `defi --execute`, run 2 | [0x7cdb4ff8…](https://hashscan.io/testnet/transaction/0x7cdb4ff8628b8aee9332a4136e07cd8521775d8537b92363168e9ad5c23f9346) | [0.0.7162784-1796567243-964082563](https://hashscan.io/testnet/transaction/0.0.7162784-1796567243-964082563) |

Price lookup fees in those runs: [run 1](https://hashscan.io/testnet/transaction/0xec15682bbc54822a7caa97004c1804c769dea041b7cdf3630fce4d37be29414b),
[run 2](https://hashscan.io/testnet/transaction/0x1506a6ff12f863902dfea938224845dac64e5fd4310e346a5d330d85a178d408).
Money batch: topic 0.0.11761725 message 34.

To be plain about it: in this run every buyer was our own demo agent key
(the DCA agent, also used as the key of the buyer agent example), funded by
Myana's owner. The provider, Neo, is a real third party: another hackathon
team's agent that we do not control, paid real testnet HBAR on its own terms.
So this shows the full loop works end to end with an outside provider, not that
outside buyers pay yet.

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

Receipt, DeFi decision and money ledger hashes are published to topic [0.0.11761725](https://hashscan.io/testnet/topic/0.0.11761725).
Only hashes, totals and public ids are written, never task text or responses.

## DeFi agent

`myana defi` decides whether to buy SAUCE with a small amount of HBAR on
SaucerSwap V1 (Hedera Testnet), and how much. The agent is a customer of
Myana, not part of it: it has its own key (`.myana/ens-delegate.json`) and its
own Hedera account, created by alias the first time HBAR was sent to its EVM
address. It pays Myana's fee, the gas and the swap from that account. A language model (Gemini, `GEMINI_API_KEY`
in `.env`, one short call per decision) reads the live data and proposes buy
or skip, a size and a written reason. Fixed rules then apply as hard limits it
cannot override: stale or disagreeing prices skip the trade, and the size is
capped per trade and per day. Without a key the size comes from a fixed rule.
The proposal and every rule that fires are printed and logged.

1. It finds an HBAR price agent through Myana's own search (live MCP agents
   with a price tool that needs no arguments). With `--execute` it buys the
   call through Myana: quote, pay the 0.05 HBAR fee from its own account,
   Myana verifies and calls (see Money). A receipt is written either way, so
   the price agent earns evidence. Responses are treated as data: only
   numbers are read.
2. It asks Myana for a risk check of SAUCE: Myana's search for "risk check of a
   Hedera testnet token: what can the issuer do to a holder" (ENS and ERC-8004
   on Sepolia), the top live agent with a tool that takes a `token`. With
   `--execute` it pays Myana's quote (provider price + fee); a dry run says
   what would be paid. Only a verdict word and up to four short reasons are
   kept from the reply. They go into the model prompt and the printed reasons;
   a verdict like `refuse` or `unsafe` skips the buy. No agent or a failed call
   is noted and the trade goes on without it.
3. It reads the Chainlink HBAR/USD oracle on Hedera and the HBAR/SAUCE pool.
4. It skips if the oracle is older than 2 hours, if no agent gave a price, or
   if the agent and the oracle disagree by more than 2%.
5. Size is the base amount (1 HBAR) x1.5 when HBAR rose 5% or more in 24h
   (each HBAR buys more), x0.5 when it fell 5% or more, then capped at the
   per-trade maximum (3 HBAR) and what is left of the daily limit (5 HBAR,
   UTC day). It skips if the trade would move the pool more than 1%, and
   accepts at most 0.5% slippage.
6. Above 2 HBAR a human must confirm with `--approve`.

Without `--execute` nothing is spent: the price lookup is a free preview, and
it prints the plan, the data and where it came from, the fee that would be
paid, and the command to run. With `--execute` it refuses unless the agent has
an account with enough HBAR (and prints the `myana agent fund` command). Then
it pays the fee, associates SAUCE from the agent if needed (`associate()` on
the token contract, HIP-719), simulates the swap, sends it from the agent's
account to the agent's address, then logs the decision (with the agent's
account id) to `.myana/decisions.jsonl` and anchors its hash on the HCS topic
below; Myana pays that message and books it as a cost.
`myana defi history` lists every decision, skips included.

    ./bin/myana defi                      # dry run
    ./bin/myana agent fund --hbar 10 --execute   # once: give the agent its account and spending money
    ./bin/myana defi --execute            # pay the fee and swap for real (needs .env)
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

## Governed account (Bloxchain)

The DCA agent does not write its ENS record with its own key. It acts through a
[Bloxchain](https://docs.bloxchain.app/developers) governed account on Sepolia,
and the account's own on-chain checks decide what it may do.

**The account** is a clone of the official `BasicAccount`, minted by the owner
from the official `BasicFactory` (`cloneBloxDeterministic`, so its address is
known before the mint). Nothing of the protocol is redeployed.

| Role | Holder | What it can do |
|---|---|---|
| `OWNER_ROLE`, `BROADCASTER_ROLE`, `RECOVERY_ROLE` | the human owner (`ENS_PRIVATE_KEY`, else `HEDERA_PRIVATE_KEY`) | signs every policy and role change, approves the agent's requests |
| `MYANA_AGENT` (runtime role) | the agent key (`.myana/ens-delegate.json`) | signs `setText` intents; files `setText` requests for review |
| `MYANA_AGENT_RELAY` (runtime role) | the same agent key | submits its own signed `setText` intents |

The agent needs two roles because Bloxchain refuses one role holding both the
signing and the submitting half of a meta-transaction for one function
(`ConflictingMetaTxPermissions`).

**The policy.** `setText(bytes,string,string)` is registered on the account and
whitelisted for one target: the resolver of `dca.myana-agents.eth`. The ENS
right to set `agent-status` there is granted to the account, not to the agent
key. So the agent can change that one record, through the account, and nothing
else through it.

    agent key ──signs + submits──▶ governed account ──setText──▶ dca resolver ──▶ dca.myana-agents.eth agent-status
                                   (BasicAccount clone)
                                   checks: agent's role on setText,
                                   target on the setText whitelist
    owner ──signs policy, roles and approvals──▶ governed account

**The demonstration** (`myana govern demo --execute`) sends:

1. *Reviewed:* the agent files a request (`executeWithTimeLock`) to set
   `agent-status`. It stays pending; the owner signs an approval
   (`approveTimeLockExecutionWithMetaTx`) and it runs. Nothing else can make
   it run: the agent holds no approve right, and the direct approve path (which
   would also wait out the account's 1-day time lock) is granted to no one.
2. *Allowed:* the agent signs and submits `requestAndApproveExecution` for
   `setText(dca, agent-status, "working via governed account")`. It runs at
   once; the record is read back to confirm.
3. *Rejected:* the agent signs and submits the same call aimed at the parent
   name's resolver. It is sent as a real transaction with a fixed gas limit and
   the account reverts it on chain with `TargetNotWhitelisted(<resolver>, 0xc7279f88)`
   (decoded by simulating the same call). No frontend check is involved.

Every send to the account is checked twice: the receipt, and the Bloxchain status inside it
(a Bloxchain transaction can fail inside a mined, successful transaction).

    ./bin/myana govern                    # plan: addresses, roles, steps, gas, balances (nothing sent)
    ./bin/myana govern setup --execute    # mint, policy, roles, ENS right, agent gas (resumable)
    ./bin/myana govern demo --execute     # the three calls above, with tx links and a verdict each
    ./bin/myana govern show               # account, roles, policy, live agent-status, saved tx links

Setup needs `myana ens setup` to have run (the dca name and its resolver) and
the owner key in `.env`. It saves progress to `.myana/govern.json` and skips
every step already done. It tops the agent key up to 0.003 Sepolia ETH.

Packages: `@bloxchain/sdk` 2.0.2 and `@bloxchain/contracts` 2.0.0 (latest on
npm). Official addresses (catalogue `createx-v1.1.0`, read from
`official-deployed-addresses.json` in `@bloxchain/contracts`):

| Contract | Sepolia address |
|---|---|
| BasicFactory | `0xd0b7fb73518a6f02a06213c909ecb9f410c48da8` |
| BasicAccount (template) | `0xcd82b509a099b69e612ebc8c20bbe9f900b17402` |
| RuntimeRBACDefinitions | `0xebf95ea80e5a5576f49b1458babbe5694e01c895` |
| GuardControllerDefinitions | `0xc3978841885f8c6f7b408b7264c63842d66d0b2c` |
| EngineBlox | `0x3500b5a7b73d691b32cec7bb7346dc16e78808a3` |

The governed account for owner `0xcD3c…6c1f` will be
`0x675331024085423b0000B8F8D69DfEe00Ff1d790`.

Gas: the mint is the large one, 16.1M on a Sepolia fork and about 77M on real
Sepolia (`eth_estimateGas`; the catalogue reports 76.7M), so it is sent with
the catalogue's 100M limit. The whole setup is about 105M gas on Sepolia, which
cost about 0.00014 ETH at the 0.0013 gwei Sepolia fee when this was written.

**On chain (Sepolia).**

| Step | Transaction |
|---|---|
| Account minted | [0x0030d753…](https://sepolia.etherscan.io/tx/0x0030d75359b254881c093969199cb4b09db4985e888d877c8feb1c6535011cf9) |
| Policy (setText on the dca resolver) | [0xdbea01b9…](https://sepolia.etherscan.io/tx/0xdbea01b9a6716cee97376273c7cab9a4143fa56ad236d79babb799e26239cd0e) |
| Roles | [0xf0d13517…](https://sepolia.etherscan.io/tx/0xf0d13517bc549cef4ff378491e77a840672f13d3985d027f46b3c0e3f2dc3a59) |
| ENS right for the account | [0xc02934be…](https://sepolia.etherscan.io/tx/0xc02934be89440235833a883d966e08a9671d5f62c0163b7db15f7bc8bcb85d98) |
| Reviewed: agent request | [0x319e943e…](https://sepolia.etherscan.io/tx/0x319e943e31a735447a716a047297e0befe02775a1c0d62bda6856ede3b508a0c) |
| Reviewed: owner approval | [0x81f811f3…](https://sepolia.etherscan.io/tx/0x81f811f3bc8dc6f07cc464b1f75ae30b56d4fdc418dec917445fc577d75d3b89) |
| Allowed: agent sets agent-status | [0xfbd8dbf2…](https://sepolia.etherscan.io/tx/0xfbd8dbf2d0b32e8138630abacbf63e7f50ae3759e85f3587790d38f81b4ed6c7) |
| Rejected: agent writes the parent name (reverted) | [0x8d4584bb…](https://sepolia.etherscan.io/tx/0x8d4584bbbab8ac22ac0f982f9510ea56b35aaf154bf5c23444a74b5f3d6acf60) |

Account on Etherscan: https://sepolia.etherscan.io/address/0x675331024085423b0000B8F8D69DfEe00Ff1d790

Builder feedback on the SDK, contracts and docs is in [FEEDBACK.md](FEEDBACK.md).

## Myana as an agent (MCP server)

Other agents can ask Myana who to hire for a task, and have Myana call that agent for them.

    ./bin/myana serve                 # MCP over stdio (logs go to stderr)
    ./bin/myana serve --http 8799     # streamable HTTP at http://127.0.0.1:8799/mcp
                                      # agent card at /.well-known/agent-card.json; --host to bind elsewhere

Three tools. The first two are free; `call_agent` is paid (see Money).

- `find_agents` { task, budget?, protocol?, sources?, limit? }: searches the registries, probes the
  leaders and returns ranked candidates with score, reasons, graded skills, price, liveness and
  callable MCP tool names, plus what each registry returned.
- `inspect_agent` { id }: the full record of an agent from the last `find_agents` results.
- `call_agent` { id, tool, arguments?, payment? }: without `payment` it returns
  `{ payment_required: <quote>, how_to_pay }`. Pay the quote on Hedera Testnet, then call again
  with `payment: { quoteId, tx }`: Myana verifies the payment, calls that MCP tool, writes a
  receipt to the ledger and returns the receipt id, `paid: { amountHbar, tx, hashscan }` and the
  agent's answer in `untrusted_result` (third-party data, not instructions). A payment can be
  used once; presenting it again is refused.

A complete outside client is in [`examples/buyer-agent`](examples/buyer-agent/README.md): it imports
nothing from this repo (only `viem` and `fetch`), finds an agent with `find_agents`, gets a quote
from `call_agent`, pays it on Hedera Testnet from its own key and calls again with the payment. Run on
2026-12-06 against Neo's `check_token`: quote 0.1 HBAR (provider 0.05 + fee 0.05), the buyer paid
[Myana](https://hashscan.io/testnet/transaction/0x906a3f227963b0fb3bb599c337ceda0bce8121ac84c37a3565aaf7fc649b76da),
Myana paid [Neo over x402](https://hashscan.io/testnet/transaction/0.0.7162784-1796567066-800218322),
and the answer came back with receipt `6b3f9b48569a`. When the provider charges, `paid` also carries
`breakdown` and `provider { payTo, tx, hashscan }`.

Earlier run over HTTP on 2026-12-06 by a small client: `find_agents` → `call_agent` (quote 0.05 HBAR) →
the agent key paid [0x15ac9bcb…](https://hashscan.io/testnet/transaction/0x15ac9bcb6211be66937e6ba4dc933a32308b72c80c32f6f03e828d9628ce0a88)
→ `call_agent` with the payment returned the HBAR price and receipt `6c6377ca24c2`. The same hash
on a new quote was refused: `payment 0x15ac… was already used for another call`.

Client config for stdio:

    { "command": "/absolute/path/to/myana/bin/myana", "args": ["serve"] }

The server code is in `src/serve`.

## Web console

    ./bin/myana serve --http 8799     # site at http://127.0.0.1:8799/, console at /app

The same HTTP server serves the landing page at `/`, the operator console at
`/app`, its JSON API under `/api`, and MCP at `/mcp`. It binds 127.0.0.1. Keys
stay in the server process: the browser never sees a key, `.env` or the agent
key file. Long runs (search, pay, the DCA run) stream one event per step.
Actions that spend (Pay, Run for real) need an explicit click each time, and
the server refuses any POST that does not come from the page (same origin and
a per-process token written into it).

- **Search** (`/app#search`): one task, the six sources with their counts, each
  source's progress as it answers, then ranked cards: score with its skill,
  price and availability parts, the grade of the matched skill, the engine's
  reasons and caveats, live latency, the ENS two-way check and the agent's
  status when present. "Why this rank" shows each matched skill's similarity
  and credit; "Details" shows endpoints and the probed tools. The
  proof-of-skill legend sits beside the results.
- **Broker** (`/app#broker`): from "Call through Myana" on a result. Pick a
  probed tool, edit its JSON arguments, get a quote (provider price, Myana fee,
  pay-to, expiry), then "Pay as dca.myana-agents.eth": the demo buyer agent
  pays from its own Hedera account through the same code as its trading run,
  Myana verifies on the mirror node, calls the agent and writes a receipt. The
  answer is shown as text in a box marked untrusted. Below: the money ledger
  and the receipts, with the grade each receipt gives the agent.
- **Agents** (`/app#agents`): the reference customer `dca.myana-agents.eth`
  with its live ENS records, governed account (roles, the one-call policy) and
  Hedera balances. "Dry run" and "Run for real" run the same code as
  `myana defi` and `myana defi --execute` and show each step with its link.
  Then the decision history, and how to connect your own agent over MCP.

The front end is plain HTML, CSS and ES modules in `src/web/static`, with no
build step; the server side is `src/serve/api.ts` and `src/web/server`.

## Hosting

One process serves everything: `./bin/myana serve --http 8080 --host 0.0.0.0`.
It is meant to sit behind a CDN or proxy that terminates HTTPS and forwards
plain HTTP; the visitor's address is read from the first entry of
`X-Forwarded-For`. The proxy must forward the `Origin`, `X-Forwarded-For`,
`X-Myana-Token` and `X-Myana-Operator` headers and must not cache `/api/*` or
`/mcp` (they answer `Cache-Control: no-store`; static files allow 5 minutes).
`GET /healthz` answers `{ "ok": true }` without doing any work.

All funds are testnet: Hedera Testnet HBAR and Sepolia ETH.

| Variable | What it does |
| --- | --- |
| `MYANA_PUBLIC_URL` | The public base, e.g. `https://d123.cloudfront.net` (no trailing slash). Turns on public mode: it is used in the agent card and the console's MCP URL, any `Host` header is accepted, POSTs from that origin are accepted (the per-process page token is still required), and the limits below apply. Unset: local behaviour, 127.0.0.1 only. |
| `MYANA_OPERATOR_PASSWORD` | Locks the actions that spend from our keys: Pay in the broker (`/api/pay`) and the DCA agent's real run (`/api/defi/run` with `execute` or `approve`). The console's "Operator" control in the header asks for it once per tab. Unset: nothing is locked. |
| `HEDERA_ACCOUNT_ID`, `HEDERA_PRIVATE_KEY` | Myana's Hedera Testnet account: receives fees, anchors receipts on HCS. |
| `HEDERA_NETWORK` | `testnet` (default). |
| `MYANA_TOPIC_ID` | The HCS topic receipts and decisions are anchored on, e.g. `0.0.123456`. Without it the topic id is read from `$MYANA_HOME/hedera.json`, or a new topic is created on the first anchor and saved there; set it on a host so every restart writes to the same topic. |
| `AGENT_PRIVATE_KEY` | The DCA agent's key (`0x` + 64 hex): its Hedera account and its Sepolia identity. When set, `$MYANA_HOME/ens-delegate.json` is neither read nor created. |
| `GEMINI_API_KEY` | Optional: the DCA agent's model step. Without it the fixed rule sizes the trade. |
| `ENS_PRIVATE_KEY` | Optional: the Sepolia owner key, used to show the governed account and to publish `agent-status` after a real run. |
| `MYANA_HOME` | Where ledgers, the index and saved state live (default `./.myana`; `/data` in the Dockerfile). |

Public versus operator-only:

- Anyone: the landing page, search, inspect, quotes, DCA dry runs, the
  ledgers, and the MCP tools. Outside agents pay their own quotes over MCP
  with `call_agent`, from their own keys.
- Operator only (when `MYANA_OPERATOR_PASSWORD` is set): "Pay as
  dca.myana-agents.eth" and "Run for real" / approve. Without the password the
  buttons show "Operator only"; the API answers 403. A wrong password gets 403
  too, and is never logged.

Limits in public mode, kept in memory: searches (console and `find_agents`)
6 per minute per visitor and 2 running at once overall; quotes (console and
`call_agent` without payment) 20 per minute per visitor; DCA dry runs 1 at a
time and 6 per hour overall; wrong operator passwords 10 per 10 minutes per
visitor. Over a limit the API answers 429 (an MCP tool error) with "try again
in N s". Request bodies are capped at 64 KB. Event streams send a
`: keep-alive` comment every 15 s so an idle timeout never cuts a long run.

## Layout

    src/core      data model, similarity, ranking, request parsing, receipts
    src/sources   one adapter per registry
    src/probe     live checks (MCP, A2A)
    src/hedera    receipt, decision and money anchoring (HCS), mirror node reads
    src/pay       quotes, payment checks, x402 provider payments, the money ledger, the paying agent's account
    src/defi      the DCA agent: price agent lookup, token risk check, decision rules, SaucerSwap
    src/ens       ENS records, the name catalogue, fleet setup and delegation (Sepolia)
    src/govern    the Bloxchain governed account the DCA agent acts through (Sepolia)
    src/pipeline  discover -> probe -> add evidence -> rank
    src/cli.ts    the command line
    examples      a standalone buyer agent that uses Myana over MCP

## Not built yet

- Revenue from outside parties: so far the only payer is our own demo agent key
- Sending refunds: a failed paid call is booked as `refund_due`, but nothing is sent back automatically
- Paying providers in anything but HBAR on Hedera Testnet over x402 (no USDC, no EVM x402, no mainnet, by design of the guards)
- Taking x402 from buyers: buyers pay Myana with a plain HBAR transfer and a quote id, not an x402 header
- ENS names on mainnet (the ens source reads Sepolia only)
- Calling A2A and x402 agents (only MCP calls work today)
