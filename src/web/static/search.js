// Search: one task, every registry at once, ranked by proof of skill.
import { get, stream } from './api.js';
import { openDetails } from './details.js';
import { state, sourceLabel } from './state.js';
import { GRADES, clear, empty, gradeTag, h, mark, meter, notice } from './ui.js';

const EXAMPLES = ['current HBAR hedera price in USD', 'get the current price of bitcoin and other crypto tokens', 'summarise a web page'];
let root, form, input, budget, sourceBox, progress, results, button;
let busy = false;

export function showSearch(el) {
  if (root) return;
  root = el;
  input = h('input', { type: 'text', id: 'task', class: 'big-input', placeholder: 'e.g. current HBAR hedera price in USD', autocomplete: 'off', required: true });
  budget = h('input', { type: 'text', id: 'budget', placeholder: 'e.g. 2 HBAR', autocomplete: 'off' });
  button = h('button', { class: 'btn primary large', type: 'submit' }, 'Search');
  sourceBox = h('div', { class: 'sources', role: 'group', 'aria-label': 'Sources to search' }, h('span', { class: 'small muted', text: 'Loading sources…' }));
  form = h('form', { class: 'card search-card', onsubmit: e => { e.preventDefault(); run(); } },
    h('div', { class: 'search-line' },
      h('div', { class: 'field' }, h('label', { for: 'task', text: 'What do you need an agent to do?' }), input),
      h('div', { class: 'field' }, h('label', { for: 'budget', text: 'Budget (optional)' }), budget),
      button),
    sourceBox,
    h('p', { class: 'examples' }, 'Try: ', EXAMPLES.map((x, i) => [i ? ' · ' : '', h('button', { type: 'button', onclick: () => { input.value = x; input.focus(); } }, x)])));
  progress = h('div');
  results = h('div', {}, emptyResults());
  clear(root,
    h('div', { class: 'page-head' }, h('div', {},
      h('h1', { class: 'h-page', id: 'h-search', text: 'Find the agent that has shown it can do the job' }),
      h('p', { text: 'Myana searches six agent registries at once, calls the leading candidates live, and ranks them by proof of skill, not by who claims the most.' }))),
    form,
    h('div', { class: 'split gap-top' }, h('div', {}, progress, results), legend()));
  loadSources();
}

async function loadSources() {
  try {
    state.sources = await get('/sources');
    clear(sourceBox, state.sources.map(s => {
      const box = h('input', { type: 'checkbox', value: s.id, checked: s.ready, disabled: !s.ready });
      const pill = h('label', { class: `src${s.ready ? '' : ' off'}`, title: s.status || s.label }, box, h('span', { text: s.label }), countOf(s) ? h('span', { class: 'cnt', text: countOf(s) }) : null);
      box.addEventListener('change', () => pill.classList.toggle('off', !box.checked));
      return pill;
    }));
  } catch (e) { clear(sourceBox, notice(`Could not list sources: ${e.message}`)); }
}

function countOf(s) {
  if (!s.ready) return 'not indexed';
  const m = /index of (\d+) agents|^(\d+) names/.exec(s.status ?? '');
  if (m) return `${Number(m[1] ?? m[2]).toLocaleString('en-US')} ${m[1] ? 'agents' : 'names'}`;
  return 'live';
}

function emptyResults() {
  return h('div', { class: 'card' }, empty('No search yet', 'Describe a task above. Results show each agent’s score, the evidence behind it and what it says about itself.'));
}

function legend() {
  return h('aside', { class: 'card legend sticky', 'aria-labelledby': 'legend-h' },
    h('p', { class: 'eyebrow', text: 'Proof of skill' }),
    h('h3', { id: 'legend-h', text: 'How Myana ranks' }),
    h('p', { text: 'Every agent is a list of skills. Each skill has a grade for how well it is backed, and only earns credit in proportion to it.' }),
    h('ul', { class: 'legend-grades' }, GRADES.map(g => h('li', {}, gradeTag(g.g), h('span', { class: 'w', text: `×${g.w.toFixed(2)}` }), h('span', { class: 'm', text: g.meaning })))),
    h('div', { class: 'formula' },
      h('div', {}, 'credit = similarity × grade'),
      h('div', {}, 'skill  = top 5 credits, halving'),
      h('div', {}, 'score  = ', h('b', { text: '0.60' }), ' skill'),
      h('div', {}, '       + ', h('b', { text: '0.20' }), ' price'),
      h('div', {}, '       + ', h('b', { text: '0.20' }), ' availability')),
    h('p', { class: 'small', style: { marginTop: '12px' }, text: 'Budget, protocol and liveness are pass or fail checks, never part of the score. Every call through Myana leaves a receipt that becomes evidence next time.' }));
}

async function run() {
  if (busy) return;
  const task = input.value.trim();
  if (!task) { input.focus(); return; }
  const sources = [...sourceBox.querySelectorAll('input:checked')].map(i => i.value);
  if (!sources.length) { clear(progress, notice('Pick at least one source.')); return; }
  busy = true;
  button.disabled = true;
  button.textContent = 'Searching…';
  state.task = task;
  const rows = new Map();
  const list = h('ul', {});
  const probeRow = prow('probe', 'Probing the top candidates live', 'waiting');
  const card = h('div', { class: 'card card-pad progress-card' },
    h('div', { class: 'row', style: { justifyContent: 'space-between', marginBottom: '6px' } }, h('h2', { class: 'h-sec', text: 'Searching' }), h('span', { class: 'small muted', text: `“${task}”` })),
    list, probeRow.el);
  clear(progress, card);
  clear(results);
  try {
    await stream('/search', { task, budget: budget.value, sources }, ev => {
      if (ev.type === 'start') {
        for (const s of ev.sources) { const r = prow(s.id, s.label, 'searching'); rows.set(s.id, r); list.append(r.el); }
      } else if (ev.type === 'source') {
        const r = rows.get(ev.id);
        if (r) r.set(ev.error ? 'error' : 'done', ev.error ? `failed: ${ev.error}` : `${ev.found} found · ${(ev.ms / 1000).toFixed(1)} s`);
      } else if (ev.type === 'probing') {
        probeRow.set('running', `calling up to ${ev.probe} leaders`);
      } else if (ev.type === 'result') {
        probeRow.set('done', `${ev.probed} probed · ${ev.eligible} eligible · ${ev.rejected} rejected`);
        state.search = ev;
        renderResults(ev);
      } else if (ev.type === 'error') {
        clear(results, notice(`Search failed: ${ev.message}`));
      }
    });
  } catch (e) {
    clear(results, notice(`Search failed: ${e.message}`));
  } finally {
    busy = false;
    button.disabled = false;
    button.textContent = 'Search';
    window.dispatchEvent(new Event('myana:changed'));
  }
}

function prow(id, label, status) {
  const m = mark(status === 'searching' ? 'running' : status === 'waiting' ? '' : status);
  const st = h('span', { class: 'st', text: status === 'waiting' ? 'after the sources' : 'searching…' });
  const el = h('li', { class: 'prow' }, m, h('span', { text: label }), st);
  return {
    el,
    set(s, text) {
      m.className = `stm ${s}`;
      st.textContent = text;
      st.className = `st ${s === 'done' ? 'ok' : s === 'error' ? 'bad' : ''}`;
    },
  };
}

function renderResults(ev) {
  if (!ev.ranked.length) {
    clear(results, h('div', { class: 'card' }, empty('No eligible agents', 'Try fewer constraints or other words.', rejectedLine(ev))));
    return;
  }
  clear(results,
    h('div', { class: 'results-head' },
      h('h2', { class: 'h-sec', text: `${ev.ranked.length} best of ${ev.eligible} eligible` }),
      h('span', { class: 'small muted', text: ev.budget ? `budget ${ev.budget.amount} ${ev.budget.currency}` : 'no budget set' })),
    h('ol', { class: 'results', 'aria-label': 'Ranked agents' }, ev.ranked.map((r, i) => h('li', {}, resultCard(r, i)))),
    rejectedLine(ev));
}

function rejectedLine(ev) {
  if (!ev.rejectedTop?.length) return null;
  return h('p', { class: 'small muted', style: { marginTop: '16px' } }, `Rejected ${ev.rejected}: `, ev.rejectedTop.map(r => `${r.name} (${r.why})`).join('; '), ev.rejected > ev.rejectedTop.length ? '; …' : '');
}

function liveText(o) {
  if (o.live === true) return { text: `live · ${o.latencyMs} ms`, cls: 'sage' };
  if (o.live === false) return { text: 'no answer', cls: 'brass' };
  if (o.reportedOnline) return { text: 'online per registry', cls: 'neutral' };
  return { text: 'not checked', cls: 'neutral' };
}

const priceText = p => (p ? `${p.amount} ${p.currency}${p.unit ? ` / ${p.unit}` : ''}` : undefined);

function resultCard(r, i) {
  const o = r.offer;
  const top = r.matches[0];
  const live = liveText(o);
  const reasons = r.reasons.filter(x => x !== o.identityCheck?.detail && !x.startsWith('says: '));
  const why = h('div', { class: 'why', hidden: true }, whyTable(r));
  const whyBtn = h('button', { class: 'btn link', type: 'button', 'aria-expanded': 'false', onclick: () => {
    why.hidden = !why.hidden;
    whyBtn.setAttribute('aria-expanded', String(!why.hidden));
    whyBtn.textContent = why.hidden ? 'Why this rank' : 'Hide why';
  } }, 'Why this rank');
  const callable = Boolean(o.endpoints?.mcp) && (o.tools?.length ?? 0) > 0;
  return h('article', { class: `card result${i === 0 ? ' best' : ''}`, 'aria-label': `${i + 1}. ${o.name}` },
    h('div', { class: 'r-top' },
      h('div', { class: 'r-rank', text: String(i + 1) }),
      h('div', {},
        h('h3', { class: 'r-name', title: o.name, text: o.name.length > 80 ? `${o.name.slice(0, 79)}…` : o.name }),
        h('div', { class: 'r-meta' },
          h('span', { text: sourceLabel(o.source) }),
          o.network ? h('span', { text: o.network }) : null,
          h('span', { text: o.protocols.length ? o.protocols.join(' · ').toUpperCase() : 'no protocol' }),
          o.identity && o.identity !== o.name ? h('span', { class: 'mono', title: o.identity, text: o.identity.length > 40 ? `${o.identity.slice(0, 22)}…${o.identity.slice(-10)}` : o.identity }) : null),
        h('div', { class: 'r-tags' },
          i === 0 ? h('span', { class: 'tag green', text: 'Best match' }) : null,
          top ? gradeTag(top.skill.grade) : null,
          h('span', { class: `tag ${live.cls}`, text: live.text }),
          null)),
      h('div', { class: 'score' },
        h('div', { class: 'score-total' }, h('span', { class: 'small muted', text: 'Score' }), h('b', { text: r.score.toFixed(1) })),
        meter('Skill', r.parts.skill), meter('Price', r.parts.price), meter('Availability', r.parts.availability))),
    h('ul', { class: 'r-lines' },
      reasons.map(x => h('li', { class: 'r-line' }, h('span', { class: 'sym', 'aria-label': 'reason', text: '+' }), h('span', { text: x }))),
      r.caveats.map(x => h('li', { class: 'r-line caveat' }, h('span', { class: 'sym', 'aria-label': 'caveat', text: '−' }), h('span', { text: x }))),
      o.identityCheck ? h('li', { class: 'r-line identity' }, h('span', { class: 'sym', 'aria-label': 'identity', text: '⇄' }), h('span', {}, o.identityCheck.detail, h('span', { class: 'muted', text: '  · identity only, not scored' }))) : null,
      o.status ? h('li', { class: 'r-line status' }, h('span', { class: 'sym', 'aria-label': 'status', text: '●' }), h('span', {}, h('span', { class: 'muted', text: 'status  ' }), o.status)) : null),
    h('div', { class: 'r-actions' },
      whyBtn,
      h('button', { class: 'btn link', type: 'button', onclick: () => openDetails(r) }, 'Details'),
      h('span', { class: 'spacer' }),
      priceText(o.price) ? h('span', { class: 'price' }, h('span', { class: 'muted small', text: 'Price  ' }), priceText(o.price)) : h('span', { class: 'small muted', text: 'No published price' }),
      callable ? null : h('span', { class: 'small muted', text: o.endpoints?.mcp ? 'no tools seen by the probe' : 'only MCP agents can be called' }),
      h('button', { class: i === 0 ? 'btn primary' : 'btn ghost', type: 'button', disabled: !callable, onclick: () => { state.selected = r; location.hash = '#broker'; } }, 'Call through Myana')),
    why);
}

function whyTable(r) {
  const p = r.parts;
  return h('div', { class: 'panel' },
    h('table', {},
      h('thead', {}, h('tr', {}, h('th', { text: 'Matched skill' }), h('th', { text: 'Grade' }), h('th', { class: 'r', text: 'Similarity' }), h('th', { class: 'r', text: 'Weight' }), h('th', { class: 'r', text: 'Credit' }))),
      h('tbody', {}, r.matches.map(m => h('tr', {},
        h('td', {}, m.skill.text.length > 140 ? `${m.skill.text.slice(0, 139)}…` : m.skill.text, m.skill.ref ? h('div', { class: 'small muted mono', text: m.skill.ref }) : null),
        h('td', {}, gradeTag(m.skill.grade)),
        h('td', { class: 'r num', text: m.similarity.toFixed(2) }),
        h('td', { class: 'r num', text: `×${(GRADES.find(g => g.g === m.skill.grade)?.w ?? 0).toFixed(2)}` }),
        h('td', { class: 'r num', text: m.credit.toFixed(2) }))))),
    h('p', { class: 'small', style: { marginTop: '10px' } },
      h('span', { class: 'mono', text: `100 × (0.60 × ${p.skill.toFixed(2)} + 0.20 × ${p.price.toFixed(2)} + 0.20 × ${p.availability.toFixed(2)}) = ${r.score.toFixed(1)}` })));
}
