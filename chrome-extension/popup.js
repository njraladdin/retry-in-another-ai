// The toolbar popup: Saved and Recent conversations (kept on this computer, store.js), search, and per
// item Copy · Continue in ChatGPT / Claude · Open original · Save · Delete. Tracking goes through the
// background like the content script's (TRACK messages): counts and actions only, never content.
import { listItems, getBody, getAllBodies, removeFrom, clearRecent, markSaved, KEEP_RECENT_KEY, keepRecentOn } from './store.js';

const VERSION = chrome.runtime.getManifest().version;
const NAMES = { chatgpt: 'ChatGPT', claude: 'Claude' };
const OPEN_URL = { chatgpt: 'https://chatgpt.com/', claude: 'https://claude.ai/new' };
const HANDOFF_KEY = 'retryHandoff';
const DAY_MS = 24 * 60 * 60 * 1000;
const LOGOS = {
  claude: '<svg class="logo" viewBox="0 0 512 512" aria-hidden="true"><rect fill="#CC9B7A" width="512" height="512" rx="104"/><path fill="#1F1F1E" d="M318.663 149.787h-43.368l78.952 212.423 43.368.004-78.952-212.427zm-125.326 0l-78.952 212.427h44.255l15.932-44.608 82.846-.004 16.107 44.612h44.255l-79.126-212.427h-45.317zm-4.251 128.341l26.91-74.701 27.083 74.701h-53.993z"/></svg>',
  chatgpt: '<svg class="logo" viewBox="0 0 512 512" aria-hidden="true"><rect fill="#10A37F" width="512" height="512" rx="104"/><path fill="#fff" d="M378.68 230.011a71.432 71.432 0 003.654-22.541 71.383 71.383 0 00-9.783-36.064c-12.871-22.404-36.747-36.236-62.587-36.236a72.31 72.31 0 00-15.145 1.604 71.362 71.362 0 00-53.37-23.991h-.453l-.17.001c-31.297 0-59.052 20.195-68.673 49.967a71.372 71.372 0 00-47.709 34.618 72.224 72.224 0 00-9.755 36.226 72.204 72.204 0 0018.628 48.395 71.395 71.395 0 00-3.655 22.541 71.388 71.388 0 009.783 36.064 72.187 72.187 0 0077.728 34.631 71.375 71.375 0 0053.374 23.992H271l.184-.001c31.314 0 59.06-20.196 68.681-49.995a71.384 71.384 0 0047.71-34.619 72.107 72.107 0 009.736-36.194 72.201 72.201 0 00-18.628-48.394l-.003-.004z"/></svg>'
};

const track = (event, properties = {}) => {
  try {
    chrome.runtime.sendMessage({ type: 'TRACK', event, properties }, () => void chrome.runtime.lastError);
  } catch {
    // ignore
  }
};

const $ = (id) => document.getElementById(id);
const state = {
  tab: 'saved',
  items: [],
  query: '',
  bodies: null, // Map key -> lowercased text, loaded on the first search
  bodiesLoading: null,
  open: null, // the expanded item's key
  searchTracked: false
};

function relativeDate(ms) {
  const diff = Date.now() - ms;
  if (diff < 60 * 1000) return 'just now';
  if (diff < 60 * 60 * 1000) return `${Math.floor(diff / 60000)} min ago`;
  if (diff < DAY_MS) return `${Math.floor(diff / 3600000)} h ago`;
  if (diff < 2 * DAY_MS) return 'yesterday';
  if (diff < 7 * DAY_MS) return `${Math.floor(diff / DAY_MS)} days ago`;
  return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: diff > 300 * DAY_MS ? 'numeric' : undefined });
}

const inTab = (item, tab) => Boolean(tab === 'saved' ? item.saved_at : item.recent_at);
const tabDate = (item, tab) => (tab === 'saved' ? item.updated_at || item.saved_at : item.recent_at);
const ageDays = (item) => Math.floor((Date.now() - (item.created_at || Date.now())) / DAY_MS);

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'html') node.innerHTML = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (value != null) node.setAttribute(key, value);
  }
  for (const child of [].concat(children)) if (child) node.append(child);
  return node;
}

function matches(item) {
  const q = state.query;
  if (!q) return true;
  if (item.title.toLowerCase().includes(q)) return true;
  return Boolean(state.bodies?.get(item.key)?.includes(q));
}

function used(action, item, extra = {}) {
  track('Saved Conversation Used', { action, kind: state.tab, age_days: ageDays(item), from: item.from_site, ...extra });
}

// Continue from the popup: write the complete handoff, then open the tab. The popup closes when the
// tab opens, so the handoff is written first; the new tab finds it as soon as it loads.
async function continueIn(item, to, button) {
  button.disabled = true;
  const body = await getBody(item.key);
  if (!body?.text) { button.textContent = 'Not found'; return; }
  const id = crypto.randomUUID();
  await chrome.storage.local.set({
    [HANDOFF_KEY]: { to, from: item.from_site, id, text: body.text, at: Date.now(), surface: 'popup' },
    retryLastHandoffId: id
  });
  used('continue', item, { to, handoff_id: id });
  track('Retry Tab Opened', { from: item.from_site, to, handoff_id: id, ok: true, ms_since_click: 0, surface: 'popup' });
  await chrome.tabs.create({ url: OPEN_URL[to] });
  window.close();
}

async function copyItem(item, button) {
  const body = await getBody(item.key);
  let ok = false;
  try { await navigator.clipboard.writeText(body?.text || ''); ok = Boolean(body?.text); } catch { ok = false; }
  button.textContent = ok ? 'Copied' : 'Copy failed';
  setTimeout(() => { button.textContent = 'Copy'; }, 1800);
  if (ok) used('copy', item);
}

function actionsFor(item) {
  const row = el('div', { class: 'actions' });
  const add = (label, onClick, cls = '') => row.append(el('button', {
    type: 'button',
    class: cls,
    text: label,
    onclick: (event) => { event.stopPropagation(); onClick(event.currentTarget); }
  }));
  for (const to of ['claude', 'chatgpt']) {
    add(`Continue in ${NAMES[to]}`, (b) => continueIn(item, to, b), to === (item.from_site === 'claude' ? 'chatgpt' : 'claude') ? 'primary' : '');
  }
  add('Copy', (b) => copyItem(item, b));
  add('Open original', async () => {
    used('open', item);
    await chrome.tabs.create({ url: item.source_url });
    window.close();
  });
  if (state.tab === 'recent' && !item.saved_at) {
    add('Save', async () => {
      await markSaved(item.key);
      used('save', item);
      await refresh();
    });
  }
  add('Delete', async () => {
    await removeFrom([item.key], state.tab);
    used('delete', item);
    await refresh();
  }, 'danger');
  return row;
}

function render() {
  const { tab } = state;
  for (const button of document.querySelectorAll('[role="tab"]')) button.setAttribute('aria-selected', String(button.dataset.tab === tab));
  const saved = state.items.filter((i) => i.saved_at).length;
  const recent = state.items.filter((i) => i.recent_at).length;
  $('count-saved').textContent = saved ? String(saved) : '';
  $('count-recent').textContent = recent ? String(recent) : '';

  const list = state.items
    .filter((i) => inTab(i, tab) && matches(i))
    .sort((a, b) => tabDate(b, tab) - tabDate(a, tab));
  const ul = $('items');
  ul.replaceChildren(...list.map((item) => {
    const open = state.open === item.key;
    const turns = `${item.turns} ${item.turns === 1 ? 'turn' : 'turns'}`;
    const head = el('button', {
      type: 'button',
      class: 'item-head',
      'aria-expanded': String(open),
      title: item.title,
      onclick: () => { state.open = open ? null : item.key; render(); }
    }, [
      el('span', { class: 'site', html: LOGOS[item.from_site] || '', title: NAMES[item.from_site] }),
      el('span', { class: 'title', text: item.title }),
      el('span', { class: 'meta', text: `${tab === 'recent' && item.saved_at ? 'Saved · ' : ''}${turns} · ${relativeDate(tabDate(item, tab))}` })
    ]);
    return el('li', { class: `item${open ? ' open' : ''}` }, [head, open ? actionsFor(item) : null]);
  }));

  const empty = $('empty');
  const hasAny = tab === 'saved' ? saved : recent;
  empty.hidden = list.length > 0;
  if (!list.length) {
    if (state.query && hasAny) empty.textContent = state.bodies ? 'Nothing matches.' : 'Nothing in the titles matches. Searching inside conversations…';
    else if (tab === 'saved') empty.innerHTML = 'Nothing saved yet. On ChatGPT or Claude, use <b>▾ → Save conversation</b> under any reply.';
    else empty.innerHTML = state.keepRecent
      ? 'Nothing here yet. Conversations you continue or copy show up here (the last 50).'
      : 'Recent is off. Turn it on below to keep the conversations you continue or copy.';
  }
  $('recent-settings').hidden = tab !== 'recent';
  $('clear-recent').hidden = !recent;
}

async function refresh() {
  state.items = await listItems();
  render();
}

// Full-text search needs the bodies: loaded once, on the first search, kept lowercased in memory.
function loadBodies() {
  if (!state.bodiesLoading) {
    const startedAt = performance.now();
    state.bodiesLoading = getAllBodies().then((bodies) => {
      state.bodies = new Map(bodies.map((b) => [b.key, (b.text || '').toLowerCase()]));
      state.bodiesMs = Math.round(performance.now() - startedAt);
      render();
    });
  }
  return state.bodiesLoading;
}

let searchTimer = null;
$('search').addEventListener('input', (event) => {
  state.query = event.target.value.trim().toLowerCase();
  if (state.query) loadBodies();
  render();
  clearTimeout(searchTimer);
  if (state.query && !state.searchTracked) {
    searchTimer = setTimeout(async () => {
      await state.bodiesLoading;
      state.searchTracked = true;
      const results = state.items.filter((i) => inTab(i, state.tab) && matches(i)).length;
      track('Saved Searched', { tab: state.tab, query_chars: state.query.length, results });
    }, 1000);
  }
});

for (const button of document.querySelectorAll('[role="tab"]')) {
  button.addEventListener('click', () => { state.tab = button.dataset.tab; state.open = null; render(); });
}

$('keep-recent').addEventListener('change', async (event) => {
  state.keepRecent = event.target.checked;
  await chrome.storage.local.set({ [KEEP_RECENT_KEY]: state.keepRecent });
  track('Recent Setting Changed', { on: state.keepRecent });
  render();
});

let clearArmed = false;
$('clear-recent').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  if (!clearArmed) {
    clearArmed = true;
    button.textContent = 'Click again to clear recent';
    setTimeout(() => { clearArmed = false; button.textContent = 'Clear recent'; }, 4000);
    return;
  }
  clearArmed = false;
  button.textContent = 'Clear recent';
  const count = state.items.filter((i) => i.recent_at).length;
  await clearRecent();
  track('Recent Cleared', { count });
  await refresh();
});

$('feedback').addEventListener('click', async () => {
  track('Feedback Opened', { surface: 'popup', site: null, kind: null });
  const { retryLastHandoffId } = await chrome.storage.local.get(['retryLastHandoffId']);
  const params = new URLSearchParams({ surface: 'popup', v: VERSION });
  if (retryLastHandoffId) params.set('handoff_id', retryLastHandoffId);
  await chrome.tabs.create({ url: chrome.runtime.getURL(`feedback.html?${params}`) });
  window.close();
});

$('version').textContent = `v${VERSION}`;

(async () => {
  const startedAt = performance.now();
  state.keepRecent = await keepRecentOn();
  $('keep-recent').checked = state.keepRecent;
  try {
    state.items = await listItems();
  } catch {
    state.items = [];
  }
  const saved = state.items.filter((i) => i.saved_at).length;
  const recent = state.items.filter((i) => i.recent_at).length;
  state.tab = saved || !recent ? 'saved' : 'recent';
  $('how').open = !saved && !recent;
  render();
  state.openMs = Math.round(performance.now() - startedAt);
  track('Popup Opened', { saved_count: saved, recent_count: recent });
})();
