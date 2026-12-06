// `myana ens delegate`: let a second key set ONE text record on ONE name, and show the
// resolver enforcing it. The grant covers every name its resolver serves, which is why
// the delegated name (dca.<label>.eth) has a resolver of its own.
import { BaseError, ContractFunctionRevertedError, encodeFunctionData, keccak256, stringToHex, type Address } from 'viem';
import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import { abi, dnsName, layout, pub, settled, txUrl, wallet } from './chain.ts';
import { loadFleet } from './fleet.ts';
import { delegateKey, loadState, saveState } from './state.ts';
import { GAS } from './steps.ts';
import type { Log } from './setup.ts';

export const SETTER_ROLE = 1n << 4n;  // ROLE_SET_TEXT in PermissionedResolver

export type Verdict = { tx?: string; ok: boolean; line: string };
export type DelegateResult = { address: Address; gasUsed: bigint; grantTx?: string; allowed?: Verdict; rejected?: Verdict };

/** The resolver resource for a text key: grants are per key, across every name of the resolver. */
export const textResource = (key: string) => BigInt(keccak256(stringToHex(key)));

export async function delegate(owner: PrivateKeyAccount, opts: { label?: string; address?: Address }, log: Log): Promise<DelegateResult> {
  const fleet = loadFleet(opts.label);
  const agent = fleet.agents.find(a => a.ownResolver && a.delegateKey);
  if (!agent) throw new Error('fleet.json has no agent with ownResolver and delegateKey');
  const key = agent.delegateKey!;
  const name = `${agent.label}.${fleet.label}.eth`;
  const L = await layout(owner.address, fleet.label);
  if (!(await pub().getCode({ address: L.ownResolver }))) throw new Error(`${name} has no resolver yet; run: myana ens setup --execute`);
  const state = loadState(fleet.label, owner.address);
  let gasUsed = 0n;
  const sendFrom = async (acct: PrivateKeyAccount, step: string, p: { address: Address; functionName: string; args: unknown[] }) => {
    const { request } = await settled(() => pub().simulateContract({ abi, ...p, account: acct } as any));
    const hash = await wallet(acct).writeContract(request as any);
    const r = await pub().waitForTransactionReceipt({ hash });
    gasUsed += r.gasUsed;
    if (r.status !== 'success') throw new Error(`${step} reverted: ${txUrl(hash)}`);
    log(step, `${txUrl(hash)}  gas ${r.gasUsed}`);
    return hash;
  };

  // Who gets the right: an existing address, or a throwaway key made once and kept in a 600 file.
  let target: Address, delegateAccount: PrivateKeyAccount | undefined;
  if (opts.address) target = opts.address;
  else {
    const k = delegateKey();
    delegateAccount = privateKeyToAccount(k.key);
    target = delegateAccount.address;
    log('delegate key', `${k.created ? 'created' : 'reused'} ${target} (key in the delegate file, not printed)`);
  }

  // Grant only the setter for this one key, on this one resolver.
  let grantTx: string | undefined;
  const has = await pub().readContract({ address: L.ownResolver, abi, functionName: 'hasRoles', args: [textResource(key), SETTER_ROLE, target] });
  if (has) log('grant', `skip: ${target} can already set ${key} on ${name}`);
  else {
    const setter = encodeFunctionData({ abi, functionName: 'setText', args: ['0x', key, ''] });  // only the selector and key matter
    grantTx = await sendFrom(owner, `grant ${key}`, { address: L.ownResolver, functionName: 'grantSetterRoles', args: [setter, target] });
    state.delegate = { address: target, grantTx }; saveState(state);
  }
  if (!delegateAccount) return { address: target, gasUsed, grantTx };

  // Gas money for the demonstration, from the owner.
  const need = 2_000_000_000_000_000n;  // 0.002 Sepolia ETH: real gas use is several times the fork's
  const bal = await pub().getBalance({ address: target });
  if (bal >= need) log('fund', `skip: delegate has ${bal} wei`);
  else {
    const hash = await wallet(owner).sendTransaction({ to: target, value: need - bal });
    const r = await pub().waitForTransactionReceipt({ hash });
    gasUsed += r.gasUsed;
    log('fund', `${txUrl(hash)}  ${need - bal} wei for gas`);
  }

  // (1) Allowed: the key it was granted.
  const allowedTx = await sendFrom(delegateAccount, `delegate sets ${key}`, { address: L.ownResolver, functionName: 'setText', args: [dnsName(name), key, 'working'] });
  const allowed: Verdict = { tx: allowedTx, ok: true, line: `allowed: the delegate set ${key} = "working" on ${name}` };

  // (2) Rejected: a key it was not granted. Sent for real with a fixed gas limit so the revert is on chain.
  const forbidden = { address: L.ownResolver, abi, functionName: 'setText', args: [dnsName(name), 'agent-context', 'changed by the delegate'] } as const;
  const hash = await wallet(delegateAccount).writeContract({ ...forbidden, gas: 500_000n } as any)  // enough that it fails on the role check, not on gas;
  const r = await pub().waitForTransactionReceipt({ hash });
  gasUsed += r.gasUsed;
  let reason = 'no reason decoded';
  try { await pub().simulateContract({ ...forbidden, account: delegateAccount } as any); reason = 'simulation succeeded'; }
  catch (e) {
    const rev = e instanceof BaseError ? e.walk(x => x instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null : null;
    if (rev?.data?.errorName) reason = `${rev.data.errorName}(${(rev.data.args ?? []).map(String).join(', ')})`;
  }
  const blocked = r.status === 'reverted' && reason.startsWith('EACUnauthorizedAccountRoles');
  log('delegate sets agent-context', `${txUrl(hash)}  ${r.status}  gas ${r.gasUsed}`);
  const rejected: Verdict = { tx: hash, ok: blocked, line: blocked
    ? `rejected as expected: agent-context is not the delegate's to set (${reason})`
    : `UNEXPECTED: status ${r.status}, ${reason}` };
  return { address: target, gasUsed, allowed, rejected };
}
