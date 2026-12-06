// `myana govern demo`: the agent acts through the governed account. One call inside its policy
// goes through; one outside it is refused by the account on chain; one is held for the owner.
import {
  ABIS, GUARD_CONTROLLER_FUNCTION_SELECTORS as G, TxAction, txIdFromReceipt, type MetaTransaction,
} from '@bloxchain/sdk';
import { encodeFunctionData, type Address, type Hex } from 'viem';
import type { PrivateKeyAccount } from 'viem/accounts';
import { abi, dnsName, pub, settled, txUrl } from '../ens/chain.ts';
import { resolveFresh } from '../ens/resolve.ts';
import type { Log } from '../ens/setup.ts';
import type { Verdict } from '../ens/delegate.ts';
import { OPERATION_TYPE, SET_TEXT, guard } from './chain.ts';
import { outcomes, reason, sendChecked, signExisting, signNew } from './meta.ts';
import { saveGovern } from './state.ts';
import { KEY, type Observed } from './setup.ts';

export const VALUES = { allowed: 'working via governed account', reviewed: 'proposed by the agent, approved by the owner' };
const INNER_GAS = 1_000_000n;  // what the account lets the resolver call use (setText takes ~52k on a fork)
// Outer limits, about x8 the fork's use (see FORK_GAS in setup.ts).
export const SEND = { request: 5_000_000n, approve: 2_500_000n, allowed: 5_000_000n, rejected: 1_500_000n };

export type DemoResult = { gasUsed: bigint; reviewed: Verdict; allowed: Verdict; rejected: Verdict };

// The account wants the arguments alone: it puts the selector in front itself (passing full calldata
// sends the selector twice, and the resolver call fails inside a tx that still succeeds).
const setText = (name: string, value: string) => `0x${encodeFunctionData({ abi, functionName: 'setText', args: [dnsName(name), KEY, value] }).slice(10)}` as Hex;

/** The agent's intent to make the account call setText on `target`. */
export const intent = (o: Observed, agent: PrivateKeyAccount, target: Address, name: string, value: string) => signNew(o.account, agent, {
  handler: G.REQUEST_AND_APPROVE_EXECUTION_SELECTOR as Hex, action: TxAction.SIGN_META_REQUEST_AND_APPROVE,
  target, selector: SET_TEXT, params: setText(name, value), operationType: OPERATION_TYPE, gasLimit: INNER_GAS,
});

/** The live record (resolveName caches per process, so read it fresh). */
export const record = async (name: string) => (await resolveFresh(name, [KEY]))?.texts[KEY] ?? '';
const recordIs = (o: Observed, value: string) => settled(async () => (await record(o.name)) === value);

export async function demo(owner: PrivateKeyAccount, agent: PrivateKeyAccount, o: Observed, log: Log): Promise<DemoResult> {
  const { account, state } = o;
  let gasUsed = 0n;
  const save = (step: string) => (hash: Hex) => { state.txs[step] = hash; saveGovern(state); };

  // (1) Review: the agent files a request; nothing happens until the owner approves it by signature.
  // The direct approve path would have to wait the account's 1-day time lock; the owner's signed approval does not.
  const params = setText(o.name, VALUES.reviewed);
  const req = await sendChecked('agent requests a change', () => guard(account, agent).executeWithTimeLock(o.resolver, 0n, SET_TEXT, params, INNER_GAS, OPERATION_TYPE,
    { from: agent.address, gas: SEND.request }), account, log, save('review request'));
  gasUsed += req.gasUsed;
  const txId = txIdFromReceipt(req, { address: account });
  if (txId === undefined) throw new Error('no Bloxchain txId in the request receipt');
  const pending = await settled(async () => (await guard(account, undefined, owner.address).getPendingTransactions()).includes(txId));
  log('pending', `request #${txId} waits for the owner${pending ? '' : ' (not visible yet on this node)'}`);
  const approval = await settled(() => signExisting(account, owner, txId, G.APPROVE_TIMELOCK_EXECUTION_META_SELECTOR as Hex, TxAction.SIGN_META_APPROVE));
  const app = await sendChecked('owner approves', () => guard(account, owner).approveTimeLockExecutionWithMetaTx(approval, { from: owner.address, gas: SEND.approve }),
    account, log, save('review approve'));
  gasUsed += app.gasUsed;
  const okReview = outcomes(app, account).some(x => x.txId === txId && x.statusName === 'COMPLETED') && await recordIs(o, VALUES.reviewed);
  const reviewed: Verdict = { tx: app.transactionHash, ok: okReview, line: okReview
    ? `reviewed: the agent's request #${txId} ran after the owner signed it; ${KEY} = "${VALUES.reviewed}"`
    : `UNEXPECTED: request #${txId} did not complete` };

  // (2) Allowed: inside the policy, so the agent signs and relays it itself, no human involved.
  const nonce = () => guard(account, undefined, owner.address).getSignerNonce(agent.address);
  const n0 = await nonce();
  const allowedTx = await settled(() => intent(o, agent, o.resolver, o.name, VALUES.allowed));
  const r = await sendChecked('agent sets agent-status', () => guard(account, agent).requestAndApproveExecution(allowedTx, { from: agent.address, gas: SEND.allowed }),
    account, log, save('allowed'));
  gasUsed += r.gasUsed;
  const okAllowed = await recordIs(o, VALUES.allowed);
  const allowed: Verdict = { tx: r.transactionHash, ok: okAllowed, line: okAllowed
    ? `allowed: the account set ${KEY} = "${VALUES.allowed}" on ${o.name}`
    : `UNEXPECTED: the record does not read "${VALUES.allowed}"` };

  // (3) Rejected: the same call on another resolver (the parent name's). Sent for real with a fixed gas
  // limit so the revert is on chain; the reason comes from simulating the same call.
  // Each signed intent carries the agent's next nonce; wait until this node has seen the last one used.
  await settled(async () => (await nonce()) > n0);
  const parent = o.name.split('.').slice(1).join('.');
  const bad: MetaTransaction = await settled(() => intent(o, agent, o.parentResolver, parent, 'changed by the agent'));
  const send = () => guard(account, agent).requestAndApproveExecution(bad, { from: agent.address, gas: SEND.rejected, simulationMode: 'skip' });
  const { hash } = await send();
  save('rejected')(hash);
  const rr = await pub().waitForTransactionReceipt({ hash });
  gasUsed += rr.gasUsed;
  let why = 'no reason decoded';
  try { await pub().simulateContract({ address: account, abi: ABIS.BasicAccount as any, functionName: 'requestAndApproveExecution', args: [bad], account: agent }); why = 'simulation succeeded'; }
  catch (e) { why = reason(e); }
  log('agent writes the parent name', `${txUrl(hash)}  ${rr.status}  gas ${rr.gasUsed}`);
  const blocked = rr.status === 'reverted' && why.startsWith('TargetNotWhitelisted');
  const rejected: Verdict = { tx: hash, ok: blocked, line: blocked
    ? `rejected as expected: the account only calls setText on ${o.name}'s resolver (${why})`
    : `UNEXPECTED: status ${rr.status}, ${why}` };
  return { gasUsed, reviewed, allowed, rejected };
}
