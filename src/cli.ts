// myana — metasearch and proof-of-skill ranking for AI agents.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { GRADE_WEIGHT, WEIGHTS } from './core/rank.ts';
import { ledger } from './core/receipts.ts';
import { parseBudget, parseRequest } from './core/request.ts';
import type { Offer, Protocol, Scored } from './core/types.ts';
import { callAgent } from './call.ts';
import { money } from './pay/money.ts';
import { priceOf } from './pay/x402.ts';
import type { PaymentRequired } from './probe/mcp.ts';
import { search } from './pipeline.ts';
import { probeOffer } from './probe/index.ts';
import { CHAINS, buildIndex, endpointsOf, indexFile } from './sources/erc8004.ts';
import { allSources, pickSources } from './sources/index.ts';

const HELP = `myana — find the right agent, not just the cheapest

  myana search "<what you need>"   discover, check and rank agents across sources
      --budget "2 HBAR"            hard limit; also read from the sentence
      --protocol mcp|a2a           only agents that speak this protocol
      --sources a,b                limit to some sources (see: myana sources)
      --limit 20                   results to fetch per source
      --probe 8                    how many leading candidates to call live (0 = none)
      --live                       drop agents whose endpoint did not answer
      --top 5                      how many to print
      --json                       machine-readable output
  myana inspect <n|id>             full detail for a result of the last search
  myana call <n|id> <tool> '<json args>'   invoke an MCP tool and write a receipt (no Myana fee: you are the operator)
      --pay                        if the provider asks for payment (x402, Hedera Testnet), pay it from Myana's operator account;
                                   without it the price is printed and nothing is paid (cap MYANA_MAX_PROVIDER_HBAR, default 0.25)
  myana serve                      be an MCP server other agents can call: find_agents, inspect_agent, call_agent (stdio)
                                   search and inspect are free; call_agent costs a fee in HBAR on Hedera Testnet (MYANA_FEE_HBAR, default 0.05)
      --http 8799                  serve streamable HTTP on this port instead, with an agent card
      --host 127.0.0.1             address to bind for --http
  myana ledger                     receipts: the evidence Myana has gathered itself
  myana anchor                     publish receipt hashes, and a hash of new money ledger lines, to Hedera so anyone can check them
  myana money                      Myana's money: fees received, fees it pays, totals and net, with HashScan links
  myana agent                      the DCA agent's own Hedera account: id, HBAR and SAUCE, what it spent today
  myana agent fund --hbar 10       send the agent spending money from Myana's operator account (dry run unless --execute)
  myana sources                    the registries Myana searches
  myana index <source> [--max N]   crawl an on-chain registry into a local index (ERC-8004)
  myana explain                    how the ranking works
  myana defi                       DCA agent: decide whether to swap HBAR for SAUCE on SaucerSwap (dry run)
      --base 1                     base size in HBAR, scaled by the 24h move
      --max 3                      per-trade maximum in HBAR
      --daily 5                    daily limit in HBAR (UTC day, from the decisions log)
      --auto-limit 2               above this, a human must pass --approve
      --execute                    actually swap (otherwise nothing is spent)
      --approve                    approve a trade above the auto-approve limit
      --json                       machine-readable output
  myana defi history               every DCA decision, executed or skipped
  myana ens [plan]                 Myana's agent fleet on ENS (Sepolia): name, price, balances, records, gas (read-only)
      --label myana-agents         parent label, the name is <label>.eth
  myana ens setup --execute        register the name, deploy resolvers, create subnames, write records (resumable)
  myana ens delegate --execute     let a throwaway key set only agent-status on dca.<label>.eth, and show a refused write
      --address 0x…                grant an existing address instead (grant only, no demonstration)
  myana ens show [name]            the live records of the fleet, or of one name
  myana govern [plan]              Bloxchain governed account for the DCA agent (Sepolia): addresses, roles, steps, gas (read-only)
  myana govern setup --execute     mint the account from the official factory, set its policy and roles, grant it agent-status (resumable)
  myana govern demo --execute      the agent acts through the account: one reviewed, one allowed and one refused call
  myana govern show                the account, its roles and policy, the live agent-status and the saved tx links
`;

const home = process.env.MYANA_HOME ?? path.join(process.cwd(), '.myana');
const lastFile = path.join(home, 'last-search.json');
const tty = process.stdout.isTTY;
const dim = (s: string) => (tty ? `\x1b[2m${s}\x1b[0m` : s);
const bold = (s: string) => (tty ? `\x1b[1m${s}\x1b[0m` : s);
const pct = (x: number) => String(Math.round(x * 100)).padStart(3);
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

function printScored(r: Scored, i: number) {
  const o = r.offer;
  const price = o.price ? `${o.price.amount} ${o.price.currency}${o.price.unit ? '/' + o.price.unit : ''}` : 'price n/a';
  const live = o.live === true ? `live ${o.latencyMs}ms` : o.live === false ? 'no answer' : o.reportedOnline ? 'reported online' : 'unchecked';
  console.log(`${bold(`${String(i + 1).padStart(2)}. ${clip(o.name, 44)}`)}  ${bold(r.score.toFixed(1))}`);
  console.log(dim(`    ${o.source} · ${o.protocols.join('/') || 'no protocol'} · ${price} · ${live}`));
  console.log(`    skill ${pct(r.parts.skill)}  price ${pct(r.parts.price)}  availability ${pct(r.parts.availability)}   ${dim(`claimed fit ${pct(r.fit)}`)}`);
  for (const x of r.reasons) console.log(`    + ${x}`);
  for (const x of r.caveats) console.log(dim(`    - ${x}`));
}

function loadLast(): Scored[] {
  if (!existsSync(lastFile)) throw new Error('no previous search; run: myana search "<what you need>"');
  return JSON.parse(readFileSync(lastFile, 'utf8')).ranked;
}
function pick(ref: string): Scored {
  const ranked = loadLast();
  const hit = /^\d+$/.test(ref) ? ranked[Number(ref) - 1] : ranked.find(r => r.offer.id === ref);
  if (!hit) throw new Error(`no result "${ref}" in the last search`);
  return hit;
}

async function main() {
  const { values: v, positionals: [cmd, ...rest] } = parseArgs({
    allowPositionals: true,
    options: {
      budget: { type: 'string' }, protocol: { type: 'string' }, sources: { type: 'string' },
      limit: { type: 'string', default: '20' }, probe: { type: 'string', default: '8' }, top: { type: 'string', default: '5' },
      max: { type: 'string' }, live: { type: 'boolean' }, json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
      base: { type: 'string' }, daily: { type: 'string' }, 'auto-limit': { type: 'string' }, execute: { type: 'boolean' }, approve: { type: 'boolean' },
      label: { type: 'string' }, address: { type: 'string' }, http: { type: 'string' }, host: { type: 'string' }, hbar: { type: 'string' }, pay: { type: 'boolean' },
    },
  });
  if (!cmd || v.help || cmd === 'help') return console.log(HELP);

  if (cmd === 'search') {
    const text = rest.join(' ');
    if (!text) throw new Error('say what you need: myana search "<what you need>"');
    const req = parseRequest(text, {
      budget: v.budget ? parseBudget(v.budget).budget : undefined,
      protocols: v.protocol ? v.protocol.split(',') as Protocol[] : undefined,
      requireLive: v.live,
    });
    const res = await search(req, { sources: pickSources(v.sources), limit: Number(v.limit), probe: Number(v.probe) });
    mkdirSync(home, { recursive: true });
    writeFileSync(lastFile, JSON.stringify(res));
    if (v.json) return console.log(JSON.stringify(res, null, 2));

    console.log(`${bold('Task')}    ${req.task}`);
    console.log(`${bold('Limits')}  ${[req.budget ? `budget ${req.budget.amount} ${req.budget.currency}` : 'no budget', req.protocols?.join('/') ?? 'any protocol', req.requireLive ? 'live only' : ''].filter(Boolean).join(' · ')}`);
    for (const s of res.reports) console.log(dim(`  ${s.label.padEnd(30)} ${s.error ? 'failed: ' + s.error : `${s.found} found`}  ${s.ms}ms`));
    console.log(dim(`  ${res.ranked.length} eligible, ${res.rejected.length} rejected, ${res.probed} probed live\n`));
    res.ranked.slice(0, Number(v.top)).forEach(printScored);
    if (!res.ranked.length) console.log('No eligible agents. Try fewer constraints or other words.');
    if (res.rejected.length) console.log(dim(`\nRejected: ${res.rejected.slice(0, 4).map(r => `${clip(r.offer.name, 24)} (${r.why})`).join('; ')}${res.rejected.length > 4 ? '; …' : ''}`));
    return;
  }

  if (cmd === 'inspect') {
    const r = pick(rest[0] ?? '1');
    const o: Offer = r.offer;
    if (v.json) return console.log(JSON.stringify(r, null, 2));
    printScored(r, loadLast().indexOf(loadLast().find(x => x.offer.id === o.id)!));
    console.log(`\n${bold('id')}        ${o.id}\n${bold('identity')}  ${o.identity ?? '-'}\n${bold('network')}   ${o.network ?? '-'}\n${bold('page')}      ${o.url ?? '-'}`);
    if (o.identityCheck) console.log(`${bold('check')}     ${o.identityCheck.detail} ${dim('(identity only, not scored)')}`);
    for (const [p, u] of Object.entries(o.endpoints)) console.log(`${bold(p.padEnd(9))} ${u}`);
    console.log(`\n${o.description}\n\n${bold('Skills that carried the score')}`);
    for (const m of r.matches) console.log(`  ${m.skill.grade.padEnd(8)} sim ${pct(m.similarity)} -> credit ${pct(m.credit)}  ${clip(m.skill.text, 80)} ${dim(m.skill.ref ?? '')}`);
    const tools = o.skills.filter(s => s.ref?.startsWith('mcp:')).map(s => s.ref!.slice(4));
    if (tools.length) console.log(`\n${bold('MCP tools')}  ${tools.join(', ')}`);
    return;
  }

  if (cmd === 'call') {
    const [ref, tool, json = '{}'] = rest;
    if (!ref || !tool) throw new Error(`usage: myana call <n|id> <tool> '<json args>' [--pay]`);
    const task: string = JSON.parse(readFileSync(lastFile, 'utf8')).request.task;
    const offer = pick(ref).offer;
    let out: Awaited<ReturnType<typeof callAgent>>;
    try { out = await callAgent(offer, tool, JSON.parse(json), task, undefined, v.pay ? {} : undefined); } catch (e) {
      const asked = (e as { asked?: PaymentRequired }).asked;
      if (!asked) throw e;
      const p = await priceOf(offer, asked);
      console.log(`${bold('Price')}     ${p.hbar} HBAR to ${p.requirement.payTo} on ${p.requirement.network}, over x402 ${dim(`(facilitator fee payer ${p.requirement.extra?.feePayer})`)}`);
      if (p.ens) console.log(`${bold('Payee')}     ${p.requirement.payTo} matches hedera.account on ${p.ens}`);
      console.log(`\nNothing was paid. To pay it from Myana's operator account (${process.env.HEDERA_ACCOUNT_ID ?? 'HEDERA_ACCOUNT_ID'}), run again with --pay`);
      return;
    }
    const { result, receipt, provider } = out;
    for (const c of result.content ?? []) if (c.text) console.log(c.text);
    if (provider) {
      money().add({ kind: 'cost', what: `x402 payment to ${offer.name} for ${tool} (operator call)`, amountHbar: provider.hbar, tx: provider.tx, counterparty: `${offer.name} ${provider.payTo}`, receiptId: receipt.id });
      console.log(`\n${bold('Paid')}      ${provider.hbar} HBAR to ${offer.name} (${provider.payTo}) via x402 ${provider.hashscan}`);
    }
    console.log(dim(`\nreceipt ${receipt.id} · ${receipt.outcome} · ${receipt.ms}ms · not anchored yet`));
    return;
  }

  if (cmd === 'serve') {
    if (v.http) return (await import('./serve/http.ts')).serveHttp(Number(v.http), v.host);
    return (await import('./serve/stdio.ts')).serveStdio();
  }

  if (cmd === 'ledger') {
    const rows = ledger().all();
    if (v.json) return console.log(JSON.stringify(rows, null, 2));
    if (!rows.length) return console.log('No receipts yet. Use: myana call <n> <tool> \'<json>\'');
    for (const r of rows) console.log(`${r.id}  ${r.at.slice(0, 19)}  ${r.outcome.padEnd(9)}  ${r.anchor ? `hcs ${r.anchor.topicId}#${r.anchor.sequence}` : 'local only'.padEnd(12)}  ${clip(r.providerId, 34).padEnd(34)}  ${r.action}`);
    return;
  }

  if (cmd === 'anchor') {
    const { anchor, anchorMoney, topicId, topicUrl } = await import('./hedera/hcs.ts');
    const { money, sha, totals } = await import('./pay/money.ts');
    const book = ledger();
    const pending = book.all().filter(r => !r.anchor && r.outcome === 'completed');
    for (const r of pending) {
      const a = await anchor(r);
      book.setAnchor(r.id, a);
      console.log(`${r.id}  anchored  topic ${a.topicId} #${a.sequence}  ${dim(a.txId ?? '')}`);
    }
    const cash = money();
    const lines = cash.all().filter(e => !e.anchor);
    if (lines.length) {
      const t = totals(lines);
      const a = await anchorMoney({ entries: lines.length, revenueHbar: t.revenueHbar, costHbar: t.costHbar, hash: sha(lines.map(e => JSON.stringify(e)).join('\n')) });
      cash.setAnchor(lines.map(e => e.id), { topicId: a.topicId, sequence: a.sequence, txId: a.txId });
      console.log(`money     anchored  ${lines.length} entries (+${t.revenueHbar} / -${t.costHbar} HBAR) topic ${a.topicId} #${a.sequence}  ${dim(a.txId ?? '')}`);
    }
    if (!pending.length && !lines.length) return console.log('Nothing to anchor.');
    console.log(dim(topicUrl(await topicId())));
    return;
  }

  if (cmd === 'money') return (await import('./pay/cli.ts')).showMoney(v);
  if (cmd === 'agent') return (await import('./pay/cli.ts')).agent(rest, v);

  if (cmd === 'sources') {
    for (const s of allSources()) console.log(`${s.id.padEnd(16)} ${s.label.padEnd(32)} ${dim(s.status?.() ?? '')}`);
    return;
  }

  if (cmd === 'index') {
    const chain = CHAINS[rest[0]];
    if (!chain) throw new Error(`usage: myana index <source> [--max N]; indexable: ${Object.keys(CHAINS).join(', ')}`);
    const t0 = performance.now();
    let lastLine = 0;
    const ix = await buildIndex(chain, {
      max: v.max ? Number(v.max) : undefined,
      onProgress({ phase, done, total }) {
        // One updating line on a terminal, a line every 500 otherwise.
        if (tty) process.stdout.write(`\r  ${phase} ${done}/${total}   `);
        else if (done - lastLine >= 500 || done === total) { console.log(`  ${phase} ${done}/${total}`); lastLine = done === total ? 0 : done; }
      },
    });
    if (tty) process.stdout.write('\n');
    const reachable = ix.agents.filter(a => { const e = endpointsOf(a); return e.mcp || e.a2a; }).length;
    const rated = ix.agents.filter(a => a.feedback > 0).length;
    console.log(`${chain.id}: ${ix.total} on chain${v.max ? ` (read ${Math.min(Number(v.max), ix.total)})` : ''}, ${ix.agents.length} parsed, ${reachable} with MCP/A2A endpoint, ${rated} with feedback  ${dim(`${Math.round((performance.now() - t0) / 1000)}s -> ${indexFile(chain)}`)}`);
    return;
  }

  if (cmd === 'explain') {
    console.log(`Every agent is a list of skills. Each skill has a grade for how well it is backed:\n`);
    for (const [g, w] of Object.entries(GRADE_WEIGHT)) console.log(`  ${g.padEnd(9)} x${w}`);
    console.log(`\ncredit = similarity(task, skill) x grade weight; the top five credits are combined (1, 1/2, 1/4, ...).`);
    console.log(`score  = ${WEIGHTS.skill} skill + ${WEIGHTS.price} price + ${WEIGHTS.availability} availability`);
    console.log(`Budget, protocol and --live are pass/fail checks, never part of the score.`);
    return;
  }
  if (cmd === 'defi') {
    const { defi } = await import('./defi/cli.ts');
    return defi(rest, v);
  }
  if (cmd === 'ens') {
    const { ens } = await import('./ens/cli.ts');
    return ens(rest, v);
  }
  if (cmd === 'govern') {
    const { govern } = await import('./govern/cli.ts');
    return govern(rest, v);
  }
  throw new Error(`unknown command "${cmd}". Try: myana help`);
}

main().catch(e => { console.error(`myana: ${e.message}`); process.exit(1); });
