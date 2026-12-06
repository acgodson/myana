// The DCA agent: gather live data, decide, and (only when asked) act.
// plan() reads and simulates; execute() is the only part that spends.
import { decide, type Decision, type Inputs, type Limits } from './decide.ts';
import { decisions, type DecisionRecord } from './decisions.ts';
import { findPriceAgent, type PriceLookup } from './price.ts';
import { propose, type Proposal } from './model.ts';
import * as ss from './saucerswap.ts';

export type Account = { accountId: string; address: string; matches: boolean; balanceHbar: number; associated: boolean };
export type Plan = {
  price: PriceLookup;
  oracle: Awaited<ReturnType<typeof ss.readOracle>>;
  pool: Awaited<ReturnType<typeof ss.readPool>>;
  inputs: Inputs;
  proposal?: Proposal;
  modelNote?: string;
  decision: Decision;
  routerQuote?: number;
  maxGasHbar?: number;
  account?: Account;
  accountError?: string;
  simulation?: { ok: boolean; out?: number; error?: string; note?: string };
};

const firstLine = (e: unknown) => (e as Error).message.split('\n').filter(Boolean).slice(0, 2).join(' ');

async function readAccount(): Promise<Account> {
  const { accountId, account } = ss.wallet();
  const [info, associated] = await Promise.all([ss.accountInfo(accountId), ss.isAssociated(accountId)]);
  return { accountId, address: account.address, matches: info.evmAddress === account.address.toLowerCase(), balanceHbar: info.balanceHbar, associated };
}

// The public Hedera RPC sometimes answers "Service Unavailable"; a short retry gets past it.
async function again<T>(read: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try { return await read(); } catch (e) { if (i >= 3) throw e; await new Promise(r => setTimeout(r, 3000)); }
  }
}

export async function plan(limits: Limits): Promise<Plan> {
  const [price, oracle, pool, gas] = await Promise.all([findPriceAgent(), again(ss.readOracle), again(ss.readPool), again(ss.maxGasHbar)]);
  const inputs: Inputs = {
    agentPriceUsd: price.found?.priceUsd, change24h: price.found?.change24h,
    oraclePriceUsd: oracle.priceUsd, oracleAgeSec: oracle.ageSec,
    reserveHbar: pool.reserveHbar, reserveSauce: pool.reserveSauce,
    spentTodayHbar: decisions().spentToday(),
  };
  const { proposal, note } = await propose(inputs, limits);
  const decision = decide(inputs, limits, proposal);
  const p: Plan = { price, oracle, pool, inputs, proposal, modelNote: note, decision, maxGasHbar: gas };
  try { p.account = await readAccount(); } catch (e) { p.accountError = firstLine(e); }
  if (decision.action !== 'buy') return p;

  p.routerQuote = await ss.quote(decision.amountHbar);
  const a = p.account;
  if (!a) p.simulation = { ok: false, note: 'no account configured, swap not simulated' };
  else if (!a.associated) p.simulation = { ok: false, note: `account is not associated with SAUCE yet; the swap is simulated after association on --execute` };
  else {
    try { p.simulation = { ok: true, out: await ss.simulateSwap(a.address as `0x${string}`, decision.amountHbar, decision.minOut) }; }
    catch (e) { p.simulation = { ok: false, error: firstLine(e) }; }
  }
  return p;
}

export type Execution = {
  refused?: string;
  association?: { txId: string; status: string };
  record?: DecisionRecord;
  anchor?: DecisionRecord['anchor'];
  auditError?: string;
};

/** Log the decision, then anchor it. An HCS failure is an audit failure, never a swap failure. */
async function logAndAnchor(r: Omit<DecisionRecord, 'id' | 'hash' | 'at'>, out: Execution): Promise<Execution> {
  const book = decisions();
  const record = book.add(r);
  out.record = record;
  try {
    const { anchorDecision } = await import('../hedera/hcs.ts');
    out.anchor = await anchorDecision(record);
    book.setAnchor(record.id, out.anchor);
  } catch (e) { out.auditError = firstLine(e); }
  return out;
}

export async function execute(p: Plan, approved: boolean): Promise<Execution> {
  const inputs = { ...p.inputs, agent: p.price.found?.agent, tool: p.price.found?.tool, proposal: p.proposal };
  const d = p.decision;
  if (d.action === 'skip') return logAndAnchor({ inputs, decision: d, status: 'skipped' }, {});

  if (d.needsApproval && !approved) return { refused: `${d.amountHbar} HBAR is above the auto-approve limit; run again with --approve to confirm` };
  const a = p.account;
  if (!a) return { refused: `no account: ${p.accountError}` };
  if (!a.matches) return { refused: `the key's EVM address ${a.address} is not the alias of ${a.accountId}; the swap output would go elsewhere` };
  const need = d.amountHbar + (p.maxGasHbar ?? 0) + 0.1;
  if (a.balanceHbar < need) return { refused: `balance ${a.balanceHbar} HBAR is below the ${need.toFixed(2)} HBAR needed (swap + gas + association)` };

  const out: Execution = {};
  if (!a.associated) {
    out.association = await ss.associate(a.accountId);
    if (out.association.status !== 'SUCCESS') return { ...out, refused: `token association failed: ${out.association.status}` };
    // The simulation reads through the mirror node, which sees the association a few seconds late.
    for (let i = 0; i < 15 && !(await ss.isAssociated(a.accountId)); i++) await new Promise(r => setTimeout(r, 2000));
  }
  try {
    await ss.simulateSwap(a.address as `0x${string}`, d.amountHbar, d.minOut);
  } catch (e) {
    return logAndAnchor({ inputs, decision: d, status: 'aborted', error: `simulation failed: ${firstLine(e)}` }, out);
  }
  let res: Awaited<ReturnType<typeof ss.swap>>;
  try { res = await ss.swap(d.amountHbar, d.minOut); }
  catch (e) { return logAndAnchor({ inputs, decision: d, status: 'aborted', error: firstLine(e) }, out); }
  return logAndAnchor({ inputs, decision: d, tx: res.hash, status: res.status, error: res.error }, out);
}

/** A dry-run skip is still worth remembering, locally. */
export const logSkip = (p: Plan) => decisions().add({ inputs: { ...p.inputs, agent: p.price.found?.agent, tool: p.price.found?.tool, proposal: p.proposal }, decision: p.decision, status: 'skipped' });
