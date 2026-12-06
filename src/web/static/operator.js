// The operator lock: a password asked for in the header, kept for this tab, sent only on calls that spend from Myana's keys.
import { get, post } from './api.js';
import { clear, h, notice } from './ui.js';

const KEY = 'myana-operator';
let required = false;

export const LOCKED_NOTE = 'This spends from Myana’s testnet keys. Visitors can search, inspect, get quotes and dry-run; outside agents pay their own quotes over MCP.';
export const locked = () => required && !sessionStorage.getItem(KEY);
export const operatorHeaders = () => (sessionStorage.getItem(KEY) ? { 'x-myana-operator': sessionStorage.getItem(KEY) } : {});

const changed = () => window.dispatchEvent(new Event('myana:operator'));

export async function setupOperator(slot) {
  try { required = (await get('/operator')).required === true; } catch { required = false; }
  render(slot);
  changed();
}

function render(slot) {
  if (!required) return clear(slot);
  if (!locked()) {
    return clear(slot, h('button', {
      class: 'btn ghost small', type: 'button', title: 'Unlocked for this tab. Click to lock again.',
      onclick: () => { sessionStorage.removeItem(KEY); render(slot); changed(); },
    }, 'Operator: unlocked'));
  }
  const input = h('input', { type: 'password', id: 'op-pass', autocomplete: 'current-password', required: true });
  const err = h('div');
  const unlock = h('button', { class: 'btn primary small', type: 'submit' }, 'Unlock');
  const pop = h('form', { class: 'op-pop card', hidden: true },
    h('div', { class: 'field' }, h('label', { for: 'op-pass', text: 'Operator password' }), input),
    h('p', { class: 'small muted', text: 'Unlocks the buttons that spend from Myana’s own testnet keys, for this tab only.' }),
    err, unlock);
  const toggle = h('button', { class: 'btn ghost small', type: 'button', 'aria-expanded': 'false', 'aria-haspopup': 'dialog' }, 'Operator');
  const show = open => {
    pop.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    if (open) input.focus();
  };
  toggle.addEventListener('click', () => show(pop.hidden));
  pop.addEventListener('keydown', e => { if (e.key === 'Escape') { show(false); toggle.focus(); } });
  pop.addEventListener('submit', async e => {
    e.preventDefault();
    unlock.disabled = true;
    clear(err);
    try {
      await post('/operator', {}, { 'x-myana-operator': input.value });
      sessionStorage.setItem(KEY, input.value);
      render(slot);
      changed();
    } catch (x) { clear(err, notice(x.message)); unlock.disabled = false; input.select(); }
  });
  clear(slot, toggle, pop);
}
