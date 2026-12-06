# Bloxchain feedback

We used `@bloxchain/sdk` 2.0.2 and `@bloxchain/contracts` 2.0.0 on Ethereum Sepolia. The code is in [`src/govern/`](src/govern).

What we built: one governed account, minted from the official `BasicFactory`, that our trading agent acts through. The agent's key can make the account do exactly one thing, update the `agent-status` record on its own ENS name. Anything else is refused by the account, and a second path needs the owner to approve first.

Account: [`0x675331024085423b0000B8F8D69DfEe00Ff1d790`](https://sepolia.etherscan.io/address/0x675331024085423b0000B8F8D69DfEe00Ff1d790)

## What we liked

- The official addresses ship inside the package, so we never copied an address by hand.
- `computeCloneAddress` matched the chain, so we could show the account address before sending anything and resume a half-finished setup.
- `readAs` let us read roles and policies with no key. That made a read-only "show me the account" command easy.
- The "Five things the revert will teach you" page saved us at least three failed transactions.
- `explainError` gave us `TargetNotWhitelisted` straight from a revert, which is the exact line we wanted in our demo.
- The model fits agents well. Register one function, whitelist one target, give the agent a role for it, and the account does the enforcing.

## What cost us time

1. **Minting failed on public RPCs before it was even sent.** The SDK simulates the mint with 100M gas. The public Sepolia nodes we tried cap `eth_call` below that, so we got `OperationFailed()` and nothing else. It took a while to realise the RPC was the problem. We ended up sending the same calldata directly with the same gas limit and it went through (76.5M gas). A clearer error, or a list of public RPCs that work, would have saved us an hour.

2. **`executionParams` must not include the selector.** We passed full calldata. The account adds the selector itself, so the target got it twice and reverted, while the outer transaction still said success. The only sign was an inner `FAILED` status. A check in the SDK for this would be great.

3. **A mined transaction can hide a failed inner call.** If the outer gas is too low, the inner call runs out of gas and the transaction still succeeds. So we stopped trusting gas estimates, set fixed limits, and checked the inner status every time. This deserves a warning near the top of the docs.

4. **Sepolia gas was about 4 to 5 times our local fork.** The mint has a published figure, which helped. The role and guard batches and the meta-transaction calls don't, so we guessed limits.

5. **The docs disagree on signing.** One page says don't use `signMessage` on the digest, but several examples do exactly that. We used `signMetaTransactionWithWallet` and it worked.

6. **Some doc imports don't exist in the npm package.** Snippets import from `@bloxchain/sdk/typescript`, which isn't exported.

7. **An agent that signs and submits its own request needs two roles.** One role can't hold both the sign and execute permissions for a function, so we made two roles and put the same wallet in both. It works, but we weren't sure if that's the intended pattern for an autonomous agent.

8. **Decoding errors with the account ABI alone doesn't work.** Errors like `TargetNotWhitelisted` come from the engine library, so you need `ALL_ERROR_ABI`.

9. **Nonce is checked before the whitelist.** When we sent a forbidden call right after an allowed one, a lagging RPC node could give us `InvalidNonce` in place of the policy error we wanted to show. We now wait for the node to catch up first.

## Small things

- `readInnerOutcomes` only returns finished requests. For a fresh time-locked request you need `txIdFromReceipt`.
- `TransactionOptions.from` is required even when the wallet client already has an account.
- Some encoders still take `client` and `definitionAddress` arguments they no longer use.

## Overall

Once the account was minted, it did exactly what we needed with very little code. Most of our lost time was RPC and gas behaviour on Sepolia, not the protocol itself.
