// `myana govern plan` and `setup`: one Bloxchain account from the official factory, governed by
// the owner, through which the agent key may make ONE call: setText on the dca name's resolver.
// Everything is read from chain first, so a rerun skips what is already done.
import {
  GUARD_CONTROLLER_FUNCTION_SELECTORS as G, GuardConfigActionType, RUNTIME_RBAC_FUNCTION_SELECTORS as R,
  GUARD_CONTROLLER_OPERATION_TYPES, RUNTIME_RBAC_OPERATION_TYPES, RoleConfigActionType, TxAction,
  encodeAddFunctionToRole, encodeAddTargetToWhitelist, encodeAddWallet, encodeCreateRole, encodeRegisterFunction,
  guardConfigBatchExecutionParams, roleConfigBatchExecutionParams,
} from '@bloxchain/sdk';
import type { Address } from 'viem';
import type { PrivateKeyAccount } from 'viem/accounts';
import { abi, layout, pub, settled, txUrl, wallet } from '../ens/chain.ts';
import { SETTER_ROLE, delegate, textResource } from '../ens/delegate.ts';
import { loadFleet } from '../ens/fleet.ts';
import type { Log } from '../ens/setup.ts';
import {
  AGENT_ROLE, GUARD_DEFS, INDEX, MINT, MINT_GAS, OPERATION, RBAC_DEFS, RELAY_ROLE, SALT,
  SET_TEXT, SET_TEXT_ACTIONS, SET_TEXT_SIG, TIMELOCK, bit, factory, guard, network, predictAccount, rbac, roleHash, walletOf,
} from './chain.ts';
import { sendChecked, signNew } from './meta.ts';
import { loadGovern, saveGovern, type GovernState } from './state.ts';

export const KEY = 'agent-status';
export const AGENT_FUNDS = 3_000_000_000_000_000n;  // 0.003 Sepolia ETH for the agent's own gas

// Gas per step, measured on a Sepolia fork. Real Sepolia charges more for the same calls: the mint
// estimates at 77.1M there against 16.1M on a fork (the catalogue reports 76.7M), so the estimate
// uses x5 and every send has a fixed limit of about x8 the fork. Estimating per send is unsafe here:
// a Bloxchain call that runs out of gas inside can still leave the outer tx successful.
export const FORK_GAS = {
  mint: 16_112_549n, policy: 1_288_730n, roles: 4_309_450n, grant: 87_282n, fund: 21_000n,
  request: 597_333n, approve: 283_558n, allowed: 639_297n, rejected: 105_706n,
};
export const REAL_FACTOR = 5n;
export const REAL_MINT_GAS = BigInt((network as any).gas?.BasicFactory?.cloneBloxObserved ?? 0) || FORK_GAS.mint * REAL_FACTOR;
export const SEND = { policy: 10_000_000n, roles: 35_000_000n };

export type Observed = {
  owner: Address; agent: Address; account: Address; name: string; resolver: Address; parentResolver: Address;
  minted: boolean; isClone: boolean; registered: boolean; whitelisted: boolean; agentRole: boolean; ensGrant: boolean;
  eth: { owner: bigint; agent: bigint }; feePerGas: bigint; record?: string; state: GovernState;
};

const hasCode = async (a: Address) => Boolean(await pub().getCode({ address: a }));

/** Where everything stands, from chain. Role-gated views are read as the owner. */
export async function observe(owner: Address, agent: Address, label?: string): Promise<Observed> {
  const fleet = loadFleet(label);
  const dca = fleet.agents.find(a => a.ownResolver)!;
  const name = `${dca.label}.${fleet.label}.eth`;
  const L = await layout(owner, fleet.label);
  const account = predictAccount(owner);
  const chainId = await pub().getChainId();
  if (chainId !== 11155111) throw new Error(`RPC is chain ${chainId}, not Sepolia (11155111)`);
  const [minted, isClone, ownerEth, agentEth, fees] = await Promise.all([
    hasCode(account), factory().isClone(account), pub().getBalance({ address: owner }), pub().getBalance({ address: agent }), pub().estimateFeesPerGas(),
  ]);
  let registered = false, whitelisted = false, agentRole = false;
  if (minted) {
    const g = guard(account, undefined, owner);
    registered = (await g.getSupportedFunctions()).map(s => s.toLowerCase()).includes(SET_TEXT);
    whitelisted = registered && (await g.getFunctionWhitelistTargets(SET_TEXT)).some(t => t.toLowerCase() === L.ownResolver.toLowerCase());
    agentRole = (await g.getSupportedRoles()).includes(roleHash(AGENT_ROLE));
  }
  const ensGrant = await hasCode(L.ownResolver) && await pub().readContract({ address: L.ownResolver, abi, functionName: 'hasRoles', args: [textResource(KEY), SETTER_ROLE, account] }) as boolean;
  return {
    owner, agent, account, name, resolver: L.ownResolver, parentResolver: L.mainResolver,
    minted, isClone, registered, whitelisted, agentRole, ensGrant,
    eth: { owner: ownerEth, agent: agentEth }, feePerGas: fees.maxFeePerGas ?? (await pub().getGasPrice()),
    state: loadGovern(owner, account, agent),
  };
}

/** The guard batch: make setText a known function and allow it on the dca resolver only. */
function guardActions(o: Observed) {
  const a = [];
  if (!o.registered) a.push({ actionType: GuardConfigActionType.REGISTER_FUNCTION, data: encodeRegisterFunction(pub() as any, GUARD_DEFS, SET_TEXT_SIG, OPERATION, SET_TEXT_ACTIONS) });
  if (!o.whitelisted) a.push({ actionType: GuardConfigActionType.ADD_TARGET_TO_WHITELIST, data: encodeAddTargetToWhitelist(pub() as any, GUARD_DEFS, SET_TEXT, o.resolver) });
  return a;
}

/** The role batch: who may do what with setText. Atomic, so one existence check covers it. */
export function roleActions(agent: Address) {
  const grant = (role: string, selector: `0x${string}`, ...actions: number[]) => ({
    actionType: RoleConfigActionType.ADD_FUNCTION_TO_ROLE,
    data: encodeAddFunctionToRole(pub() as any, RBAC_DEFS, roleHash(role), { functionSelector: selector, grantedActionsBitmap: bit(...actions) }),
  });
  const T = TxAction;
  return [
    // The agent signs its own setText intents, and may file a setText request for review.
    { actionType: RoleConfigActionType.CREATE_ROLE, data: encodeCreateRole(pub() as any, RBAC_DEFS, AGENT_ROLE, 1n) },
    { actionType: RoleConfigActionType.ADD_WALLET, data: encodeAddWallet(pub() as any, RBAC_DEFS, roleHash(AGENT_ROLE), agent) },
    grant(AGENT_ROLE, SET_TEXT, T.SIGN_META_REQUEST_AND_APPROVE, T.EXECUTE_TIME_DELAY_REQUEST),
    grant(AGENT_ROLE, G.REQUEST_AND_APPROVE_EXECUTION_SELECTOR as `0x${string}`, T.SIGN_META_REQUEST_AND_APPROVE),
    grant(AGENT_ROLE, G.EXECUTE_WITH_TIMELOCK_SELECTOR as `0x${string}`, T.EXECUTE_TIME_DELAY_REQUEST),
    // ...and relays its signed intents itself (the relay half must be a separate role).
    { actionType: RoleConfigActionType.CREATE_ROLE, data: encodeCreateRole(pub() as any, RBAC_DEFS, RELAY_ROLE, 1n) },
    { actionType: RoleConfigActionType.ADD_WALLET, data: encodeAddWallet(pub() as any, RBAC_DEFS, roleHash(RELAY_ROLE), agent) },
    grant(RELAY_ROLE, SET_TEXT, T.EXECUTE_META_REQUEST_AND_APPROVE),
    grant(RELAY_ROLE, G.REQUEST_AND_APPROVE_EXECUTION_SELECTOR as `0x${string}`, T.EXECUTE_META_REQUEST_AND_APPROVE),
    // The owner approves a pending setText request by signature; the broadcaster (also the owner) submits it.
    grant('OWNER_ROLE', SET_TEXT, T.SIGN_META_APPROVE),
    grant('BROADCASTER_ROLE', SET_TEXT, T.EXECUTE_META_APPROVE),
  ];
}

/** Run every step that is not done yet. Returns total gas used. */
export async function setup(owner: PrivateKeyAccount, o: Observed, label: string | undefined, log: Log): Promise<bigint> {
  const { account, state } = o;
  let gasUsed = 0n;
  const save = (step: string) => (hash: `0x${string}`) => { state.txs[step] = hash; saveGovern(state); };

  // 1. The account: a clone of the official BasicAccount, minted by the owner for itself.
  if (o.minted) log('account', `skip: ${account} exists${o.isClone ? ' (minted by the official factory)' : ''}`);
  else {
    const f = factory(owner);
    // Sent without the SDK's pre-flight simulation: it simulates with the full 100M gas,
    // and public Sepolia nodes cap eth_call below that. The send itself is not capped.
    const hash = await walletOf(owner).writeContract({ address: MINT.factory, abi: f.abi, functionName: 'cloneBloxDeterministic',
      args: [owner.address, owner.address, owner.address, TIMELOCK, INDEX, SALT], gas: MINT_GAS } as any);
    save('account')(hash);
    const r = await pub().waitForTransactionReceipt({ hash });
    if (r.status !== 'success') throw new Error(`mint reverted: ${txUrl(hash)}`);
    if (f.cloneAddressFromReceipt(r)?.toLowerCase() !== account.toLowerCase()) throw new Error(`mint landed elsewhere than ${account}: ${txUrl(hash)}`);
    gasUsed += r.gasUsed;
    log('account', `${txUrl(hash)}  gas ${r.gasUsed}`);
    if (!(await settled(() => hasCode(account)))) throw new Error(`no code at ${account} yet`);
  }

  // 2. Guard batch (owner signs, owner as broadcaster submits).
  const ga = guardActions(o);
  if (!ga.length) log('policy: setText on the dca resolver', 'skip: registered and whitelisted');
  else {
    const metaTx = await settled(() => signNew(account, owner, {
      handler: G.GUARD_CONFIG_BATCH_META_SELECTOR as `0x${string}`, action: TxAction.SIGN_META_REQUEST_AND_APPROVE, target: account,
      selector: G.GUARD_CONFIG_BATCH_EXECUTE_SELECTOR as `0x${string}`, params: guardConfigBatchExecutionParams(pub() as any, GUARD_DEFS, ga),
      operationType: GUARD_CONTROLLER_OPERATION_TYPES.CONTROLLER_CONFIG_BATCH as `0x${string}`, gasLimit: 0n,
    }));
    const r = await sendChecked('policy: setText on the dca resolver', () => guard(account, owner).guardConfigBatchRequestAndApprove(metaTx, { from: owner.address, gas: SEND.policy }), account, log, save('policy'));
    gasUsed += r.gasUsed;
  }

  // 3. Role batch: the agent's two roles and the owner's approval rights on setText.
  if (o.agentRole) log('roles', `skip: ${AGENT_ROLE} exists`);
  else {
    const metaTx = await settled(() => signNew(account, owner, {
      handler: R.ROLE_CONFIG_BATCH_META_SELECTOR as `0x${string}`, action: TxAction.SIGN_META_REQUEST_AND_APPROVE, target: account,
      selector: R.ROLE_CONFIG_BATCH_EXECUTE_SELECTOR as `0x${string}`, params: roleConfigBatchExecutionParams(pub() as any, RBAC_DEFS, roleActions(o.agent)),
      operationType: RUNTIME_RBAC_OPERATION_TYPES.ROLE_CONFIG_BATCH as `0x${string}`, gasLimit: 0n,
    }));
    const r = await sendChecked('roles', () => rbac(account, owner).roleConfigBatchRequestAndApprove(metaTx, { from: owner.address, gas: SEND.roles }), account, log, save('roles'));
    gasUsed += r.gasUsed;
  }

  // 4. ENS: the account (not the agent key) gets the agent-status setter on the dca resolver.
  const g = await delegate(owner, { label, address: account }, log);
  if (g.grantTx) save('ens grant')(g.grantTx as `0x${string}`);
  gasUsed += g.gasUsed;

  // 5. Gas money for the agent key, from the owner.
  const bal = await pub().getBalance({ address: o.agent });
  if (bal >= AGENT_FUNDS) log('fund agent', `skip: agent has ${bal} wei`);
  else {
    const hash = await wallet(owner).sendTransaction({ to: o.agent, value: AGENT_FUNDS - bal });
    save('fund')(hash);
    const r = await pub().waitForTransactionReceipt({ hash });
    gasUsed += r.gasUsed;
    log('fund agent', `${txUrl(hash)}  ${AGENT_FUNDS - bal} wei for gas`);
  }
  return gasUsed;
}
