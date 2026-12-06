// `myana agent` and `myana money`: the paying agent's account, and Myana's own revenue and costs.
import { decisions } from '../defi/decisions.ts';
import { hashscanTx, mirror, mirrorTxId } from '../hedera/mirror.ts';
import { agentAccount, agentKey, fund, fundCommand } from './agent.ts';
import { money, totals } from './money.ts';

const tty = process.stdout.isTTY;
const dim = (s: string) => (tty ? `\x1b[2m${s}\x1b[0m` : s);
const bold = (s: string) => (tty ? `\x1b[1m${s}\x1b[0m` : s);
const row = (k: string, s: string) => console.log(`${bold(k.padEnd(12))}${s}`);
const hbar = (x: number) => `${Number(x.toFixed(8))} HBAR`;
const today = () => new Date().toISOString().slice(0, 10);

export async function agent(rest: string[], v: { hbar?: string; execute?: boolean }) {
  if (rest[0] === 'fund') {
    const amount = Number(v.hbar ?? 10);
    if (!(amount > 0)) throw new Error('--hbar must be a positive number');
    const from = process.env.HEDERA_ACCOUNT_ID;
    if (!from) throw new Error('set HEDERA_ACCOUNT_ID and HEDERA_PRIVATE_KEY in .env');
    const a = await agentAccount();
    const treasury = await mirror(`/accounts/${from}?transactions=false`);
    row('From', `Myana ${from} · ${hbar(Number(treasury.balance.balance) / 1e8)}`);
    row('To', `agent ${a ? a.accountId : 'no account yet (created by this transfer)'} ${dim(agentKey().address)}${a ? ` · ${hbar(a.balanceHbar)}` : ''}`);
    row('Amount', `${hbar(amount)}: the agent's spending money, set by the human owner`);
    if (!v.execute) return console.log(`\n${bold('Dry run')}: nothing was sent. To send:\n  ${fundCommand(amount)}`);
    const r = await fund(amount);
    row('Sent', `${r.status} ${hashscanTx(mirrorTxId(r.txId))}`);
    return;
  }
  if (rest.length) throw new Error('usage: myana agent [fund --hbar 10 [--execute]]');
  const a = await agentAccount();
  row('Agent', `${agentKey().address} ${dim('(the DCA agent key, same identity as its governed account on Sepolia)')}`);
  if (!a) return row('Account', `none yet on Hedera Testnet. Fund it: ${fundCommand()}`);
  row('Account', `${a.accountId} https://hashscan.io/testnet/account/${a.accountId}`);
  row('Balance', `${hbar(a.balanceHbar)} · ${a.associated ? `${a.sauce ?? 0} SAUCE` : 'SAUCE not associated'}`);
  const fees = money().all().filter(e => e.kind === 'revenue' && e.counterparty === a.accountId && e.at.startsWith(today()));
  const swapped = decisions().all().filter(r => r.status === 'success' && r.account === a.accountId && r.at.startsWith(today())).reduce((s, r) => s + r.decision.amountHbar, 0);
  row('Today', `${hbar(swapped)} swapped · ${hbar(fees.reduce((s, e) => s + e.amountHbar, 0))} in fees to Myana (${fees.length} paid call${fees.length === 1 ? '' : 's'}) · gas not counted`);
}

export function showMoney(v: { json?: boolean }) {
  const rows = money().all();
  if (v.json) return console.log(JSON.stringify({ entries: rows, ...totals(rows) }, null, 2));
  if (!rows.length) return console.log('No money yet. Paid calls through `myana serve` and `myana defi --execute` add revenue; anchoring adds costs.');
  for (const e of rows) {
    const amount = `${e.kind === 'revenue' ? '+' : '-'}${e.amountHbar.toFixed(8)}`;
    console.log(`${e.at.slice(0, 19)}  ${e.kind.padEnd(10)}  ${amount.padStart(12)}  ${e.what.slice(0, 48).padEnd(48)}  ${e.anchor ? `hcs #${e.anchor.sequence}` : 'local'.padEnd(7)}  ${dim(hashscanTx(e.tx))}`);
  }
  const t = totals(rows);
  console.log(`\n${bold('Revenue')} ${hbar(t.revenueHbar)}   ${bold('Costs')} ${hbar(t.costHbar)}   ${bold('Refunds due')} ${hbar(t.refundDueHbar)}   ${bold('Net')} ${hbar(t.netHbar)}`);
  console.log(dim(`Revenue: what buyers paid Myana (provider price + fee). Costs: x402 payments to providers and HCS message fees. Refunds due: paid calls that failed, owed back, not sent automatically. Ledger: ${money().file}`));
}
