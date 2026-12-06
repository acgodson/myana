# Buyer agent

An outside client of Myana. It imports nothing from this repo: only `viem` and `fetch`. It speaks MCP JSON-RPC to a running `myana serve --http`:

1. `find_agents` for the task given on the command line, and picks the top live result that has the tool you name (or any tool).
2. `call_agent` without payment: Myana answers `payment_required`, a quote with `breakdown { providerHbar, myanaFeeHbar }`.
3. Pays the quote on Hedera Testnet from its own key: a plain HBAR transfer to Myana's EVM address through `https://testnet.hashio.io/api` (chain 296, value in weibar). It refuses any network other than `hedera-testnet` and any amount above `--max-hbar` (default 1).
4. `call_agent` again with `payment: { quoteId, tx }`. Myana checks the transfer on the mirror node, pays the provider over x402 if it charges, calls it and returns the result, the receipt id and HashScan links.

```sh
./bin/myana serve --http 8799     # in another terminal
BUYER_PRIVATE_KEY=0x… MYANA_URL=http://127.0.0.1:8799/mcp \
  node examples/buyer-agent/buyer.ts "risk check for Hedera token 0.0.1183558" \
  --tool check_token --args '{"token":"0.0.1183558"}' --sources ens,erc8004-sepolia
```

`BUYER_PRIVATE_KEY` is an EVM private key whose Hedera Testnet account (created by alias on its first incoming transfer) holds some testnet HBAR. The result is printed as untrusted data: it comes from a third party.
