// `myana govern`: a Bloxchain governed account the DCA agent acts through. A dry run unless --execute.
import sdkPkg from '@bloxchain/sdk/package.json' with { type: 'json' };
import contractsPkg from '@bloxchain/contracts/package.json' with { type: 'json' };
import { existsSync } from 'node:fs';
import { formatEther, type Address } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { ownerAccount, txUrl } from '../ens/chain.ts';
import { rpcUrl } from '../ens/resolve.ts';
import { delegateFile, delegateKey } from '../ens/state.ts';
import { AGENT_ROLE, CATALOG, GUARD_DEFS, MINT, MINT_GAS, RBAC_DEFS, RELAY_ROLE, SET_TEXT, guard, roleHash } from './chain.ts';
import { SEND as DEMO_SEND, VALUES, demo, record } from './demo.ts';
import { AGENT_FUNDS, FORK_GAS, KEY, REAL_FACTOR, REAL_MINT_GAS, observe, setup, type Observed } from './setup.ts';
import { governFile, loadGovern } from './state.ts';

type Flags = { label?: string; execute?: boolean };

const tty = process.stdout.isTTY;
const dim = (s: string) => (tty ? `\x1b[2m${s}\x1b[0m` : s);
const bold = (s: string) => (tty ? `\x1b[1m${s}\x1b[0m` : s);
const row = (k: string, s: string) => console.log(`${bold(k.padEnd(12))}${s}`);
const more = (s: string) => console.log(`${' '.repeat(12)}${s}`);
const step = (name: string, detail: string) => console.log(`  ${name.padEnd(36)} ${detail}`);
const labelFlag = (v: Flags) => (v.label ? ` --label ${v.label}` : '');
const eth = (wei: bigint) => `${Number(formatEther(wei)).toPrecision(3)} ETH`;
const gas = (g: bigint) => g.toLocaleString('en-US');

/** The agent key's address, without creating the key file in a read-only command. */
function agentAddress(): Address | undefined {
  return existsSync(delegateFile()) ? privateKeyToAccount(delegateKey().key).address : undefined;
}

function printPlan(o: Observed, agentKnown: boolean) {
  const done = (b: boolean, what: string) => (b ? dim('done') : what);
  row('Network', `Ethereum Sepolia (testnet) ${dim(`via ${new URL(rpcUrl()).host}`)}`);
  row('Bloxchain', `@bloxchain/sdk ${sdkPkg.version} · @bloxchain/contracts ${contractsPkg.version} · official catalogue ${CATALOG}`);
  row('Factory', `${MINT.factory}  BasicFactory (official)`);
  more(`${MINT.implementation}  BasicAccount template`);
  more(dim(`definitions: RuntimeRBAC ${RBAC_DEFS} · GuardController ${GUARD_DEFS}`));
  row('Account', `${o.account}  ${o.minted ? (o.isClone ? 'exists, minted by the official factory' : 'EXISTS but not from the official factory') : 'to mint (address fixed by owner, index and salt)'}`);
  row('Roles', `owner, broadcaster, recovery: ${o.owner} (the human)`);
  more(`${AGENT_ROLE} + ${RELAY_ROLE}: ${agentKnown ? o.agent : 'a throwaway agent key, created by setup'}`);
  row('Policy', `the agent may make the account call only setText on ${o.name}'s resolver ${o.resolver}`);
  more(dim(`${KEY} on that resolver is granted to the account, not to the agent key`));
  console.log('');
  step('1 mint the account', done(o.minted, `owner -> BasicFactory.cloneBloxDeterministic (gas limit ${gas(MINT_GAS)})`));
  step('2 policy', done(o.registered && o.whitelisted, 'owner signs, owner broadcasts a guard batch: register setText, whitelist the dca resolver'));
  step('3 roles', done(o.agentRole, `owner signs, owner broadcasts a role batch: the agent's two roles, owner approval rights`));
  step('4 ENS right for the account', done(o.ensGrant, `owner -> resolver.grantSetterRoles(${KEY}, account)`));
  const agentEth = agentKnown ? o.eth.agent : 0n;
  step('5 agent gas money', agentEth >= AGENT_FUNDS ? dim('done') : `owner -> agent ${eth(AGENT_FUNDS - agentEth)}`);
  console.log('');
  const F = FORK_GAS;
  const setupFork = (o.minted ? 0n : F.mint) + (o.registered && o.whitelisted ? 0n : F.policy) + (o.agentRole ? 0n : F.roles) + (o.ensGrant ? 0n : F.grant) + (agentEth >= AGENT_FUNDS ? 0n : F.fund);
  const setupReal = (o.minted ? 0n : REAL_MINT_GAS) + (setupFork - (o.minted ? 0n : F.mint)) * REAL_FACTOR;
  const demoOwner = F.approve * REAL_FACTOR, demoAgent = (F.request + F.allowed + F.rejected) * REAL_FACTOR;
  row('Gas', `setup: ${gas(setupFork)} on a fork, about ${gas(setupReal)} on Sepolia (~${eth(setupReal * o.feePerGas)} at ${formatEther(o.feePerGas, 'gwei')} gwei)`);
  if (!o.minted) more(dim(`the mint is ${gas(REAL_MINT_GAS)} of it (official catalogue figure for Sepolia; ${gas(F.mint)} on a fork)`));
  more(`demo: about ${gas(demoAgent)} paid by the agent, ${gas(demoOwner)} by the owner (~${eth((demoAgent + demoOwner) * o.feePerGas)})`);
  row('Balances', `owner ${eth(o.eth.owner)} · agent ${agentKnown ? eth(agentEth) : 'no key yet'}`);
  const agentNeeds = Object.values(DEMO_SEND).reduce((a, b) => (a > b ? a : b)) * o.feePerGas;
  if (agentKnown && agentEth < agentNeeds) more(bold(`the agent's largest gas limit needs ${eth(agentNeeds)} at this fee`));
  row('Progress', dim(governFile()));
}

async function show(v: Flags) {
  const owner = ownerAccount().address;
  const agent = agentAddress() ?? owner;
  const o = await observe(owner, agent, v.label);
  row('Account', `${o.account}  ${o.minted ? (o.isClone ? 'minted by the official BasicFactory' : 'not from the official factory') : 'not minted yet (run: myana govern setup --execute)'}`);
  if (o.minted) {
    const g = guard(o.account, undefined, owner);
    const [own, bc, rec] = await Promise.all([g.owner(), g.getBroadcasters(), g.getRecovery()]);
    row('Roles', `owner ${own} · broadcaster ${bc.join(', ')} · recovery ${rec}`);
    for (const r of [AGENT_ROLE, RELAY_ROLE]) {
      const w = o.agentRole ? await g.getAuthorizedWallets(roleHash(r)).catch(() => []) : [];
      more(`${r.padEnd(18)} ${w.join(', ') || dim('not created')}`);
    }
    const targets = o.registered ? await g.getFunctionWhitelistTargets(SET_TEXT) : [];
    row('Policy', `setText (${SET_TEXT}) on ${targets.join(', ') || dim('nothing yet')}`);
  }
  row('ENS', `${o.name}  ${KEY} = ${(await record(o.name)) || dim('(empty)')}  ${o.ensGrant ? dim('the account may set it') : dim('account not granted yet')}`);
  const s = loadGovern(owner, o.account, agent);
  if (Object.keys(s.txs).length) row('Txs', dim(governFile()));
  for (const [k, h] of Object.entries(s.txs)) step(k, txUrl(h));
}

export async function govern(rest: string[], v: Flags) {
  const sub = rest[0] ?? 'plan';
  if (!['plan', 'setup', 'demo', 'show'].includes(sub)) throw new Error('usage: myana govern [plan|setup|demo|show] [--label L] [--execute]');
  if (sub === 'show') return show(v);
  const owner = ownerAccount();
  const known = agentAddress();
  console.log(dim('Reading Sepolia…\n'));
  const o = await observe(owner.address, known ?? owner.address, v.label);

  if (sub === 'plan' || (sub === 'setup' && !v.execute)) {
    printPlan(o, Boolean(known));
    console.log(`\n${bold('Dry run')}: nothing was sent. To execute:\n  ./bin/myana govern setup${labelFlag(v)} --execute`);
    return;
  }

  if (sub === 'demo' && !v.execute) {
    console.log(`Would send, through the governed account ${o.account}:`);
    console.log(`  1 the agent requests ${KEY} = "${VALUES.reviewed}", the owner approves it by signature`);
    console.log(`  2 the agent sets ${KEY} = "${VALUES.allowed}" on ${o.name} (inside its policy)`);
    console.log(`  3 the agent tries the same call on the parent name's resolver (outside it): the account must revert`);
    console.log(`\n${bold('Dry run')}: nothing was sent. To execute:\n  ./bin/myana govern demo${labelFlag(v)} --execute`);
    return;
  }

  const agent = privateKeyToAccount(delegateKey().key);
  if (sub === 'setup') {
    if (o.eth.owner === 0n) throw new Error(`owner ${o.owner} has no Sepolia ETH`);
    if (!known) step('agent key', `created ${agent.address} (key in ${delegateFile()}, not printed)`);
    const fresh = known ? o : await observe(owner.address, agent.address, v.label);
    console.log(`Setting up the governed account ${o.account} on Sepolia as ${o.owner}\n`);
    const used = await setup(owner, fresh, v.label, step);
    console.log(`\n${bold('Done')}: ${used} gas used. Check with: ./bin/myana govern show${labelFlag(v)}`);
    return;
  }

  // demo
  if (!(o.minted && o.registered && o.whitelisted && o.agentRole && o.ensGrant)) throw new Error('the account is not set up yet; run: myana govern setup --execute');
  console.log(`The agent ${agent.address} acts through ${o.account}\n`);
  const res = await demo(owner, agent, o, step);
  console.log('');
  row('Reviewed', `${res.reviewed.line}\n            ${txUrl(res.reviewed.tx!)}`);
  row('Allowed', `${res.allowed.line}\n            ${txUrl(res.allowed.tx!)}`);
  row('Rejected', `${res.rejected.line}\n            ${txUrl(res.rejected.tx!)}`);
  row('Gas', `${res.gasUsed} used`);
  if (![res.reviewed, res.allowed, res.rejected].every(x => x.ok)) process.exitCode = 1;
}
