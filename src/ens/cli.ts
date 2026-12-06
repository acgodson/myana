// `myana ens`: publish Myana's agent fleet under one ENS name on Sepolia. A dry run unless --execute.
import { formatEther, formatUnits, type Address } from 'viem';
import { ownerAccount, txUrl } from './chain.ts';
import { delegate } from './delegate.ts';
import { loadFleet, wanted } from './fleet.ts';
import { BASE_KEYS } from './records.ts';
import { resolveName, rpcUrl } from './resolve.ts';
import { estimateGas, observe, setup, type Observed } from './setup.ts';
import { delegateFile, stateFile } from './state.ts';
import { GAS, payment, recordsToWrite } from './steps.ts';

type Flags = { label?: string; address?: string; execute?: boolean; json?: boolean };

const tty = process.stdout.isTTY;
const dim = (s: string) => (tty ? `\x1b[2m${s}\x1b[0m` : s);
const bold = (s: string) => (tty ? `\x1b[1m${s}\x1b[0m` : s);
const row = (k: string, s: string) => console.log(`${bold(k.padEnd(12))}${s}`);
const clip = (s: string, n = 90) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const usdc = (x: bigint) => `${formatUnits(x, 6)} MockUSDC`;
const step = (name: string, detail: string) => console.log(`  ${name.padEnd(34)} ${detail}`);
const labelFlag = (v: Flags) => (v.label ? ` --label ${v.label}` : '');

function printPlan(o: Observed, v: Flags) {
  const L = o.layout;
  const host = new URL(rpcUrl()).host;
  row('Network', `Ethereum Sepolia (testnet) ${dim(`via ${host}`)}`);
  row('Name', `${L.parent}  ${o.owned ? 'already ours' : o.available ? 'available' : 'TAKEN by someone else'}  ${dim(`1 year: ${usdc(o.price)}`)}`);
  row('Owner', `${o.owner}  ${formatEther(o.eth)} ETH · ${usdc(o.usdc)}`);
  row('Contracts', `resolver ${L.mainResolver} ${o.code.main ? '(deployed)' : '(to deploy)'}`);
  console.log(`            dca resolver ${L.ownResolver} ${o.code.own ? '(deployed)' : '(to deploy)'} ${dim('its own, so a delegated key reaches only this name')}`);
  console.log(`            subname registry ${L.subRegistry} ${o.code.sub ? '(deployed)' : '(to deploy)'}`);
  if (o.registration !== 'owned') {
    const p = payment({ balance: o.usdc, allowance: o.allowance, price: o.price });
    row('Register', `${o.registration === 'commit' ? 'commit, wait ' + o.minAge + 's, register' : o.registration === 'wait' ? 'committed earlier; wait, then register' : 'committed earlier; register'}${p.mint ? `; mint ${usdc(p.mint)}` : ''}${p.approve ? '; approve the fee' : ''}`);
  }
  console.log('');
  for (const w of o.want) {
    const diff = new Set(recordsToWrite(w.records, o.have[w.name], w.initialOnly).map(([k]) => k));
    const sub = w.label ? (o.subnames[w.label] ? 'exists' : 'to create') : '';
    console.log(`${bold(w.name)} ${dim([sub, w.own ? 'own resolver' : 'shared resolver'].filter(Boolean).join(' · '))}`);
    for (const [k, val] of Object.entries(w.records)) {
      const live = o.have[w.name]?.[k];
      if (!diff.has(k) && live && live !== val) console.log(`  kept  ${k.padEnd(22)} ${clip(live)} ${dim('(the delegate keeps this one up to date)')}`);
      else console.log(`  ${diff.has(k) ? 'write' : 'same '} ${k.padEnd(22)} ${clip(val)}`);
    }
  }
  const gas = estimateGas(o);
  const delegateGas = GAS.grant + GAS.fund + GAS.delegateSet + GAS.rejected;
  console.log('');
  row('Gas', `about ${gas.toLocaleString('en-US')} for setup (~${formatEther(gas * o.feePerGas)} ETH at ${formatEther(o.feePerGas, 'gwei')} gwei)`);
  console.log(`            about ${delegateGas.toLocaleString('en-US')} more for delegate (~${formatEther(delegateGas * o.feePerGas)} ETH), plus the delegate's gas money`);
  if (o.eth < (gas + delegateGas) * o.feePerGas) console.log(`            ${bold('owner needs Sepolia ETH')}: send some to ${o.owner}`);
  row('Progress', dim(stateFile()));
}

async function show(name: string | undefined, v: Flags) {
  const keys = [...BASE_KEYS, 'agent-status'];
  const names = name ? [name] : (await wanted(loadFleet(v.label))).map(w => w.name);
  for (const n of names) {
    const r = await resolveName(n, keys);
    console.log(bold(n));
    if (!r) { console.log(dim('  no records (not registered, or nothing set)')); continue; }
    if (r.address) console.log(`  ${'address'.padEnd(22)} ${r.address}`);
    for (const k of keys) if (r.texts[k]) console.log(`  ${k.padEnd(22)} ${clip(r.texts[k], 110)}`);
  }
}

export async function ens(rest: string[], v: Flags) {
  const sub = rest[0] ?? 'plan';
  if (sub === 'show') return show(rest[1], v);
  if (!['plan', 'setup', 'delegate'].includes(sub)) throw new Error('usage: myana ens [plan|setup|delegate|show] [--label L] [--execute]');
  const owner = ownerAccount();

  if (sub === 'delegate') {
    if (v.address && !/^0x[0-9a-fA-F]{40}$/.test(v.address)) throw new Error('--address must be a 0x address');
    if (!v.execute) {
      const f = loadFleet(v.label);
      const a = f.agents.find(x => x.delegateKey)!;
      console.log(`Would grant ${v.address ?? 'a new throwaway delegate key'} the right to set only ${a.delegateKey} on ${a.label}.${f.label}.eth,`);
      if (!v.address) console.log(`fund it with a little Sepolia ETH, then send one allowed and one forbidden write from it.`);
      console.log(`\n${bold('Dry run')}: nothing was sent. To execute:\n  ./bin/myana ens delegate${labelFlag(v)}${v.address ? ` --address ${v.address}` : ''} --execute`);
      return;
    }
    const res = await delegate(owner, { label: v.label, address: v.address as Address | undefined }, step);
    console.log('');
    if (res.allowed) row('Allowed', `${res.allowed.line}\n            ${txUrl(res.allowed.tx!)}`);
    if (res.rejected) row('Rejected', `${res.rejected.line}\n            ${txUrl(res.rejected.tx!)}`);
    if (!v.address) console.log(dim(`delegate key file: ${delegateFile()} (mode 600)`));
    row('Gas', `${res.gasUsed} used`);
    if (res.rejected && !res.rejected.ok) process.exitCode = 1;
    return;
  }

  console.log(dim('Reading ENS on Sepolia…\n'));
  const o = await observe(owner.address, v.label);
  if (sub === 'plan' || !v.execute) {
    printPlan(o, v);
    console.log(`\n${bold('Dry run')}: nothing was sent. To execute:\n  ./bin/myana ens setup${labelFlag(v)} --execute`);
    return;
  }
  if (o.eth === 0n) throw new Error(`owner ${o.owner} has no Sepolia ETH; fund it first (see: myana ens plan)`);
  console.log(`Setting up ${o.layout.parent} on Sepolia as ${o.owner}\n`);
  const gas = await setup(owner, o, step);
  console.log(`\n${bold('Done')}: ${gas} gas used. Check with: ./bin/myana ens show${labelFlag(v)}`);
}
