// Broker: quote, pay as the demo buyer agent, verify on the mirror node, call, receipt. Then the ledgers.
import { get, post, stream } from './api.js';
import { LOCKED_NOTE, locked, operatorHeaders } from './operator.js';
import { state, sourceLabel } from './state.js';
import { clear, empty, flash, gradeTag, h, hashLink, hbar, link, middle, notice, signedHbar, skeleton, tl, untrusted, when } from './ui.js';

const BUYER = 'dca.myana-agents.eth';
const ORDER = [
  ['quote', 'Quote'], ['pay', 'Pay'], ['verify', 'Verify'], ['provider', 'Provider payment'],
  ['call', 'Call'], ['result', 'Result'], ['receipt', 'Receipt'],
];
let root, callBox, ledgerBox, shownFor;
let steps = {}, timeline, current;

export function showBroker(el) {
  root = el;
  if (!callBox) {
    callBox = h('div');
    ledgerBox = h('div', { class: 'gap-top' });
    clear(root,
      h('div', { class: 'page-head' }, h('div', {},
        h('h1', { class: 'h-page', id: 'h-broker', text: 'Broker a paid call' }),
        h('p', { text: 'Myana quotes its fee, the buyer pays on Hedera Testnet, Myana checks the payment on the mirror node, calls the agent and writes a receipt that becomes evidence.' }))),
      callBox, ledgerBox);
  }
  if (state.selected?.offer.id !== shownFor) renderCall();
  loadLedgers();
}

function renderCall() {
  const r = state.selected;
  shownFor = r?.offer.id;
  if (!r) {
    clear(callBox, h('div', { class: 'card' }, empty('Pick an agent first', 'Run a search and press “Call through Myana” on a result.', h('p', { style: { marginTop: '16px' } }, h('a', { class: 'btn primary', href: '#search' }, 'Go to Search')))));
    return;
  }
  const o = r.offer;
  const tools = o.tools ?? [];
  const select = h('select', { id: 'tool' }, tools.map(t => h('option', { value: t.name, text: t.name })));
  const desc = h('p', { class: 'tool-desc' });
  const args = h('textarea', { id: 'args', spellcheck: 'false', rows: '7' });
  const err = h('div');
  const quoteBtn = h('button', { class: 'btn primary', type: 'button' }, 'Get quote');
  const sync = () => {
    const t = tools.find(x => x.name === select.value);
    desc.textContent = t?.description ?? '';
    args.value = JSON.stringify(prefill(t), null, 2);
  };
  select.addEventListener('change', () => { sync(); reset(); });
  sync();
  quoteBtn.addEventListener('click', async () => {
    clear(err);
    let parsed;
    try { parsed = JSON.parse(args.value || '{}'); if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('arguments must be a JSON object'); }
    catch (e) { clear(err, notice(`Arguments: ${e.message}`)); return; }
    quoteBtn.disabled = true;
    quoteBtn.textContent = 'Quoting…';
    reset();
    try {
      const q = await post('/quote', { id: o.id, tool: select.value, arguments: parsed });
      current = { quote: q.quote, buyer: q.buyer, id: o.id, tool: select.value, args: parsed };
      setStep('quote', { status: 'done', body: quoteBody(q.quote) });
      setStep('pay', { status: 'ready', body: payBody(q) });
    } catch (e) { setStep('quote', { status: 'error', text: e.message }); }
    finally { quoteBtn.disabled = false; quoteBtn.textContent = 'Get a new quote'; }
  });
  timeline = h('ol', { class: 'timeline', 'aria-live': 'polite' });
  reset();
  const top = r.matches[0];
  clear(callBox, h('div', { class: 'split broker-split' },
    h('div', { class: 'card' },
      h('div', { class: 'card-head' }, h('h3', { text: 'Steps' }), h('span', { class: 'small muted', text: 'Hedera Testnet' })),
      h('div', { class: 'card-body' }, timeline)),
    h('div', { class: 'stack sticky' },
      h('div', { class: 'card card-pad' },
        h('p', { class: 'eyebrow', text: 'Agent' }),
        h('h2', { class: 'r-name', style: { marginTop: '4px' }, text: o.name }),
        h('p', { class: 'small muted', text: `${sourceLabel(o.source)}${o.network ? ` · ${o.network}` : ''}` }),
        h('div', { class: 'r-tags' }, top ? gradeTag(top.skill.grade) : null, h('span', { class: 'tag neutral', text: `score ${r.score.toFixed(1)}` }), o.live ? h('span', { class: 'tag sage', text: `live · ${o.latencyMs} ms` }) : null),
        h('div', { class: 'stack', style: { marginTop: '20px' } },
          h('div', { class: 'field' }, h('label', { for: 'tool', text: 'Tool (seen by the probe)' }), select, desc),
          h('div', { class: 'field' }, h('label', { for: 'args', text: 'Arguments (JSON)' }), args),
          err,
          quoteBtn)),
      h('p', { class: 'small muted', text: `The buyer is ${BUYER}, the demo customer agent. It pays from its own Hedera account through the same code its trading run uses.` }))));
}

function prefill(t) {
  const schema = t?.inputSchema ?? {};
  const out = {};
  for (const k of schema.required ?? []) {
    const p = schema.properties?.[k] ?? {};
    const type = Array.isArray(p.type) ? p.type[0] : p.type;
    out[k] = p.default ?? (p.enum?.[0]) ?? ({ string: '', number: 0, integer: 0, boolean: false, array: [], object: {} }[type] ?? '');
  }
  return out;
}

function reset() {
  steps = {};
  current = undefined;
  for (const [k] of ORDER) steps[k] = { status: 'pending' };
  steps.pay.text = `Paid by ${BUYER} from its own Hedera account.`;
  steps.verify.text = 'Myana reads the transfer from the mirror node.';
  steps.call.text = 'Myana calls the agent’s tool.';
  steps.receipt.text = 'Written to the ledger; evidence for the next ranking.';
  draw();
}

function setStep(key, patch) {
  steps[key] = { ...steps[key], ...patch };
  draw();
  flash(timeline, key);
}

function draw() {
  if (!timeline) return;
  const providerHbar = Number(current?.quote?.breakdown?.providerHbar ?? 0);
  const visible = ORDER.filter(([k]) => k !== 'provider' || providerHbar > 0 || steps.provider.status !== 'pending');
  clear(timeline, visible.map(([k, title]) => {
    const s = steps[k];
    return tl({ key: k, title, ...s });
  }));
}

function quoteBody(q) {
  const providerHbar = Number(q.breakdown?.providerHbar ?? 0);
  const fee = Number(q.breakdown?.myanaFeeHbar ?? q.amountHbar);
  return h('div', {},
    h('div', { class: 'breakdown' },
      h('span', { text: 'Provider price' }), h('span', { class: 'r', text: hbar(providerHbar) }),
      h('span', { text: 'Myana fee' }), h('span', { class: 'r', text: hbar(fee) }),
      h('span', { class: 'total', text: 'Total' }), h('span', { class: 'r total', text: hbar(q.amountHbar) })),
    h('dl', { class: 'kv', style: { marginTop: '12px' } },
      h('dt', { text: 'Pay to' }), h('dd', {}, link(`https://hashscan.io/testnet/account/${q.payTo.accountId}`, q.payTo.accountId), ' ', h('span', { class: 'mono muted', title: q.payTo.evmAddress, text: middle(q.payTo.evmAddress, 6, 4) })),
      q.provider ? [h('dt', { text: 'Provider' }), h('dd', {}, h('span', { class: 'mono', title: q.provider.payTo, text: middle(String(q.provider.payTo), 10, 6) }), q.provider.ens ? h('span', { class: 'muted', text: `  ${q.provider.ens}` }) : null, h('span', { class: 'muted small', text: `  paid by Myana over x402 on ${q.provider.network}` }))] : null,
      h('dt', { text: 'Quote' }), h('dd', { class: 'mono', title: q.quoteId, text: middle(q.quoteId, 8, 4) }),
      h('dt', { text: 'Expires' }), h('dd', { text: `${when(q.expiresAt)} (10 minutes)` })),
    providerHbar === 0 ? h('p', { class: 'small muted', style: { marginTop: '8px' }, text: 'This provider asks no x402 payment, so its part is 0.' }) : h('p', { class: 'small muted', style: { marginTop: '8px' }, text: 'Myana forwards the provider part after verifying your payment.' }));
}

function payBody(q) {
  const shut = locked();
  const btn = h('button', { class: 'btn primary', type: 'button', disabled: shut }, shut ? 'Operator only' : `Pay as ${BUYER}`);
  btn.addEventListener('click', () => { btn.disabled = true; pay(); });
  const bal = q.buyer?.accountId ? `${q.buyer.accountId} holds ${hbar(q.buyer.balanceHbar, 4)}` : 'buyer account not found';
  const row = h('div', { class: 'row wrapit' }, btn, h('span', { class: 'small muted', text: `${hbar(q.quote.amountHbar)} on Hedera Testnet · ${bal}` }));
  return shut ? h('div', { class: 'stack' }, row, h('p', { class: 'small muted', text: LOCKED_NOTE })) : row;
}

async function pay() {
  const c = current;
  if (!c) return;
  setStep('pay', { status: 'running', body: undefined, text: `Sending ${hbar(c.quote.amountHbar)} from ${BUYER}…` });
  try {
    await stream('/pay', { quoteId: c.quote.quoteId, id: c.id, tool: c.tool, arguments: c.args }, ev => {
      if (ev.type === 'error') { failRunning(ev.message); return; }
      if (ev.type !== 'step' || ev.key === 'quote') return;
      const links = ev.url ? [{ label: ev.key === 'pay' && ev.tx ? `payment ${middle(ev.tx, 10, 8)} on HashScan` : ev.key === 'verify' ? 'mirror node record on HashScan' : 'HashScan', url: ev.url }] : [];
      const lines = undefined;
      if (ev.key === 'result') { setStep('result', { status: 'done', text: undefined, body: untrusted(ev.result) }); return; }
      if (ev.key === 'receipt') { setStep('receipt', { status: 'done', text: undefined, body: receiptBody(ev) }); return; }
      setStep(ev.key, { status: ev.status, text: ev.text, links, lines });
    }, operatorHeaders());
  } catch (e) { failRunning(e.message); }
  loadLedgers();
  window.dispatchEvent(new Event('myana:changed'));
}

window.addEventListener('myana:operator', () => {
  if (current && steps.pay?.status === 'ready') { steps.pay = { ...steps.pay, body: payBody(current) }; draw(); }
});

function failRunning(message) {
  const k = Object.keys(steps).find(x => steps[x].status === 'running' || steps[x].status === 'ready') ?? 'pay';
  setStep(k, { status: 'error', text: message, body: undefined });
}

function receiptBody(ev) {
  const r = ev.receipt ?? {};
  const grade = r.outcome === 'completed' ? (r.anchored ? 'proven' : 'probed') : undefined;
  return h('div', { class: 'stack' },
    h('dl', { class: 'kv' },
      h('dt', { text: 'Receipt' }), h('dd', { class: 'mono', text: r.id ?? '—' }),
      h('dt', { text: 'Outcome' }), h('dd', { text: r.outcome ?? '—' }),
      h('dt', { text: 'Anchored' }), h('dd', { text: r.anchored ? 'yes, on Hedera' : 'not yet (./bin/myana anchor publishes it)' })),
    grade ? h('div', { class: 'row small' }, 'This agent’s skill is now', gradeTag(grade), h('span', { class: 'muted', text: r.anchored ? '' : 'and becomes proven once anchored.' })) : h('p', { class: 'small muted', text: ev.text }));
}

async function loadLedgers() {
  if (!ledgerBox.childElementCount) clear(ledgerBox, h('div', { class: 'card card-pad' }, skeleton(4)));
  try {
    const [m, receipts] = await Promise.all([get('/money'), get('/receipts')]);
    clear(ledgerBox,
      h('h2', { class: 'h-sec', style: { marginBottom: '14px' }, text: 'Money' }),
      h('div', { class: 'totals' },
        total('Revenue', `+${hbar(m.revenueHbar)}`, 'brokerage fees paid to Myana', 'sign-pos'),
        total('Costs', `−${hbar(m.costHbar)}`, 'HCS message fees Myana pays', 'sign-neg'),
        total('Net', signedHbar(m.netHbar), 'revenue minus costs', m.netHbar >= 0 ? 'sign-pos' : 'sign-neg')),
      h('div', { class: 'card table-card', style: { marginTop: '16px' } }, moneyTable(m.entries)),
      h('h2', { class: 'h-sec', style: { margin: '40px 0 14px' }, text: 'Receipts' }),
      h('div', { class: 'card table-card' }, receiptsTable(receipts)));
  } catch (e) { clear(ledgerBox, notice(`Could not read the ledgers: ${e.message}`)); }
}

const total = (k, v, d, cls) => h('div', { class: 'card total-box' }, h('div', { class: 'eyebrow', text: k }), h('div', { class: `v ${cls}`, text: v }), h('div', { class: 'small muted', text: d }));

function moneyTable(rows) {
  if (!rows.length) return empty('No money yet', 'Paid calls add revenue; anchoring adds costs.');
  return h('div', { class: 'table-scroll' }, h('table', {},
    h('thead', {}, h('tr', {}, h('th', { text: 'When' }), h('th', { text: 'Kind' }), h('th', { text: 'What' }), h('th', { class: 'r', text: 'HBAR' }), h('th', { text: 'Transaction' }), h('th', { text: 'Anchored' }))),
    h('tbody', {}, rows.map(e => h('tr', {},
      h('td', { class: 'num small', text: when(e.at) }),
      h('td', {}, h('span', { class: `tag ${e.kind === 'revenue' ? 'sage' : 'brass'}`, text: e.kind })),
      h('td', { text: e.what }),
      h('td', { class: `r num ${e.kind === 'revenue' ? 'sign-pos' : 'sign-neg'}`, text: `${e.kind === 'revenue' ? '+' : '−'}${Number(e.amountHbar.toFixed(8))}` }),
      h('td', {}, hashLink(e.tx, e.url, 10, 6)),
      h('td', { class: 'small' }, e.anchor ? link(e.anchor.url, `#${e.anchor.sequence}`) : h('span', { class: 'muted', text: 'local' })))))));
}

function receiptsTable(rows) {
  if (!rows.length) return empty('No receipts yet', 'Every call through Myana writes one.');
  return h('div', { class: 'table-scroll' }, h('table', {},
    h('thead', {}, h('tr', {}, h('th', { text: 'Receipt' }), h('th', { text: 'When' }), h('th', { text: 'Agent' }), h('th', { text: 'Action' }), h('th', { text: 'Outcome' }), h('th', { text: 'Grade effect' }), h('th', { text: 'Anchored' }))),
    h('tbody', {}, rows.map(r => h('tr', {},
      h('td', { class: 'mono small', text: r.id }),
      h('td', { class: 'num small', text: when(r.at) }),
      h('td', { class: 'small', title: r.providerId, text: middle(r.providerId, 22, 10) }),
      h('td', { class: 'mono small', text: r.action }),
      h('td', { class: 'small', text: r.outcome }),
      h('td', {}, r.grade ? gradeTag(r.grade) : h('span', { class: 'tag grade none', text: 'no evidence' })),
      h('td', { class: 'small' }, r.anchor ? link(r.anchor.url, `#${r.anchor.sequence}`) : h('span', { class: 'muted', text: 'local' })))))));
}
