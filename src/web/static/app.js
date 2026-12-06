// The console: three screens on hash routes, and the live summary in the header.
import { get } from './api.js';
import { showAgents } from './agents.js';
import { showBroker } from './broker.js';
import { setupOperator } from './operator.js';
import { showSearch } from './search.js';
import { signedHbar } from './ui.js';

const SCREENS = { search: showSearch, broker: showBroker, agents: showAgents };

function route() {
  const name = (location.hash.slice(1) || 'search').split('/')[0];
  const key = SCREENS[name] ? name : 'search';
  for (const k of Object.keys(SCREENS)) document.getElementById(`screen-${k}`).hidden = k !== key;
  for (const a of document.querySelectorAll('[data-tab]')) {
    if (a.dataset.tab === key) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  SCREENS[key](document.getElementById(`screen-${key}`));
  window.scrollTo(0, 0);
}

export async function refreshSummary() {
  try {
    const s = await get('/summary');
    document.getElementById('live-sources').textContent = `${s.sourcesReady} of ${s.sourcesTotal} ready`;
    document.getElementById('live-receipts').textContent = String(s.receipts);
    document.getElementById('live-net').textContent = signedHbar(s.netHbar);
  } catch {
    for (const id of ['live-sources', 'live-receipts', 'live-net']) document.getElementById(id).textContent = 'n/a';
  }
}

window.addEventListener('hashchange', route);
window.addEventListener('myana:changed', refreshSummary);
route();
refreshSummary();
setupOperator(document.getElementById('operator'));
