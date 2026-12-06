// Agents: bring your own agent, then Myana's trading agent as a live example.
import { get, stream } from './api.js';
import { LOCKED_NOTE, locked, operatorHeaders } from './operator.js';
import { clear, empty, flash, h, hashLink, hbar, link, middle, notice, skeleton, tl, when } from './ui.js';

const ORDER = [
  ['agent', 'Find a price agent', 'Searches Myana for one.'],
  ['fee', 'Pay Myana’s fee', 'Pays Myana’s fee.'],
  ['call', 'Get the price', 'Asks the price agent.'],
  ['risk', 'Risk check', ''],
  ['oracle', 'Check the price', 'Checks the price against an oracle.'],
  ['model', 'Ask the model', 'Asks the model: buy or skip.'],
  ['limits', 'Apply limits', 'Keeps the trade inside its limits.'],
  ['swap', 'Swap', 'Swaps on SaucerSwap.'],
  ['anchor', 'Record the decision', 'Records the decision on Hedera.'],
  ['status', 'Update ENS', 'Updates its ENS status.'],
];
let root, customerBox, runBox, historyBox, connectBox, timeline, controls, runNote;
let steps = {}, running = false, needsApproval = false, limits;

export function showAgents(el) {
  if (!root) {
    root = el;
    connectBox = h('div');
    customerBox = h('div');
    runBox = h('div', { class: 'gap-top' });
    historyBox = h('div', { class: 'gap-top' });
    clear(root,
      h('div', { class: 'page-head hero' }, h('div', {},
        h('h1', { class: 'h-page', id: 'h-agents', text: 'Bring your agent to Myana' }),
        h('p', { text: 'Let your agent find, pay and call other agents.' }))),
      connectBox,
      h('section', { class: 'example' },
        h('div', { class: 'example-head' },
          h('h2', { class: 'h-sec', text: 'Example: Myana’s trading agent' }),
          h('p', { class: 'muted', text: 'A live agent that hires other agents through Myana before it trades.' })),
        customerBox, runBox, historyBox));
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
    clear(customerBox, notice(`Could not load the agent: ${e.message}`));
    if (controls && !running) renderControls();
  }
}

function customerCard(c) {
  return h('article', { class: 'card' },
    h('div', { class: 'card-head' },
      h('div', {}, h('h2', { class: 'r-name', text: c.name })),
      h('div', { class: 'keyline' }, 'One key', c.key ? h('span', { class: 'mono', title: c.key, text: middle(c.key, 6, 4) }) : h('span', { text: 'not created' }))),
    h('div', { class: 'card-body' },
      h('div', { class: 'trio', 'aria-label': 'How one key spans three networks' },
        h('div', {}, h('span', { class: 't', text: 'ENS identity' }), h('span', { class: 'd', text: 'Its name and status' })),
        h('div', {}, h('span', { class: 't', text: 'Bloxchain permissions' }), h('span', { class: 'd', text: 'What it is allowed to do' })),
        h('div', {}, h('span', { class: 't', text: 'Hedera money' }), h('span', { class: 'd', text: 'Its money and its records' }))),
      h('div', { class: 'grid-3', style: { marginTop: '20px' } }, ensCol(c.ens), governCol(c.governed), hederaCol(c.hedera))));
}

const failed = part => notice(part.note ?? 'unavailable');

function ensCol(e) {
  return h('div', { class: 'col' },
    h('h4', {}, 'ENS name', e.ok ? link(e.url, 'ENS app ↗') : null),
    !e.ok ? failed(e) : [
      e.records.length ? ['agent-status', 'agent-context'].map(k => e.records.find(r => r.key === k)).filter(Boolean).map(r => h('div', { class: 'record' },
        h('div', { class: 'rk', text: r.key }),
        h('div', { text: r.value.length > 260 ? `${r.value.slice(0, 259)}…` : r.value }))) : h('p', { class: 'small muted', text: 'No status yet.' }),
      e.address ? h('div', { class: 'k', text: 'address' }) : null,
      e.address ? h('div', { class: 'v' }, link(`https://sepolia.etherscan.io/address/${e.address}`, middle(e.address, 8, 6), { mono: true })) : null,
    ]);
}

function governCol(g) {
  return h('div', { class: 'col' },
    h('h4', {}, 'Governed account', g.ok ? link(g.url, 'Etherscan ↗') : null),
    !g.ok ? failed(g) : [
      h('div', { class: 'v' }, link(g.url, middle(g.account, 10, 6), { mono: true }), null),
      h('div', { class: 'k', text: 'Agent can' }),
      h('div', { class: 'role' }, g.agent.roles.length ? g.agent.roles.map(r => h('span', { class: 'tag sage mono', text: r })) : h('span', { class: 'small muted', text: 'none yet' })),
      h('div', { class: 'k', text: 'Owner can' }),
      h('div', { class: 'role' }, g.owner.roles.map(r => h('span', { class: 'tag neutral mono', text: r.replace('_ROLE', '') }))),
      h('div', { class: 'k', text: 'Only allowed change' }),
      h('div', { class: 'record' },
        h('div', {}, `Its ENS ${g.policy.key} record`),
        h('div', { style: { marginTop: '4px' } }, g.policy.targets.length ? g.policy.targets.map(t => link(`https://sepolia.etherscan.io/address/${t}`, middle(t, 8, 6), { mono: true })) : h('span', { class: 'muted', text: 'not set yet' }))),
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
      h('p', { class: 'small muted', style: { marginTop: '10px' }, text: 'Pays fees and trades from here.' }),
    ]);
}

function renderRun() {
  timeline = h('ol', { class: 'timeline', 'aria-live': 'polite' });
  controls = h('div', { class: 'card card-pad sticky' }, skeleton(3));
  runNote = h('div', { id: 'run-note' });
  resetSteps();
  clear(runBox,
    h('h3', { class: 'h-sub', text: 'Watch it run' }),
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
    h('div', { class: 'notice' }, h('span', {}, 'The agent spends from its own testnet account.')),
    h('div', { class: 'limits' },
      [['Base', l.baseHbar], ['Per trade', l.maxHbar], ['Daily', l.dailyHbar], ['Auto-approve', l.autoHbar]].map(([k, v]) => h('div', {}, h('div', { class: 'k', text: k }), h('div', { class: 'v', text: `${v} HBAR` })))),
    h('div', { class: 'row' },
      h('button', { class: 'btn primary', type: 'button', onclick: () => { confirm.hidden = true; real.disabled = false; run(true, false); } }, 'Confirm and run'),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => { confirm.hidden = true; real.disabled = false; } }, 'Cancel')));
  clear(controls,
    h('span', { class: 'tag green', text: 'Trading agent' }),
    h('h3', { class: 'h-sec', style: { marginTop: '10px' }, text: 'Buy SAUCE with HBAR, or skip' }),
    h('p', { class: 'small muted', style: { marginTop: '6px' }, text: 'A dry run spends nothing.' }),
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
      h('h3', { class: 'h-sub', text: 'Decision history' }),
      h('div', { class: 'card table-card' }, rows.length ? h('div', { class: 'table-scroll' }, h('table', {},
        h('thead', {}, h('tr', {}, h('th', { text: 'Decision' }), h('th', { text: 'When' }), h('th', { text: 'Status' }), h('th', { text: 'Action' }), h('th', { text: 'Why' }), h('th', { text: 'Swap' }), h('th', { text: 'Recorded' }))),
        h('tbody', {}, rows.map(r => h('tr', {},
          h('td', { class: 'mono small', text: r.id }),
          h('td', { class: 'num small', text: when(r.at) }),
          h('td', {}, h('span', { class: `tag ${r.status === 'success' ? 'sage' : r.status === 'skipped' ? 'neutral' : 'brass'}`, text: r.status })),
          h('td', { class: 'small', text: r.action === 'buy' ? `buy ${r.amountHbar} HBAR` : 'skip' }),
          h('td', { class: 'small', text: r.reason ? (r.reason.length > 120 ? `${r.reason.slice(0, 119)}…` : r.reason) : '' }),
          h('td', { class: 'small' }, r.tx ? hashLink(r.tx, r.url, 8, 4) : h('span', { class: 'muted', text: '—' })),
          h('td', { class: 'small' }, r.anchor ? link(r.anchor.url, `#${r.anchor.sequence}`) : h('span', { class: 'muted', text: '—' }))))))) : empty('No decisions yet', 'Runs show up here.')));
  } catch (e) { clear(historyBox, notice(`Could not load decisions: ${e.message}`)); }
}

const TOOL_NOTE = { find_agents: 'Search and rank', inspect_agent: 'See the evidence', call_agent: 'Quote, pay, call' };

async function renderConnect() {
  let m;
  try { m = await get('/mcp'); } catch (e) { clear(connectBox, notice(`Could not load the connection details: ${e.message}`)); return; }
  clear(connectBox, h('div', { class: 'bring' },
    h('article', { class: 'card bring-card' },
      h('span', { class: 'tag green', text: 'Connect' }),
      h('h3', { class: 'h-sec', text: 'Connect your agent to Myana' }),
      h('div', { class: 'field' }, h('span', { class: 'label', text: 'Endpoint' }), h('div', { class: 'snippet', text: m.url })),
      h('div', { class: 'field' }, h('span', { class: 'label', text: 'Tools' }),
        h('ul', { class: 'bring-tools' }, m.tools.map(t => h('li', {}, h('span', { class: 'mono', text: t.name }), h('span', { class: 'muted', text: TOOL_NOTE[t.name] ?? '' }))))),
      h('div', { class: 'field' }, h('span', { class: 'label', text: 'A paid call' }),
        h('ol', { class: 'steps-4' },
          h('li', { text: 'Get a quote.' }),
          h('li', { text: 'Pay it in HBAR.' }),
          h('li', { text: 'Send the payment reference.' }),
          h('li', { text: 'Get the answer and a receipt.' })))),
    h('article', { class: 'card bring-card' },
      h('span', { class: 'tag neutral', text: 'Deploy' }),
      h('h3', { class: 'h-sec', text: 'Deploy your own agent' }),
      h('p', { class: 'muted', text: 'Launch an agent with its own ENS name, spending limits and Hedera account.' }),
      h('ul', { class: 'bring-perks' }, ['ENS name', 'Spending limits', 'Hedera account'].map(t => h('li', {}, h('span', { class: 'tag sage', text: '✓' }), t))),
      h('div', { class: 'bring-foot' }, h('button', { class: 'btn primary', type: 'button', disabled: true }, 'Connect wallet')))));
}
