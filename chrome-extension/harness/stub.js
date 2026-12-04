// The extension's `chrome` API as the content script sees it, on the real chatgpt.com / claude.ai
// (harness/). Evaluated by boot.js with `options`; returns the `chrome` object.
//
// window.__retry has:
//   store        chrome.storage.local (in memory; lasts until the page reloads)
//   sent         every chrome.runtime.sendMessage (e.g. { type: 'TRACK', event, properties })
//   events()     just the TRACK events, in order
//   opened       window.open calls (no tab opens unless __retry.allowOpen = true)
//   alerts       alert() calls
//   buttons()    the Retry buttons on the page and what they say
//   allowApi     false: the content script's API reads are refused, so it falls back to the page
//   apiCalls     the API requests it made (or tried)
//   handoff()    what a Retry click stored for the other site, ready to pass as { seed } there
//   reply        (message) => answer, to answer sendMessage differently (default { ok: true })

const store = { ...(options.seed || {}) };
const sent = [];
const rt = window.__retry = {
    store,
    sent,
    opened: [],
    alerts: [],
    allowOpen: false,
    reply: null,
    events: () => sent.filter((m) => m && m.type === 'TRACK').map((m) => ({ event: m.event, ...m.properties })),
    buttons: () => [...document.querySelectorAll('.retry-in-another-ai')].map((b) => ({
        text: b.innerText.trim(),
        visible: b.getBoundingClientRect().width > 0
    })),
    allowApi: false,
    apiCalls: [],
    handoff: () => (store.retryHandoff ? { retryHandoff: store.retryHandoff } : {})
};

const pick = (keys) => {
    if (keys == null) return { ...store };
    if (typeof keys === 'string') keys = [keys];
    if (Array.isArray(keys)) return Object.fromEntries(keys.filter((k) => k in store).map((k) => [k, store[k]]));
    return Object.fromEntries(Object.entries(keys).map(([k, d]) => [k, k in store ? store[k] : d]));
};
// Callback or promise, as chrome.* allows both.
const done = (value, callback) => {
    const result = Promise.resolve(value);
    if (typeof callback === 'function') result.then((v) => callback(v));
    return result;
};

const listeners = [];
return {
    storage: {
        local: {
            get: (keys, callback) => done(pick(keys), callback),
            set: (items, callback) => { Object.assign(store, items); return done(undefined, callback); },
            remove: (keys, callback) => { [].concat(keys).forEach((k) => delete store[k]); return done(undefined, callback); },
            clear: (callback) => { Object.keys(store).forEach((k) => delete store[k]); return done(undefined, callback); }
        }
    },
    runtime: {
        id: 'retry-harness',
        lastError: undefined,
        getManifest: () => ({ version: rt.version }),
        getURL: (p) => `chrome-extension://retry-harness/${p}`,
        sendMessage: (message, callback) => {
            sent.push(message);
            const answer = (rt.reply && rt.reply(message)) ?? { ok: true };
            return done(answer, callback);
        },
        onMessage: {
            addListener: (fn) => listeners.push(fn),
            removeListener: (fn) => { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); }
        }
    }
};
