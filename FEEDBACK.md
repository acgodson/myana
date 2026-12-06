# Bloxchain builder feedback

From integrating `@bloxchain/sdk` 2.0.2 and `@bloxchain/contracts` 2.0.0 into
Myana (`src/govern/`): one `BasicAccount` minted from the official
`BasicFactory` on Ethereum Sepolia, a runtime role for an AI agent that may make
the account call one function on one target, an owner-approved request, and an
out-of-policy call the account reverts. Everything below is something we ran
into while doing that. We worked from the package sources and typings in
`node_modules` and the `docs/` folder of the GitHub repository.

## What worked well

- **Official addresses ship in the package.** `official-deployed-addresses.json`
  is in `@bloxchain/contracts`, and `resolveOfficialNetwork`,
  `getOfficialBasicMint`, `getOfficialAddress` and `basicFactorySendGasLimit`
  meant we never typed an address. The Sepolia gas overlay (100M send limit,
  76.7M observed) matched what we measured: `eth_estimateGas` for our mint on
  Sepolia returned 77.1M.
- **Deterministic mint.** `BasicFactory.computeCloneAddress` agreed with the
  on-chain `predictClone`, so the plan can show the account address before
  anything is sent, and setup can be resumed safely.
- **`readAs`.** The role-gated views (`getSupportedFunctions`,
  `getFunctionWhitelistTargets`, `getAuthorizedWallets`, ...) can be read with
  the owner's address and no key, which made a read-only `plan`/`show` easy.
- **"Five things the revert will teach you"** is the most useful page in the
  docs. The schema / whitelist / grant split, the self-referencing
  `handlerForSelectors` for runtime-registered selectors and the
  `ConflictingMetaTxPermissions` rule would each have cost us a failed
  transaction without it. The encoders defaulting `handlerForSelectors` to the
  selector itself did the right thing for every grant we made.
- **Errors.** `explainError(e, { abi: ALL_ERROR_ABI })` turned a simulated revert
  into `TargetNotWhitelisted(<target>, 0xc7279f88)` with no extra work, and
  `readInnerOutcomes` / `txIdFromReceipt` read the inner status and the request
  id from a receipt.
- **The model fits an agent well.** Register one selector, whitelist one
  target, give the agent a role that can only sign that selector, and the
  account enforces it. The time-lock request plus the owner's signed approval
  gave us a human review step with no extra contract.

## What was confusing or cost us time

1. **`executionParams` must not include the selector.** We passed full calldata
   (`encodeFunctionData(...)`) as the params of a `setText` request. The account
   prepends the selector itself, so the target received the selector twice and
   reverted with empty data, while the outer transaction succeeded; the only
   sign was an inner `FAILED` status. The JSDoc does say "encoded parameters",
   but this mistake is easy and silent.
   *Suggestion:* reject or warn in the SDK (or in
   `generateUnsignedMetaTransactionForNew`) when `executionParams` starts with
   `executionSelector`, or offer a helper that takes `abi`, `functionName` and
   `args`.

2. **A mined transaction can hide a failed execution, so gas estimates are
   unsafe.** With `gasLimit` 0 (forward all gas) or a fixed inner limit, a
   too-low outer gas makes the inner call run out of gas while the outer
   transaction still succeeds. `eth_estimateGas` can therefore return a value
   at which the call does nothing. We ended up sending every account call with
   a fixed limit and checking the inner status after each one.
   *Suggestion:* say this in getting-started next to the mint gas note, and
   consider an SDK option that refuses to send these paths without an explicit
   `gas`.

3. **Sepolia gas is ~4.8x a local fork, and only the mint has a published
   figure.** Our mint used 16.1M on an anvil fork of Sepolia and estimates at
   77.1M on Sepolia itself. The catalogue documents this for the mint, which
   helped, but not for the guard batch (1.29M on the fork), the role batch
   (4.31M), `executeWithTimeLock` (0.60M) or `requestAndApproveExecution`
   (0.64M). We had to guess limits of about 8x the fork figures. (At the
   current Sepolia fee, about 0.0013 gwei, the whole setup is still only about
   0.00014 ETH; the problem is choosing limits, not paying for them.)
   *Suggestion:* publish observed Sepolia gas for the config batches and the
   meta-transaction paths alongside the mint figure.

4. **Docs contradict each other on signing.** `meta-transactions.md` says not
   to use viem `signMessage` on the digest (it adds the EIP-191 prefix and
   `ecrecover` fails), but the examples in `guard-controller.md`,
   `runtime-rbac.md` and `meta-transactions.md` itself sign with
   `walletClient.signMessage({ message: { raw: metaTx.message } })`. We used
   `MetaTransactionSigner.signMetaTransactionWithWallet` (typed data), which
   works; we did not try the `signMessage` form.
   *Suggestion:* change the examples to `signMetaTransactionWithWallet`.

5. **Doc import paths do not match the npm package.** Fourteen snippets import
   from `'@bloxchain/sdk/typescript'`, which the published package does not
   export (it exports `.`, `./abi`, `./abi/*`). `guard-controller.md` also
   points to `deployed-addresses.json` for the definitions address, where the
   package has `official-deployed-addresses.json` and `getOfficialAddress`.

6. **An agent that signs and submits its own intents needs two roles.** One
   grant may not hold both `SIGN_META_REQUEST_AND_APPROVE` and
   `EXECUTE_META_REQUEST_AND_APPROVE` for a selector, so we created
   `MYANA_AGENT` (sign) and `MYANA_AGENT_RELAY` (submit) and put the same
   wallet in both. That is accepted, and it is what we wanted (an agent that
   pays its own gas), but it means the sign/submit split is a convention per
   grant, not per wallet. It would help to say in the docs whether this is an
   intended pattern for autonomous agents, or to describe the recommended one.

7. **`BasicAccount.abi.json` lacks the errors the engine raises.**
   `TargetNotWhitelisted`, `SignerNotAuthorized` and others come from
   `EngineBlox`, so decoding a revert with the account ABI alone gives an
   unknown error; you need `ALL_ERROR_ABI`. Merging the library errors into the
   account ABIs would make plain viem decoding work.

8. **Encoder signatures keep unused arguments.** `encodeAddFunctionToRole`,
   `guardConfigBatchExecutionParams` and the other encoders still take a
   `client` and a `definitionAddress` they no longer use (`_client`,
   `_definitionAddress` in the typings). We passed the official definitions
   addresses anyway, unsure whether they mattered.

9. **Order of checks in `requestAndApproveExecution`.** The signer nonce is
   checked before the target whitelist. When we sent an out-of-policy intent
   right after an allowed one, a public RPC node that had not seen the previous
   transaction yet would have given a stale nonce and an `InvalidNonce` revert
   instead of the policy error. We wait until the node reports the new nonce
   before signing. Not a bug, but worth a line in the meta-transaction docs for
   anyone sending several intents in a row.

- **The mint's pre-flight failed on public Sepolia nodes.** `cloneBloxDeterministic`
  simulates with the catalogue's 100M gas, and the public node we used
  (publicnode) caps `eth_call` below that, so the SDK threw `OperationFailed()`
  before sending. Another public node (1rpc) passed the simulation once and then
  timed out or returned no data. The getting-started page does explain this
  ("the RPC is part of the path"), but `OperationFailed` is not mentioned there
  or in troubleshooting, so the error did not lead us to it. We sent the mint
  directly with the same calldata and gas limit; it used 76,522,827 gas and
  succeeded. Suggestions: catch this case in the SDK and say "your RPC capped
  the simulation gas", and name one or two public Sepolia RPCs known to
  simulate at 100M.

## Small things

- `readInnerOutcomes` returns terminal statuses only, so a fresh time-lock
  request does not appear; `txIdFromReceipt` is the way to get its id. A
  sentence in its JSDoc would save a look at the source.
- `TransactionOptions.from` is required even when the wallet client already
  has an account.
- `@bloxchain/sdk` is at 2.0.2 and `@bloxchain/contracts` at 2.0.0 on npm; the
  SDK peer range accepts it, but a note on which versions were released
  together would help.
