// The DCA decision: buy SAUCE with a small amount of HBAR, sized by live data,
// or skip when the data cannot be trusted. A model may propose the action and size;
// the checks and limits here are hard and apply to whatever it proposes. No I/O, so
// every decision can be replayed from its inputs and the proposal.

export type Inputs = {
  agentPriceUsd?: number;   // HBAR/USD from a third-party agent found through Myana
  change24h?: number;       // HBAR 24h change in percent, from the same agent
  oraclePriceUsd: number;   // HBAR/USD from the on-chain oracle
  oracleAgeSec: number;
  reserveHbar: number;      // pool reserves, whole tokens
  reserveSauce: number;
  spentTodayHbar: number;   // already swapped today (UTC), from the decisions log
  risk?: { agent: string; verdict?: string; reasons: string[]; unsafe: boolean };
};

export type Limits = { baseHbar: number; maxHbar: number; dailyHbar: number; autoHbar: number };
export const DEFAULT_LIMITS: Limits = { baseHbar: 1, maxHbar: 3, dailyHbar: 5, autoHbar: 2 };

export type Decision = { action: 'buy' | 'skip'; amountHbar: number; minOut: number; needsApproval: boolean; reasons: string[] };

export const MAX_ORACLE_AGE_SEC = 2 * 3600;
export const MAX_PRICE_GAP = 0.02;
export const MAX_IMPACT = 0.01;
export const SLIPPAGE = 0.005;
const FEE = 0.003; // SaucerSwap V1 pools charge 0.3%, like Uniswap V2

/** What a constant-product pool pays out for amountIn, after the fee. */
export const poolOut = (amountIn: number, reserveIn: number, reserveOut: number) =>
  (amountIn * (1 - FEE) * reserveOut) / (reserveIn + amountIn * (1 - FEE));

/** How far the trade moves the pool price against us. */
export const priceImpact = (amountIn: number, reserveIn: number) => amountIn / (reserveIn + amountIn);

const r = (x: number, d = 4) => Number(x.toFixed(d));
const skip = (reasons: string[], why: string): Decision => ({ action: 'skip', amountHbar: 0, minOut: 0, needsApproval: false, reasons: [...reasons, `skip: ${why}`] });

export type ModelProposal = { model: string; action: 'buy' | 'skip'; amountHbar: number; reasoning: string };

export function decide(x: Inputs, limits: Limits = DEFAULT_LIMITS, proposal?: ModelProposal): Decision {
  const reasons: string[] = [];

  if (x.oracleAgeSec > MAX_ORACLE_AGE_SEC) return skip(reasons, `oracle price is ${r(x.oracleAgeSec / 3600, 1)} h old, older than the ${MAX_ORACLE_AGE_SEC / 3600} h limit`);
  reasons.push(`oracle price $${x.oraclePriceUsd} is ${Math.round(x.oracleAgeSec / 60)} min old (limit ${MAX_ORACLE_AGE_SEC / 3600} h)`);

  if (x.agentPriceUsd === undefined) return skip(reasons, 'no independent price source to check the oracle against');
  const gap = Math.abs(x.agentPriceUsd - x.oraclePriceUsd) / x.oraclePriceUsd;
  if (gap > MAX_PRICE_GAP) return skip(reasons, `agent price $${x.agentPriceUsd} and oracle price $${x.oraclePriceUsd} differ by ${r(gap * 100, 2)}%, more than ${MAX_PRICE_GAP * 100}%: the data cannot be trusted`);
  reasons.push(`agent price $${x.agentPriceUsd} agrees with the oracle within ${r(gap * 100, 2)}% (limit ${MAX_PRICE_GAP * 100}%)`);

  if (x.risk) {
    const said = `risk check by ${x.risk.agent}: ${x.risk.verdict ?? 'no verdict'}${x.risk.reasons.length ? ` (${x.risk.reasons.join(' ')})` : ''}`;
    if (x.risk.unsafe) return skip(reasons, `${said}: the token is reported unsafe to hold`);
    reasons.push(said);
  }

  let size: number;
  if (proposal) {
    reasons.push(`${proposal.model} proposes ${proposal.action === 'buy' ? `buying ${r(proposal.amountHbar)} HBAR` : 'skipping'}: ${proposal.reasoning}`);
    if (proposal.action === 'skip' || proposal.amountHbar <= 0) return skip(reasons, 'the model chose not to buy');
    size = proposal.amountHbar;
  } else {
    // When HBAR is strong each HBAR buys more SAUCE, so buy more; when weak, buy less.
    let mult = 1;
    if (x.change24h === undefined) reasons.push('no 24h change available: base size');
    else if (x.change24h >= 5) { mult = 1.5; reasons.push(`HBAR is up ${r(x.change24h, 2)}% in 24h (>= +5%): each HBAR buys more, size x1.5`); }
    else if (x.change24h <= -5) { mult = 0.5; reasons.push(`HBAR is down ${r(x.change24h, 2)}% in 24h (<= -5%): each HBAR buys less, size x0.5`); }
    else reasons.push(`HBAR moved ${r(x.change24h, 2)}% in 24h (within +/-5%): base size`);
    size = limits.baseHbar * mult;
  }

  const cautious = x.risk && !x.risk.unsafe && /caution|warn|medium/i.test(x.risk.verdict ?? '');
  if (cautious && size > limits.baseHbar / 2) { reasons.push(`risk check says caution: ${r(size)} HBAR cut to half the usual size, ${r(limits.baseHbar / 2)} HBAR`); size = limits.baseHbar / 2; }
  if (size > limits.maxHbar) { reasons.push(`${r(size)} HBAR capped to the per-trade maximum of ${limits.maxHbar} HBAR`); size = limits.maxHbar; }
  const left = limits.dailyHbar - x.spentTodayHbar;
  if (left <= 0) return skip(reasons, `daily limit of ${limits.dailyHbar} HBAR already used (${r(x.spentTodayHbar)} HBAR today)`);
  if (size > left) { reasons.push(`${r(size)} HBAR capped to the ${r(left)} HBAR left of today's ${limits.dailyHbar} HBAR limit`); size = left; }
  size = r(size, 8);

  const impact = priceImpact(size, x.reserveHbar);
  if (impact > MAX_IMPACT) return skip(reasons, `${size} HBAR would move the pool price ${r(impact * 100, 2)}%, more than ${MAX_IMPACT * 100}% (pool holds ${r(x.reserveHbar, 2)} HBAR)`);
  reasons.push(`price impact ${r(impact * 100, 3)}% (limit ${MAX_IMPACT * 100}%)`);

  const quote = poolOut(size, x.reserveHbar, x.reserveSauce);
  const minOut = Math.floor(quote * (1 - SLIPPAGE) * 1e6) / 1e6; // SAUCE has 6 decimals
  reasons.push(`expect ${r(quote, 6)} SAUCE, accept no less than ${minOut} (${SLIPPAGE * 100}% slippage)`);

  const needsApproval = size > limits.autoHbar;
  if (needsApproval) reasons.push(`${size} HBAR is above the auto-approve limit of ${limits.autoHbar} HBAR: a human must pass --approve`);
  return { action: 'buy', amountHbar: size, minOut, needsApproval, reasons };
}
