// `myana defi` for the console: the same plan() and execute(), reported as steps in two bursts.
import { DEFAULT_LIMITS } from '../../defi/decide.ts';
import { cannotPay, execute, logSkip, plan, type Plan } from '../../defi/agent.ts';
import { PRICE_TASK } from '../../defi/price.ts';
import { ORACLE, PAIR, txUrl } from '../../defi/saucerswap.ts';
import { hashscanTx, mirrorTxId } from '../../hedera/mirror.ts';
import { feeHbar } from '../../pay/quote.ts';
import type { Send } from './stream.ts';

type Link = { label: string; url: string };
type Status = 'running' | 'done' | 'skipped' | 'error' | 'waiting';
const STEPS = ['agent', 'fee', 'call', 'risk', 'oracle', 'model', 'limits', 'swap', 'anchor', 'status'] as const;
type Key = typeof STEPS[number];

const n = (x: number, d = 4) => Number(x.toFixed(d)).toLocaleString('en-US', { maximumFractionDigits: d });
const hashscanContract = (a: string) => `https://hashscan.io/testnet/contract/${a}`;
let running = false;

export async function runDefi(body: { execute?: boolean; approve?: boolean }, send: Send) {
  if (running) throw new Error('a run is already in progress');
  running = true;
  try { await run(body.execute === true, body.approve === true, send); } finally { running = false; }
}

async function run(real: boolean, approve: boolean, send: Send) {
  const step = (key: Key, status: Status, text: string, more: { lines?: string[]; links?: Link[]; quote?: string } = {}) =>
    send({ type: 'step', key, status, text, ...more });
  const limits = DEFAULT_LIMITS;
  send({ type: 'start', execute: real, approve, limits, feeHbar: feeHbar(), task: PRICE_TASK });

  if (real) {
    const why = await cannotPay();
    if (why) { send({ type: 'refused', text: why }); return; }
  }
  for (const k of ['agent', 'fee', 'call', 'risk', 'oracle', 'model', 'limits'] as Key[]) step(k, 'running', k === 'agent' ? `searching for "${PRICE_TASK}"` : 'reading live data');
  const p = await plan(limits, real);
  planSteps(p, real, step);

  const d = p.decision;
  if (!real) {
    const logged = d.action === 'skip' ? logSkip(p) : undefined;
    step('swap', 'skipped', d.action === 'buy' ? `would swap ${d.amountHbar} HBAR for at least ${d.minOut} SAUCE from the agent's account` : 'no swap: the decision is skip', {
      lines: d.action === 'buy' ? [`router says ${d.amountHbar} HBAR -> ${p.routerQuote} SAUCE`, p.simulation?.ok ? `simulation: succeeds now, ${p.simulation.out} SAUCE out` : `simulation: ${p.simulation?.note ?? p.simulation?.error ?? 'not run'}`, `gas at most ~${n(p.maxGasHbar ?? 0, 3)} HBAR`] : [],
    });
    step('anchor', 'skipped', logged ? `dry run: skip logged locally as ${logged.id}, not anchored` : 'dry run: nothing anchored');
    step('status', 'skipped', 'dry run: agent-status not changed');
    send({ type: 'done', dry: true, decision: d });
    return;
  }

  if (d.action === 'buy' && d.needsApproval && !approve) {
    for (const k of ['swap', 'anchor', 'status'] as Key[]) step(k, 'waiting', 'waiting for approval');
    send({ type: 'approval', text: `${d.amountHbar} HBAR is above the auto-approve limit of ${limits.autoHbar} HBAR. Approve to run again on fresh data with approval.`, amountHbar: d.amountHbar });
    return;
  }

  step('swap', 'running', d.action === 'buy' ? `swapping ${d.amountHbar} HBAR for SAUCE` : 'no swap: the decision is skip');
  step('anchor', 'running', 'logging the decision');
  const x = await execute(p, approve);
  const links: Link[] = [];
  if (x.association) links.push({ label: `associate SAUCE ${x.association.status}`, url: txUrl(x.association.txId) });
  if (x.refused) {
    step('swap', 'error', x.refused, { links });
    step('anchor', 'skipped', 'nothing to anchor');
    step('status', 'skipped', 'not published');
    send({ type: 'done', dry: false, refused: x.refused });
    return;
  }
  const r = x.record!;
  if (r.status === 'skipped') step('swap', 'skipped', `skipped, decision ${r.id}`, { links });
  else if (r.status === 'success') step('swap', 'done', `bought SAUCE with ${r.decision.amountHbar} HBAR`, { links: [...links, { label: 'swap', url: txUrl(r.tx!) }] });
  else step('swap', 'error', `swap ${r.status}${r.error ? ': ' + r.error : ''}`, { links: r.tx ? [...links, { label: 'swap', url: txUrl(r.tx) }] : links });
  if (x.anchor) step('anchor', 'done', `decision ${r.id} anchored on topic ${x.anchor.topicId} #${x.anchor.sequence}`, { links: [{ label: 'HCS message', url: x.anchor.txId ? hashscanTx(mirrorTxId(x.anchor.txId)) : `https://hashscan.io/testnet/topic/${x.anchor.topicId}` }] });
  else step('anchor', 'error', `decision ${r.id} logged locally, not anchored: ${x.auditError}`);

  step('status', 'running', 'publishing agent-status through the governed account');
  const did = r.status === 'success' ? `bought SAUCE with ${r.decision.amountHbar} HBAR` : r.status === 'skipped' ? 'skipped a buy' : `buy ${r.status}`;
  const where = x.anchor ? ` · hedera topic ${x.anchor.topicId} #${x.anchor.sequence}` : '';
  try {
    const { publishStatus } = await import('../../govern/status.ts');
    const s = await publishStatus(`${did} · decision ${r.id}${where}`);
    if (s.skipped) step('status', 'skipped', `not published: ${s.skipped}`);
    else step('status', 'done', `${s.name} agent-status set through governed account ${s.account}`, { quote: `${did} · decision ${r.id}${where}`, links: [{ label: 'Sepolia tx', url: s.url! }] });
  } catch (e) { step('status', 'error', `not published: ${(e as Error).message.split('\n')[0]}`); }
  send({ type: 'done', dry: false, decision: d, record: r.id });
}

function planSteps(p: Plan, real: boolean, step: (key: Key, status: Status, text: string, more?: { lines?: string[]; links?: Link[]; quote?: string }) => void) {
  const f = p.price.found;
  step('agent', f ? 'done' : 'error', f ? `${f.agent} via ${f.source}, tool ${f.tool}` : 'no agent returned an HBAR/USD price', {
    lines: [`${p.price.candidates} live candidates with a price tool, found through Myana's own search`],
  });

  const paid = p.price.attempts.filter(a => a.paid);
  if (paid.length) step('fee', 'done', `${paid.map(a => a.paid!.amountHbar).join(' + ')} HBAR paid to Myana from the agent's own account`, {
    links: paid.map(a => ({ label: `fee ${a.paid!.amountHbar} HBAR`, url: a.paid!.hashscan })),
    lines: paid.map(a => `payer ${a.paid!.payer}, verified on the mirror node`),
  });
  else step('fee', 'skipped', real ? 'no fee was paid' : `dry run: ${feeHbar()} HBAR would be paid on a real run; this lookup was a free preview`);

  step('call', p.price.attempts.some(a => a.ok) ? 'done' : 'error', f ? `HBAR $${f.priceUsd}${f.change24h !== undefined ? `, 24h ${f.change24h >= 0 ? '+' : ''}${n(f.change24h, 2)}%` : ''}` : 'no usable price', {
    lines: p.price.attempts.map(a => `${a.ok ? 'ok' : 'failed'} · ${a.agent} · ${a.tool} · ${a.note} · receipt ${a.receipt}`),
  });

  const rk = (p as Record<string, any>).risk;
  if (rk) {
    const k = rk.found;
    const links: Link[] = [];
    if (k?.paid?.hashscan) links.push({ label: `fee ${k.paid.amountHbar} HBAR`, url: k.paid.hashscan });
    if (k?.provider?.hashscan) links.push({ label: `provider ${k.provider.hbar} HBAR over x402`, url: k.provider.hashscan });
    const lines = [...(k?.reasons ?? []).map(String), ...(rk.note ? [String(rk.note)] : [])];
    if (k) step('risk', k.unsafe ? 'error' : 'done', `${k.agent} on SAUCE ${k.token}: ${k.verdict ?? 'no verdict'}${k.unsafe ? ' (reported unsafe to hold)' : ''}`, { lines, links });
    else step('risk', 'skipped', `${rk.agent ? `${rk.agent} · ${rk.tool}: ` : ''}${rk.note ?? 'not done'}`, { lines: rk.quote ? [`quote: provider ${rk.quote.providerHbar} HBAR + Myana fee ${rk.quote.myanaFeeHbar} HBAR`] : ['the trade does not wait for it'] });
  }

  const checks = p.decision.reasons.filter(r => /^oracle |^agent price |^skip: (oracle|agent price|no independent)/.test(r));
  step('oracle', checks.some(r => r.startsWith('skip:')) ? 'error' : 'done', `Chainlink HBAR/USD $${p.oracle.priceUsd}, ${Math.round(p.oracle.ageSec / 60)} min old`, {
    lines: [...checks, `pool ${n(p.pool.reserveHbar, 0)} HBAR / ${n(p.pool.reserveSauce, 0)} SAUCE, 1 HBAR ~ ${n(p.pool.reserveSauce / p.pool.reserveHbar, 2)} SAUCE`],
    links: [{ label: 'oracle', url: hashscanContract(ORACLE) }, { label: 'pool', url: hashscanContract(PAIR) }],
  });

  if (p.proposal) step('model', 'done', `${p.proposal.model} proposes ${p.proposal.action === 'buy' ? `buying ${p.proposal.amountHbar} HBAR` : 'skipping'}`, { quote: p.proposal.reasoning });
  else step('model', 'skipped', p.modelNote ?? 'no model proposal: sized by the fixed rule');

  const d = p.decision;
  const rest = d.reasons.filter(r => !checks.includes(r) && !(p.proposal && r.startsWith(`${p.proposal.model} proposes`)));
  step('limits', d.action === 'buy' ? 'done' : 'skipped', d.action === 'buy' ? `BUY ${d.amountHbar} HBAR of SAUCE, at least ${d.minOut} SAUCE${d.needsApproval ? ' (needs approval)' : ''}` : 'SKIP', {
    lines: rest,
  });
}
