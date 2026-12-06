// The Details drawer: the inspect view of one agent (endpoints, identity, probed tools).
import { sourceLabel } from './state.js';
import { clear, empty, gradeTag, h, link } from './ui.js';

const drawer = document.getElementById('drawer');
const body = document.getElementById('drawer-body');
const title = document.getElementById('drawer-title');
let opener;

function close() {
  drawer.setAttribute('aria-hidden', 'true');
  opener?.focus();
}
drawer.addEventListener('click', e => { if (e.target.closest('[data-close]')) close(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && drawer.getAttribute('aria-hidden') === 'false') close(); });

const required = t => t.inputSchema?.required ?? [];

export function openDetails(r) {
  const o = r.offer;
  opener = document.activeElement;
  title.textContent = o.name;
  const rows = [
    ['id', h('span', { class: 'mono', text: o.id })],
    ['source', sourceLabel(o.source)],
    ['network', o.network ?? '—'],
    ['identity', o.identity ? h('span', { class: 'mono', text: o.identity }) : '—'],
    ['page', o.url ? link(o.url, o.url) : '—'],
    ...Object.entries(o.endpoints ?? {}).map(([p, u]) => [p.toUpperCase(), h('span', { class: 'mono', text: u })]),
    ['checked', o.live === true ? `answered in ${o.latencyMs} ms` : o.live === false ? 'did not answer' : 'not probed'],
  ];
  clear(body,
    h('p', { class: 'sub', text: o.description || 'No description.' }),
    h('dl', { class: 'kv' }, rows.map(([k, v]) => [h('dt', { text: k }), h('dd', {}, v)])),
    o.identityCheck ? h('div', { class: 'panel small' }, h('b', { text: 'Two-way identity check. ' }), o.identityCheck.detail, h('span', { class: 'muted', text: ' Identity only: it never changes the score.' })) : null,
    o.status ? h('div', { class: 'panel small' }, h('b', { text: 'Status. ' }), o.status) : null,
    h('section', {},
      h('h3', { class: 'h-sec', style: { marginBottom: '10px' }, text: `Tools${o.tools?.length ? ` (${o.tools.length})` : ''}` }),
      o.tools?.length
        ? h('div', { class: 'card' }, o.tools.map(t => h('div', { class: 'tool' },
            h('div', { class: 'tool-name', text: t.name }),
            h('div', { class: 'tool-args', text: required(t).length ? `requires: ${required(t).join(', ')}` : 'no required arguments' }),
            t.description ? h('p', { text: t.description }) : null)))
        : h('div', { class: 'card' }, empty('No tools seen', o.endpoints?.mcp ? 'The probe did not list tools for this agent.' : 'Only MCP agents list tools.'))),
    h('section', {},
      h('h3', { class: 'h-sec', style: { marginBottom: '10px' }, text: 'Skills that carried the score' }),
      h('div', { class: 'card' }, r.matches.map(m => h('div', { class: 'tool' },
        h('div', { class: 'row' }, gradeTag(m.skill.grade), h('span', { class: 'small muted num', text: `similarity ${m.similarity.toFixed(2)} → credit ${m.credit.toFixed(2)}` })),
        h('p', { text: m.skill.text }))))));
  drawer.setAttribute('aria-hidden', 'false');
  drawer.querySelector('.drawer-head [data-close]').focus();
}
