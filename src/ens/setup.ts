// `myana ens plan` and `myana ens setup`: register <label>.eth on Sepolia ENSv2, give it a
// subname registry and resolvers, create the fleet's subnames and write their records.
// Everything is read from chain first, so a rerun skips what is already done.
import { randomBytes } from 'node:crypto';
import { encodeFunctionData, toHex, zeroAddress, type Address, type Hex } from 'viem';
import type { PrivateKeyAccount } from 'viem/accounts';
import { appendToFile } from './catalogue.ts';
import {
  ALL_ROLES, ETH_REGISTRAR, ETH_REGISTRY, FACTORY, MOCK_USDC, NO_REFERRER, RESOLVER_IMPL, SUBNAME_ROLES, USER_REGISTRY_IMPL, YEAR,
  abi, dnsName, labelId, layout, pub, registryInitAbi, registrySalt, resolverSalt, txUrl, wallet, type Layout, settled } from './chain.ts';
import { loadFleet, wanted, type Fleet, type Want } from './fleet.ts';
import { resolveName } from './resolve.ts';
import { loadState, saveState, type EnsState } from './state.ts';
import { GAS, payment, recordsGas, recordsToWrite, registrationStep, type Registration } from './steps.ts';

export type Observed = {
  fleet: Fleet; owner: Address; layout: Layout; chainId: number;
  available: boolean; owned: boolean; price: bigint; minAge: bigint; maxAge: bigint;
  eth: bigint; usdc: bigint; allowance: bigint; feePerGas: bigint;
  code: { main: boolean; own: boolean; sub: boolean };
  subnames: Record<string, boolean>;
  want: Want[];
  have: Record<string, Record<string, string>>;
  committedAt: bigint; now: bigint; registration: Registration;
  state: EnsState;
};

const read = (address: Address, functionName: string, args: unknown[] = []) =>
  pub().readContract({ address, abi, functionName, args } as any) as Promise<any>;
const hasCode = async (address: Address) => Boolean(await pub().getCode({ address }));

async function ownerOf(registry: Address, label: string): Promise<string> {
  try { return await read(registry, 'ownerOf', [await read(registry, 'getTokenId', [labelId(label)])]); } catch { return zeroAddress; }
}

/** Everything setup needs to decide, read live. No transaction. */
export async function observe(owner: Address, label?: string): Promise<Observed> {
  const fleet = loadFleet(label);
  const L = await layout(owner, fleet.label);
  const state = loadState(fleet.label, owner);
  const [chainId, available, [base, premium], minAge, maxAge, eth, usdc, allowance, fees, block, want] = await Promise.all([
    pub().getChainId(),
    read(ETH_REGISTRAR, 'isAvailable', [fleet.label]),
    // Reverts once the name is taken; there is nothing to pay then.
    read(ETH_REGISTRAR, 'getRegisterPrice', [fleet.label, YEAR, MOCK_USDC]).catch(() => [0n, 0n]),
    read(ETH_REGISTRAR, 'MIN_COMMITMENT_AGE'),
    read(ETH_REGISTRAR, 'MAX_COMMITMENT_AGE').catch(() => 86_400n),
    pub().getBalance({ address: owner }),
    read(MOCK_USDC, 'balanceOf', [owner]),
    read(MOCK_USDC, 'allowance', [owner, ETH_REGISTRAR]),
    pub().estimateFeesPerGas(),
    pub().getBlock(),
    wanted(fleet),
  ]);
  if (chainId !== 11155111) throw new Error(`RPC is chain ${chainId}, not Sepolia (11155111)`);
  const owned = (await ownerOf(ETH_REGISTRY, fleet.label)).toLowerCase() === owner.toLowerCase();
  const [main, own, sub] = await Promise.all([hasCode(L.mainResolver), hasCode(L.ownResolver), hasCode(L.subRegistry)]);
  const subnames: Record<string, boolean> = {};
  for (const a of fleet.agents) subnames[a.label] = sub && (await ownerOf(L.subRegistry, a.label)).toLowerCase() === owner.toLowerCase();
  const have: Record<string, Record<string, string>> = {};
  for (const w of want) have[w.name] = (await resolveName(w.name, Object.keys(w.records)))?.texts ?? {};
  const committedAt: bigint = state.commitment ? await read(ETH_REGISTRAR, 'commitmentAt', [state.commitment]) : 0n;
  const registration = registrationStep({ owned, available, committedAt, now: block.timestamp, minAge, maxAge });
  return {
    fleet, owner, layout: L, chainId, available, owned, price: base + premium, minAge, maxAge,
    eth, usdc, allowance, feePerGas: fees.maxFeePerGas ?? (await pub().getGasPrice()),
    code: { main, own, sub }, subnames, want, have, committedAt, now: block.timestamp, registration, state,
  };
}

/** Gas the remaining steps should take (rough; per-step figures were measured on a fork). */
export function estimateGas(o: Observed): bigint {
  let g = 0n;
  if (o.registration !== 'owned') {
    if (o.registration === 'commit') g += GAS.commit;
    const pay = payment({ balance: o.usdc, allowance: o.allowance, price: o.price });
    if (pay.mint) g += GAS.mint;
    if (pay.approve) g += GAS.approve;
    g += GAS.register;
  }
  if (!o.code.main) g += GAS.resolver;
  if (!o.code.own) g += GAS.resolver;
  if (!o.code.sub) g += GAS.subregistry;
  g += GAS.subname * BigInt(Object.values(o.subnames).filter(x => !x).length);
  for (const group of [false, true]) g += recordsGas(o.want.filter(w => w.own === group).flatMap(w => recordsToWrite(w.records, o.have[w.name], w.initialOnly)));
  return g;
}

export type Log = (step: string, detail: string) => void;

/** Run every step that is not done yet. Returns total gas used. */
export async function setup(account: PrivateKeyAccount, o: Observed, log: Log): Promise<bigint> {
  const w = wallet(account);
  const { fleet, layout: L, state } = o;
  const owner = account.address;
  let gasUsed = 0n;
  state.addresses = { mainResolver: L.mainResolver, ownResolver: L.ownResolver, subRegistry: L.subRegistry };
  const send = async (step: string, p: { address: Address; abi?: any; functionName: string; args: unknown[] }, shown = step) => {
    const { request } = await settled(() => pub().simulateContract({ abi, ...p, account } as any));  // fail before paying gas
    const hash = await w.writeContract(request as any);
    state.txs[step] = hash; saveState(state);
    const r = await pub().waitForTransactionReceipt({ hash });
    if (r.status !== 'success') throw new Error(`${step} reverted: ${txUrl(hash)}`);
    gasUsed += r.gasUsed;
    log(shown, `${txUrl(hash)}  gas ${r.gasUsed}`);
    return r;
  };

  // 1. Commit (the resolver and subregistry addresses are predicted, and deployed during the wait).
  let reg = o.registration;
  if (reg === 'taken') throw new Error(`${L.parent} is registered to someone else`);
  if (reg === 'owned') log('register', `skip: ${L.parent} is already ours`);
  if (reg === 'commit') {
    state.secret = toHex(randomBytes(32));
    state.commitment = await read(ETH_REGISTRAR, 'makeCommitment', [fleet.label, owner, state.secret, L.subRegistry, L.mainResolver, YEAR, NO_REFERRER]);
    saveState(state);  // before sending: a crash after this can still reveal
    await send('commit', { address: ETH_REGISTRAR, functionName: 'commit', args: [state.commitment] });
  } else if (reg !== 'owned') log('commit', `skip: commitment from an earlier run is on chain`);

  // 2. Fee in MockUSDC.
  if (reg !== 'owned') {
    const pay = payment({ balance: o.usdc, allowance: o.allowance, price: o.price });
    if (pay.mint) await send('mint', { address: MOCK_USDC, functionName: 'mint', args: [owner, pay.mint] });
    else log('mint', 'skip: enough MockUSDC');
    if (pay.approve) await send('approve', { address: MOCK_USDC, functionName: 'approve', args: [ETH_REGISTRAR, o.price] });
    else log('approve', 'skip: allowance covers the fee');
  }

  // 3. Resolvers and the subname registry, each a proxy from the VerifiableFactory.
  const resolverInit = encodeFunctionData({ abi, functionName: 'initialize', args: [[{ account: owner, roleBitmap: ALL_ROLES }], []] });
  for (const [step, addr, version] of [['resolver (parent and listings)', L.mainResolver, 0n], ['resolver (dca, own)', L.ownResolver, 1n]] as const) {
    if (await hasCode(addr)) log(step, `skip: deployed at ${addr}`);
    else await send(step, { address: FACTORY, functionName: 'deployProxy', args: [RESOLVER_IMPL, resolverSalt(owner, L.parent, version), resolverInit] });
  }
  if (await hasCode(L.subRegistry)) log('subregistry', `skip: deployed at ${L.subRegistry}`);
  else await send('subregistry', { address: FACTORY, functionName: 'deployProxy', args: [USER_REGISTRY_IMPL, registrySalt(L.parent),
    encodeFunctionData({ abi: registryInitAbi, functionName: 'initialize', args: [[{ account: owner, roleBitmap: ALL_ROLES }]] })] });
  for (const a of [L.mainResolver, L.ownResolver, L.subRegistry]) if (!(await settled(() => hasCode(a)))) throw new Error(`no contract at predicted address ${a}`);

  // 4. Register once a mined block is past the commitment age (register() checks block time, not wall time).
  if (reg === 'commit' || reg === 'wait' || reg === 'register') {
    const committedAt: bigint = await read(ETH_REGISTRAR, 'commitmentAt', [state.commitment]);
    let said = false;
    while ((await pub().getBlock()).timestamp < committedAt + o.minAge + 1n) {
      if (!said) { log('wait', `commitment needs ${o.minAge}s on chain before the reveal`); said = true; }
      await new Promise(r => setTimeout(r, 6000));
    }
    await send('register', { address: ETH_REGISTRAR, functionName: 'register', args: [fleet.label, owner, state.secret, L.subRegistry, L.mainResolver, YEAR, MOCK_USDC, NO_REFERRER] });
  }

  // 5. Subnames, tokens in the parent's own registry, expiring with the parent.
  const expiry: bigint = await read(ETH_REGISTRY, 'getExpiry', [labelId(fleet.label)]);
  for (const a of fleet.agents) {
    if ((await ownerOf(L.subRegistry, a.label)).toLowerCase() === owner.toLowerCase()) { log(`subname ${a.label}`, 'skip: exists'); continue; }
    await send(`subname ${a.label}`, { address: L.subRegistry, functionName: 'register', args: [a.label, owner, zeroAddress, a.ownResolver ? L.ownResolver : L.mainResolver, SUBNAME_ROLES, expiry] });
  }

  // 6. Records: one multicall per resolver, only values that differ from what is on chain.
  for (const [own, resolver] of [[false, L.mainResolver], [true, L.ownResolver]] as const) {
    const calls: Hex[] = [];
    const names: string[] = [];
    for (const want of o.want.filter(x => x.own === own)) {
      const diff = recordsToWrite(want.records, o.have[want.name], want.initialOnly);
      if (diff.length) names.push(`${want.name} (${diff.length})`);
      for (const [k, v] of diff) calls.push(encodeFunctionData({ abi, functionName: 'setText', args: [dnsName(want.name), k, v] }));
    }
    const step = `records ${own ? 'own resolver' : 'main resolver'}`;
    if (!calls.length) log(step, 'skip: all records already equal');
    else await send(step, { address: resolver, functionName: 'multicall', args: [calls] }, `${step}: ${names.join(', ')}`);
  }

  // 7. The fleet becomes discoverable through the ens source.
  const added = appendToFile(o.want.filter(x => x.label).map(x => ({ name: x.name, note: x.records['agent-context']?.startsWith('Listed by Myana') ? 'listed by Myana' : 'Myana fleet' })));
  log('catalogue', added ? `added ${added} names` : 'skip: names already listed');
  return gasUsed;
}
