// Small DOM helpers shared by every screen. Text is always set as text, never as HTML.
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') Object.assign(el.style, v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  add(el, children);
  return el;
}

function add(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === undefined || c === null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export const clear = (el, ...children) => { el.replaceChildren(); add(el, children); return el; };

export const middle = (s, head = 8, tail = 6) => (s && s.length > head + tail + 1 ? `${s.slice(0, head)}…${s.slice(-tail)}` : s ?? '');

export function link(url, text, opts = {}) {
  if (!url) return h('span', { class: opts.mono ? 'mono' : '' }, text);
  return h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', class: opts.mono ? 'mono' : '', title: opts.title ?? url }, text ?? url);
}

export const hashLink = (hash, url, head = 8, tail = 6) => link(url, middle(hash, head, tail), { mono: true, title: hash });

export const GRADES = [
  { g: 'claimed', w: 0.35, meaning: 'the provider says so' },
  { g: 'probed', w: 0.6, meaning: 'Myana called the live endpoint and saw it' },
  { g: 'attested', w: 0.8, meaning: 'a third party vouched for it on a registry' },
  { g: 'proven', w: 1, meaning: 'a matching task completed; receipt anchored' },
];

export const gradeTag = g => h('span', { class: `tag grade ${g}`, title: `grade: ${g}` }, g);

export const mark = status => h('i', { class: `stm ${status ?? ''}`, 'aria-hidden': 'true' });

export const STATUS_WORD = { ready: 'ready', running: 'in progress', done: 'done', error: 'failed', skipped: 'skipped', waiting: 'waiting', pending: 'not yet' };

export const hbar = (x, d = 8) => `${Number(Number(x).toFixed(d))} HBAR`;
export const signedHbar = x => `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(Number(Number(x).toFixed(8)))} HBAR`;
export const when = iso => {
  const d = new Date(iso);
  return `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 16)} UTC`;
};

export function empty(title, text, ...extra) {
  return h('div', { class: 'empty' }, h('h4', { text: title }), text ? h('p', { text }) : null, ...extra);
}

export const notice = (text, ok = false) => h('div', { class: `notice${ok ? ' ok' : ''}`, role: ok ? 'status' : 'alert' }, h('span', {}, text));

export function skeleton(n = 3) {
  const widths = ['w80', 'w60', 'w40'];
  return h('div', { 'aria-busy': 'true', 'aria-label': 'Loading' }, Array.from({ length: n }, (_, i) => h('div', { class: `skeleton ${widths[i % 3]}` })));
}

export function meter(label, value) {
  const pct = Math.round((value ?? 0) * 100);
  const fill = h('i');
  fill.style.width = `${pct}%`;
  return h('div', { class: 'meter' }, h('span', { text: label }), h('div', { class: 'bar', role: 'meter', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(pct), 'aria-label': label }, fill), h('span', { class: 'num', text: String(pct) }));
}

export function tl(step) {
  const status = step.status ?? 'pending';
  const linkEls = (step.links ?? []).filter(l => l && l.url).map(l => link(l.url, `${l.label} ↗`));
  return h('li', { class: `tl${status === 'pending' ? ' pending' : ''}`, 'data-key': step.key },
    mark(status),
    h('div', {},
      h('div', { class: 'tl-title' }, h('h4', { text: step.title }), h('span', { class: 'st', text: STATUS_WORD[status] ?? status })),
      step.text ? h('p', { class: 'tl-text', text: step.text }) : null,
      step.lines?.length ? h('ul', { class: 'tl-lines' }, step.lines.map(l => h('li', { class: /^skip:/.test(l) ? 'skip' : '', text: l }))) : null,
      step.quote ? h('blockquote', { class: 'tl-quote', text: step.quote }) : null,
      linkEls.length ? h('div', { class: 'tl-links' }, linkEls) : null,
      step.body ? h('div', { class: 'tl-box' }, step.body) : null,
    ));
}

export function untrusted(value, label = 'Untrusted data from the provider') {
  return h('div', { class: 'untrusted' },
    h('div', { class: 'untrusted-head' }, h('span', { text: label }), h('span', { text: 'shown as text, never run' })),
    h('pre', { text: pretty(value) }));
}

function pretty(result) {
  if (result && typeof result === 'object' && Array.isArray(result.content)) {
    const parts = result.content.map(c => {
      if (typeof c?.text !== 'string') return JSON.stringify(c, null, 2);
      try { return JSON.stringify(JSON.parse(c.text), null, 2); } catch { return c.text; }
    });
    return parts.join('\n\n') || JSON.stringify(result, null, 2);
  }
  return typeof result === 'string' ? result : JSON.stringify(result, null, 2);
}

export function flash(list, key) {
  const el = list?.querySelector(`[data-key="${key}"]`);
  if (el) { el.classList.remove('anim'); void el.offsetWidth; el.classList.add('anim'); }
}
