// Agents: the reference customer (ENS identity, Bloxchain permissions, Hedera money), a live run, history, and how to connect.
import { get, stream } from './api.js';
import { LOCKED_NOTE, locked, operatorHeaders } from './operator.js';
import { clear, empty, flash, h, hashLink, hbar, link, middle, notice, skeleton, tl, when } from './ui.js';

const ORDER = [
  ['agent', 'Find a price agent', 'Myana’s own search for a live HBAR price agent.'],
  ['fee', 'Pay Myana’s fee', 'From the agent’s own Hedera account; checked on the mirror node.'],
  ['call', 'Call the price agent', 'Only numbers are read from the answer.'],
  ['risk', 'Risk check', ''],
  ['oracle', 'Oracle cross-check', 'Chainlink HBAR/USD on Hedera against the agent’s price.'],
  ['model', 'Model proposal', 'A language model proposes buy or skip, a size and a reason.'],
  ['limits', 'Limits applied', 'Fixed rules the model cannot override.'],
  ['swap', 'Swap', 'HBAR for SAUCE on SaucerSwap, from the agent’s account.'],
  ['anchor', 'Decision anchored on Hedera', 'Its hash on the HCS topic.'],
  ['status', 'Status published to ENS', 'Through the governed account that allows only this.'],
];
let root, customerBox, runBox, historyBox, connectBox, timeline, controls, runNote;
let steps = {}, running = false, needsApproval = false, limits;

export function showAgents(el) {
  if (!root) {
    root = el;
    customerBox = h('div');
    runBox = h('div', { class: 'gap-top' });
    historyBox = h('div', { class: 'gap-top' });
    connectBox = h('div', { class: 'gap-top' });
    clear(root,
      h('div', { class: 'page-head' }, h('div', {},
        h('h1', { class: 'h-page', id: 'h-agents', text: 'The customer side' }),
        h('p', { text: 'dca.myana-agents.eth is a real customer of Myana. One key gives it a public identity on ENS, permissions it cannot exceed on Bloxchain, and its own money on Hedera.' }))),
      customerBox, runBox, historyBox, connectBox);
    renderRun();
    renderConnect();
  }
  loadCustomer();
  loadHistory();
}

async function loadCustomer() {
  if (!customerBox.childElementCount) clear(customerBox, h('div', { class: 'card card-pad' }, skeleton(5)));
  try {
    const c = await get('/customer');
    limits = c.limits;
    clear(customerBox, customerCard(c));
    if (controls && !running) renderControls();
  } catch (e) {
    clear(customerBox, notice(`Could not read the customer: ${e.message}`));
    if (controls && !running) renderControls();
  }
}

function customerCard(c) {
  return h('article', { class: 'card' },
    h('div', { class: 'card-head' },
      h('div', {}, h('p', { class: 'eyebrow', text: 'Reference customer' }), h('h2', { class: 'r-name', style: { marginTop: '2px' }, text: c.name })),
      h('div', { class: 'keyline' }, 'One key', c.key ? h('span', { class: 'mono', title: c.key, text: middle(c.key, 6, 4) }) : h('span', { text: 'not created' }), 'spans all three')),
    h('div', { class: 'card-body' },
      h('div', { class: 'trio', 'aria-label': 'How one key spans three networks' },
        h('div', {}, h('span', { class: 't', text: 'ENS identity' }), h('span', { class: 'd', text: 'who it is and what it is doing · Sepolia' })),
        h('div', {}, h('span', { class: 't', text: 'Bloxchain permissions' }), h('span', { class: 'd', text: 'what its key may change · Sepolia' })),
        h('div', {}, h('span', { class: 't', text: 'Hedera money' }), h('span', { class: 'd', text: 'pays fees, trades, leaves an audit trail · Testnet' }))),
      h('div', { class: 'grid-3', style: { marginTop: '20px' } }, ensCol(c.ens), governCol(c.governed), hederaCol(c.hedera))));
}

const failed = part => notice(part.note ?? 'unavailable');

function ensCol(e) {
  return h('div', { class: 'col' },
    h('h4', {}, 'ENS records', e.ok ? link(e.url, 'ENS app ↗') : null),
    !e.ok ? failed(e) : [
      e.records.length ? ['agent-status', 'agent-context'].map(k => e.records.find(r => r.key === k)).filter(Boolean).map(r => h('div', { class: 'record' },
        h('div', { class: 'rk', text: r.key }),
        h('div', { text: r.value.length > 260 ? `${r.value.slice(0, 259)}…` : r.value }))) : h('p', { class: 'small muted', text: 'No agent records.' }),
      e.address ? h('div', { class: 'k', text: 'address' }) : null,
      e.address ? h('div', { class: 'v' }, link(`https://sepolia.etherscan.io/address/${e.address}`, middle(e.address, 8, 6), { mono: true })) : null,
    ]);
}

function governCol(g) {
  return h('div', { class: 'col' },
    h('h4', {}, 'Governed account', g.ok ? link(g.url, 'Etherscan ↗') : null),
    !g.ok ? failed(g) : [
      h('div', { class: 'v' }, link(g.url, middle(g.account, 10, 6), { mono: true }), h('span', { class: 'small muted', text: g.officialClone ? '  official BasicAccount clone' : '' })),
      h('div', { class: 'k', text: 'agent key roles' }),
      h('div', { class: 'role' }, g.agent.roles.length ? g.agent.roles.map(r => h('span', { class: 'tag sage mono', text: r })) : h('span', { class: 'small muted', text: 'none yet' })),
      h('div', { class: 'k', text: 'owner roles' }),
      h('div', { class: 'role' }, g.owner.roles.map(r => h('span', { class: 'tag neutral mono', text: r.replace('_ROLE', '') }))),
      h('div', { class: 'k', text: 'the one-call policy' }),
      h('div', { class: 'record' },
        h('div', {}, 'The agent may make the account call ', h('span', { class: 'mono', text: g.policy.fn }), ' on one target only:'),
        h('div', { style: { marginTop: '4px' } }, g.policy.targets.length ? g.policy.targets.map(t => link(`https://sepolia.etherscan.io/address/${t}`, middle(t, 8, 6), { mono: true })) : h('span', { class: 'muted', text: 'no target yet' }), h('span', { class: 'small muted', text: ` the ${g.policy.name} resolver, key ${g.policy.key}` }))),
    ]);
}

function hederaCol(a) {
  return h('div', { class: 'col' },
    h('h4', {}, 'Hedera account', a.ok ? link(a.url, 'HashScan ↗') : null),
    !a.ok ? failed(a) : [
      h('div', { class: 'v' }, link(a.url, a.accountId), h('span', { class: 'small muted mono', title: a.address, text: `  ${middle(a.address, 6, 4)}` })),
      h('div', { class: 'balances' },
        h('div', {}, h('div', { class: 'k', text: 'HBAR' }), h('div', { class: 'v', text: Number(a.balanceHbar.toFixed(4)).toLocaleString('en-US') })),
        h('div', {}, h('div', { class: 'k', text: 'SAUCE' }), h('div', { class: 'v', text: a.associated ? Number(a.sauce.toFixed(2)).toLocaleString('en-US') : '—' }))),
      h('p', { class: 'small muted', style: { marginTop: '10px' }, text: a.associated ? 'SAUCE associated. Pays Myana’s fee, gas and swaps from here.' : 'SAUCE not associated yet; the first real run associates it.' }),
    ]);
}

function renderRun() {
  timeline = h('ol', { class: 'timeline', 'aria-live': 'polite' });
  controls = h('div', { class: 'card card-pad sticky' }, skeleton(3));
  runNote = h('div', { id: 'run-note' });
  resetSteps();
  clear(runBox,
    h('h2', { class: 'h-sec', style: { marginBottom: '14px' }, text: 'Run now' }),
    h('div', { class: 'split' },
      h('div', { class: 'card' },
        h('div', { class: 'card-head' }, h('h3', { text: 'Steps' }), h('span', { class: 'small muted', id: 'run-mode', text: 'Not started' })),
        h('div', { class: 'card-body' }, timeline)),
      controls));
}

function resetSteps() {
  steps = {};
  for (const [k, , d] of ORDER) steps[k] = { status: 'pending', text: d };
  draw();
}

function draw() {
  clear(timeline, ORDER.filter(([k]) => k !== 'risk' || steps.risk.status !== 'pending').map(([k, title]) => tl({ key: k, title, ...steps[k] })));
}

function setStep(key, patch) {
  if (!steps[key]) return;
  steps[key] = { ...steps[key], ...patch };
  draw();
  flash(timeline, key);
}

function renderControls() {
  const l = limits ?? { baseHbar: 1, maxHbar: 3, dailyHbar: 5, autoHbar: 2 };
  const confirm = h('div', { class: 'confirm', hidden: true });
  const dry = h('button', { class: 'btn ghost', type: 'button', onclick: () => run(false, false) }, 'Dry run');
  const shut = locked();
  const real = h('button', { class: 'btn primary', type: 'button', disabled: shut, onclick: () => { confirm.hidden = false; real.disabled = true; confirm.querySelector('button')?.focus(); } }, shut ? 'Operator only' : 'Run for real');
  clear(confirm,
    h('div', { class: 'notice' }, h('span', {}, 'This sends testnet transactions from the agent’s own account: Myana’s fee, a swap if the decision is buy, the HCS message and a Sepolia status update.')),
    h('div', { class: 'limits' },
      [['Base', l.baseHbar], ['Per trade', l.maxHbar], ['Daily', l.dailyHbar], ['Auto-approve', l.autoHbar]].map(([k, v]) => h('div', {}, h('div', { class: 'k', text: k }), h('div', { class: 'v', text: `${v} HBAR` })))),
    h('div', { class: 'row' },
      h('button', { class: 'btn primary', type: 'button', onclick: () => { confirm.hidden = true; real.disabled = false; run(true, false); } }, 'Confirm and run'),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => { confirm.hidden = true; real.disabled = false; } }, 'Cancel')));
  clear(controls,
    h('p', { class: 'eyebrow', text: 'DCA agent' }),
    h('h3', { class: 'h-sec', style: { marginTop: '4px' }, text: 'Buy SAUCE with a little HBAR, or skip' }),
    h('p', { class: 'small muted', style: { marginTop: '6px' }, text: 'Runs the same code as ./bin/myana defi. A dry run spends nothing; the price lookup is a free preview.' }),
    h('div', { class: 'row', style: { marginTop: '16px' } }, dry, real),
    shut ? h('p', { class: 'small muted', style: { marginTop: '10px' }, text: LOCKED_NOTE }) : null,
    confirm,
    runNote);
}

async function run(execute, approve) {
  if (running) return;
  running = true;
  needsApproval = false;
  for (const b of controls.querySelectorAll('button')) b.disabled = true;
  document.getElementById('run-mode').textContent = execute ? (approve ? 'Real run, approved' : 'Real run') : 'Dry run';
  clear(runNote);
  resetSteps();
  try {
    await stream('/defi/run', { execute, approve }, ev => {
      if (ev.type === 'step') setStep(ev.key, { status: ev.status, text: ev.text, lines: ev.lines, links: ev.links, quote: ev.quote });
      else if (ev.type === 'refused') note(notice(`Refused: ${ev.text}`));
      else if (ev.type === 'approval') { needsApproval = true; approval(ev); }
      else if (ev.type === 'done') note(doneNote(ev));
      else if (ev.type === 'error') note(notice(`Stopped: ${ev.message}`));
    }, execute ? operatorHeaders() : undefined);
  } catch (e) { note(notice(`Stopped: ${e.message}`)); }
  running = false;
  if (!needsApproval) renderControls();
  loadHistory();
  loadCustomer();
  window.dispatchEvent(new Event('myana:changed'));
}

const note = el => clear(runNote, h('div', { style: { marginTop: '16px' } }, el));

function doneNote(ev) {
  if (ev.refused) return notice(`Refused: ${ev.refused}`);
  const d = ev.decision;
  const what = d ? (d.action === 'buy' ? `buy ${d.amountHbar} HBAR of SAUCE` : 'skip') : 'done';
  return notice(ev.dry ? `Dry run finished: the decision would be ${what}. Nothing was spent.` : `Run finished: ${what}${ev.record ? `, decision ${ev.record}` : ''}.`, true);
}

function approval(ev) {
  const btn = h('button', { class: 'btn primary', type: 'button', onclick: () => run(true, true) }, `Approve ${ev.amountHbar} HBAR and run`);
  const cancel = h('button', { class: 'btn ghost', type: 'button', onclick: () => renderControls() }, 'Not now');
  note(h('div', { class: 'stack' }, notice(ev.text), h('div', { class: 'row' }, btn, cancel)));
}

window.addEventListener('myana:operator', () => { if (controls && !running && !needsApproval) renderControls(); });

async function loadHistory() {
  if (!historyBox.childElementCount) clear(historyBox, h('div', { class: 'card card-pad' }, skeleton(3)));
  try {
    const rows = await get('/decisions');
    clear(historyBox,
      h('h2', { class: 'h-sec', style: { marginBottom: '14px' }, text: 'Decision history' }),
      h('div', { class: 'card table-card' }, rows.length ? h('div', { class: 'table-scroll' }, h('table', {},
        h('thead', {}, h('tr', {}, h('th', { text: 'Decision' }), h('th', { text: 'When' }), h('th', { text: 'Status' }), h('th', { text: 'Action' }), h('th', { text: 'Why (last rule)' }), h('th', { text: 'Swap' }), h('th', { text: 'Anchored' }))),
        h('tbody', {}, rows.map(r => h('tr', {},
          h('td', { class: 'mono small', text: r.id }),
          h('td', { class: 'num small', text: when(r.at) }),
          h('td', {}, h('span', { class: `tag ${r.status === 'success' ? 'sage' : r.status === 'skipped' ? 'neutral' : 'brass'}`, text: r.status })),
          h('td', { class: 'small', text: r.action === 'buy' ? `buy ${r.amountHbar} HBAR` : 'skip' }),
          h('td', { class: 'small', text: r.reason ? (r.reason.length > 120 ? `${r.reason.slice(0, 119)}…` : r.reason) : '' }),
          h('td', { class: 'small' }, r.tx ? hashLink(r.tx, r.url, 8, 4) : h('span', { class: 'muted', text: '—' })),
          h('td', { class: 'small' }, r.anchor ? link(r.anchor.url, `#${r.anchor.sequence}`) : h('span', { class: 'muted', text: 'local' }))))))) : empty('No decisions yet', 'A dry run that skips, or any real run, is logged here.')));
  } catch (e) { clear(historyBox, notice(`Could not read the decisions log: ${e.message}`)); }
}

async function renderConnect() {
  let m;
  try { m = await get('/mcp'); } catch (e) { clear(connectBox, notice(`Could not read the MCP details: ${e.message}`)); return; }
  const stdio = `{ "mcpServers": { "myana": ${JSON.stringify(m.stdio).replace(/,/g, ', ').replace(/:/g, ': ')} } }`;
  clear(connectBox, h('div', { class: 'grid-2' },
    h('article', { class: 'card card-pad' },
      h('p', { class: 'eyebrow', text: 'Bring your own agent' }),
      h('h3', { class: 'h-sec', style: { marginTop: '4px' }, text: 'Use Myana from any MCP client' }),
      h('div', { class: 'field', style: { marginTop: '16px' } }, h('span', { class: 'label', text: 'Streamable HTTP endpoint' }), h('div', { class: 'snippet', text: m.url })),
      h('div', { class: 'field', style: { marginTop: '12px' } }, h('span', { class: 'label', text: 'stdio config' }), h('div', { class: 'snippet', text: stdio })),
      h('div', { class: 'field', style: { marginTop: '16px' } }, h('span', { class: 'label', text: 'Tools' }),
        h('ul', { class: 'stack small', style: { gap: '6px' } }, m.tools.map(t => h('li', {}, h('span', { class: 'mono', style: { fontWeight: '600' }, text: t.name }), h('span', { class: 'muted', text: `  ${t.description}` }))))),
      h('div', { class: 'field', style: { marginTop: '16px' } }, h('span', { class: 'label', text: 'Paying for a call' }),
        h('ol', { class: 'steps-4' },
          h('li', { text: 'find_agents, then call_agent without payment: you get a quote.' }),
          h('li', { text: 'Send amountHbar to payTo.evmAddress on Hedera Testnet.' }),
          h('li', { text: 'call_agent again with payment { quoteId, tx }.' }),
          h('li', { text: 'Myana verifies, calls, and returns the answer and a receipt.' }))),
      h('p', { class: 'small muted', style: { marginTop: '16px' } }, 'A small buyer agent to copy: ', h('span', { class: 'mono', text: 'examples/buyer-agent' }))),
    h('article', { class: 'card card-pad muted-card' },
      h('p', { class: 'eyebrow', text: 'Next' }),
      h('h3', { class: 'h-sec', style: { marginTop: '4px' }, text: 'Deploy your own agent' }),
      h('p', { class: 'muted', style: { marginTop: '8px' }, text: 'Give your agent the same three parts as dca: an ENS name, a governed account that limits its key, and a Hedera account that pays. Not built yet.' }))));
}
