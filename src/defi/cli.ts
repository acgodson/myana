// `myana defi`: print the plan, and execute it only when asked.
import { DEFAULT_LIMITS, type Limits } from './decide.ts';
import { decisions } from './decisions.ts';
import { cannotPay, execute, logSkip, plan, type Plan } from './agent.ts';
import { feeHbar } from '../pay/quote.ts';
import { PRICE_TASK } from './price.ts';
import { RISK_TASK } from './risk.ts';
import { ORACLE, PAIR, txUrl } from './saucerswap.ts';

type Flags = { base?: string; max?: string; daily?: string; 'auto-limit'?: string; execute?: boolean; approve?: boolean; json?: boolean };

const tty = process.stdout.isTTY;
const dim = (s: string) => (tty ? `\x1b[2m${s}\x1b[0m` : s);
const bold = (s: string) => (tty ? `\x1b[1m${s}\x1b[0m` : s);
const row = (k: string, s: string) => console.log(`${bold(k.padEnd(12))}${s}`);
const n = (x: number, d = 4) => Number(x.toFixed(d)).toLocaleString('en-US', { maximumFractionDigits: d });
const signed = (x: number) => `${x >= 0 ? '+' : ''}${n(x, 2)}%`;

function limitsFrom(v: Flags): Limits {
  const num = (s: string | undefined, d: number, name: string) => {
    if (s === undefined) return d;
    const x = Number(s);
    if (!(x > 0)) throw new Error(`--${name} must be a positive number of HBAR`);
    return x;
  };
  return { baseHbar: num(v.base, DEFAULT_LIMITS.baseHbar, 'base'), maxHbar: num(v.max, DEFAULT_LIMITS.maxHbar, 'max'), dailyHbar: num(v.daily, DEFAULT_LIMITS.dailyHbar, 'daily'), autoHbar: num(v['auto-limit'], DEFAULT_LIMITS.autoHbar, 'auto-limit') };
}

// The command to run for real, keeping any limits the user set.
function executeCommand(v: Flags, p: Plan) {
  const keep = (['base', 'max', 'daily', 'auto-limit'] as const).filter(k => v[k] !== undefined).map(k => `--${k} ${v[k]}`);
  return ['./bin/myana defi', ...keep, '--execute', p.decision.needsApproval ? '--approve' : ''].filter(Boolean).join(' ');
}

function printPlan(p: Plan, limits: Limits) {
  const f = p.price.found;
  const tried = p.price.attempts.length;
  if (f) row('Price agent', `${f.agent} ${dim(`(${f.source}, tool ${f.tool})`)}  HBAR $${f.priceUsd}${f.change24h !== undefined ? `, 24h ${signed(f.change24h)}` : ', no 24h change'}`);
  else row('Price agent', 'none found: no agent returned an HBAR/USD price');
  console.log(dim(`            found by myana search "${PRICE_TASK}": ${p.price.candidates} live candidates with price tools, ${tried} call${tried === 1 ? '' : 's'}`));
  for (const a of p.price.attempts) console.log(dim(`            ${a.ok ? 'ok    ' : 'failed'} ${a.agent} · ${a.tool} · ${a.note} · receipt ${a.receipt}`));
  const paid = p.price.attempts.filter(a => a.paid);
  if (paid.length) for (const a of paid) row('Fee', `${a.paid!.amountHbar} HBAR paid to Myana by the agent (${a.paid!.payer}) for ${a.tool} ${a.paid!.hashscan}`);
  else row('Fee', `fee ${feeHbar()} HBAR would be paid on --execute ${dim("(by the agent to Myana, from the agent's own account; this lookup was a free preview)")}`);
  const rk = p.risk, k = rk.found;
  if (k) {
    row('Risk check', `${k.agent} ${dim(`(tool ${k.tool}, found by myana search "${RISK_TASK}")`)} on SAUCE ${k.token}: ${bold(k.verdict ?? 'no verdict')}${k.unsafe ? ' (reported unsafe to hold)' : ''}`);
    for (const x of k.reasons) console.log(dim(`            - ${x}`));
    if (k.paid) row('Risk fee', `${k.paid.amountHbar} HBAR paid to Myana by the agent (${k.paid.payer}) ${k.paid.hashscan}`);
    if (k.provider) row('Provider', `Myana paid ${k.agent} ${k.provider.hbar} HBAR (${k.provider.payTo}) over x402 ${k.provider.hashscan}`);
    if (rk.note) console.log(dim(`            ${rk.note}`));
  } else row('Risk check', `${rk.agent ? `${rk.agent} · ${rk.tool}: ` : ''}${rk.note ?? 'not done'}${rk.quote ? '' : '; the trade does not wait for it'}`);
  row('Oracle', `Chainlink HBAR/USD $${p.oracle.priceUsd} · ${Math.round(p.oracle.ageSec / 60)} min old ${dim(ORACLE)}`);
  row('Pool', `SaucerSwap V1 HBAR/SAUCE · ${n(p.pool.reserveHbar, 0)} HBAR / ${n(p.pool.reserveSauce, 0)} SAUCE · 1 HBAR ~ ${n(p.pool.reserveSauce / p.pool.reserveHbar, 2)} SAUCE ${dim(PAIR)}`);
  const a = p.account;
  if (a) row('Account', `agent ${a.accountId} ${dim(a.address)} · ${n(a.balanceHbar, 2)} HBAR · ${a.associated ? `SAUCE associated (${n(a.sauce ?? 0, 2)})` : 'SAUCE not associated yet'}`);
  else row('Account', `none (${p.accountError})`);
  row('Limits', `base ${limits.baseHbar} · per trade ${limits.maxHbar} · daily ${limits.dailyHbar} (${n(p.inputs.spentTodayHbar)} used today) · auto-approve up to ${limits.autoHbar} HBAR`);

  const d = p.decision;
  console.log('');
  if (p.modelNote) row('Model', p.modelNote);
  row('Decision', d.action === 'buy' ? bold(`BUY ${d.amountHbar} HBAR of SAUCE, at least ${d.minOut} SAUCE`) : bold('SKIP'));
  for (const r of d.reasons) console.log(`            ${r.startsWith('skip:') ? '!' : '+'} ${r}`);
  if (d.action === 'buy') {
    row('Router', `getAmountsOut says ${d.amountHbar} HBAR -> ${p.routerQuote} SAUCE`);
    const s = p.simulation;
    row('Simulation', s?.ok ? `swap succeeds on current state, ${s.out} SAUCE out` : s?.note ?? `swap would fail: ${s?.error}`);
    if (d.needsApproval) row('Approval', `needed: ${d.amountHbar} HBAR is above ${limits.autoHbar} HBAR`);
    row('Would', `${p.account && !p.account.associated ? 'associate SAUCE from the agent (associate() on the token, gas limit 800000), then ' : ''}swap from the agent's account ${d.amountHbar} HBAR for SAUCE (gas limit 300000, at most ~${n(p.maxGasHbar ?? 0, 3)} HBAR), log the decision and anchor its hash on HCS`);
  }
}

export async function defi(rest: string[], v: Flags) {
  if (rest[0] === 'history') {
    const rows = decisions().all();
    if (v.json) return console.log(JSON.stringify(rows, null, 2));
    if (!rows.length) return console.log('No DCA decisions yet. Try: myana defi');
    for (const r of rows) {
      const what = r.decision.action === 'buy' ? `buy ${r.decision.amountHbar} HBAR` : 'skip';
      console.log(`${r.id}  ${r.at.slice(0, 19)}  ${r.status.padEnd(11)}  ${what.padEnd(14)}  ${r.anchor ? `hcs ${r.anchor.topicId}#${r.anchor.sequence}` : 'local only'.padEnd(12)}  ${r.tx ? txUrl(r.tx) : dim(r.decision.reasons.at(-1) ?? '')}`);
    }
    return;
  }
  if (rest.length) throw new Error(`usage: myana defi [history] [--execute] [--approve]`);

  const limits = limitsFrom(v);
  if (!v.json) console.log(dim(`Reading live data: searching for a price agent and a token risk-check agent${v.execute ? ' (the agent pays Myana for both)' : ''}, the oracle and the pool…\n`));
  if (v.execute) {
    const why = await cannotPay();
    if (why) { row('Refused', why); process.exitCode = 1; return; }
  }
  const p = await plan(limits, v.execute === true);

  if (!v.execute) {
    const logged = p.decision.action === 'skip' ? logSkip(p) : undefined;
    if (v.json) return console.log(JSON.stringify({ plan: p, logged }, null, 2));
    printPlan(p, limits);
    if (logged) console.log(dim(`\nSkip logged locally as ${logged.id}.`));
    console.log(`\n${bold('Dry run')}: nothing was spent. To execute (the decision is made again on fresh data):\n  ${executeCommand(v, p)}`);
    return;
  }

  const x = await execute(p, v.approve === true);
  if (v.json) return console.log(JSON.stringify({ plan: p, execution: x }, null, 2));
  printPlan(p, limits);
  console.log('');
  if (x.association) row('Associate', `SAUCE ${x.association.status} ${txUrl(x.association.txId)}`);
  if (x.refused) { row('Refused', x.refused); process.exitCode = 1; return; }
  const r = x.record!;
  if (r.status === 'skipped') row('Result', `skipped, decision ${r.id}`);
  else if (r.status === 'success') row('Swap', `done ${txUrl(r.tx!)}`);
  else { row('Swap', `FAILED (${r.status})${r.tx ? ' ' + txUrl(r.tx) : ''}${r.error ? ': ' + r.error : ''}`); process.exitCode = 1; }
  if (x.anchor) row('Audit', `decision ${r.id} anchored on HCS topic ${x.anchor.topicId} #${x.anchor.sequence} ${dim(x.anchor.txId ?? '')}`);
  else { row('Audit', `FAILED to anchor decision ${r.id} on HCS: ${x.auditError} (the swap result above stands; the record is in ${decisions().file})`); process.exitCode = 1; }
  const did = r.status === 'success' ? `bought SAUCE with ${r.decision.amountHbar} HBAR` : r.status === 'skipped' ? 'skipped a buy' : `buy ${r.status}`;
  const where = x.anchor ? ` · hedera topic ${x.anchor.topicId} #${x.anchor.sequence}` : '';
  try {
    const { publishStatus } = await import('../govern/status.ts');
    const s = await publishStatus(`${did} · decision ${r.id}${where}`);
    row('Status', s.skipped ? `not published: ${s.skipped}` : `${s.name} agent-status updated through governed account ${s.account} ${s.url}`);
  } catch (e) { row('Status', `not published: ${(e as Error).message.split('\n')[0]}`); }
}
