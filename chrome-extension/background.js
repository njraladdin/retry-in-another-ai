// Background service worker: forwards tracking from the content script to Mixpanel.
// Content scripts send { type: 'TRACK', event, properties } and { type: 'ERROR', error }; the popup and
// the feedback page send TRACK too. { type: 'OPEN_FEEDBACK', query } opens feedback.html in a new tab
// (a web page can't open chrome-extension:// URLs itself; tabs.create needs no permission).
// { type: 'STORE_CONVERSATION', kind: 'saved'|'recent', conversation } keeps a conversation in the
// extension's IndexedDB (store.js), on this computer only; nothing of it is sent anywhere.
import { trackEvent, trackError, trackExtensionInstalled, getDeviceId } from './mixpanel.js';
import { putConversation, keepRecentOn } from './store.js';

const QUOTA_LOGGED_KEY = 'retryQuotaLogged';

// The storage quota, once per device (on its first save), to confirm the headroom without
// unlimitedStorage. Megabytes, or undefined once it has been sent.
async function quotaOnce() {
  try {
    if ((await chrome.storage.local.get([QUOTA_LOGGED_KEY]))[QUOTA_LOGGED_KEY]) return undefined;
    const { quota } = await navigator.storage.estimate();
    await chrome.storage.local.set({ [QUOTA_LOGGED_KEY]: true });
    return Math.round(quota / 1e6);
  } catch {
    return undefined;
  }
}

async function storeConversation(kind, conversation) {
  if (kind === 'recent' && !(await keepRecentOn())) return { ok: true, skipped: 'recent_off' };
  const result = await putConversation(conversation, kind);
  if (kind === 'saved') {
    const quotaMb = await quotaOnce();
    trackEvent('Conversation Saved', {
      from: conversation.from_site,
      turns: (conversation.messages || []).filter((m) => m.role === 'user').length,
      chars: (conversation.text || '').length,
      is_update: result.is_update,
      ...(quotaMb != null ? { quota_mb: quotaMb } : {})
    });
  }
  return { ok: true, is_update: result.is_update };
}

const UNINSTALL_URL = 'https://retryinanotherai.web.app/uninstalled.html';

// The page opened after an uninstall; it tells Mixpanel which device and version left.
async function setUninstallUrl() {
  try {
    const deviceId = await getDeviceId();
    const version = chrome.runtime.getManifest()?.version || '';
    await chrome.runtime.setUninstallURL(`${UNINSTALL_URL}?v=${encodeURIComponent(version)}&d=${encodeURIComponent(deviceId)}`);
  } catch {
    // ignore
  }
}

chrome.runtime.onInstalled.addListener((details) => {
  trackExtensionInstalled(details.reason); // 'install' | 'update' | 'chrome_update'
  setUninstallUrl();
});
chrome.runtime.onStartup.addListener(setUninstallUrl);

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const pageHost = sender.url ? new URL(sender.url).host : undefined;
  if (message?.type === 'TRACK' && message.event) {
    console.log('[track]', message.event, message.properties || {});
    trackEvent(message.event, { ...message.properties, page_host: pageHost })
      .finally(() => sendResponse({ ok: true }));
    return true;
  }
  if (message?.type === 'ERROR' && message.error) {
    console.log('[track] Error', message.error);
    trackError({ ...message.error, context: `${message.error.context || ''} ${pageHost || ''}`.trim() })
      .finally(() => sendResponse({ ok: true }));
    return true;
  }
  if (message?.type === 'STORE_CONVERSATION' && message.conversation) {
    storeConversation(message.kind === 'saved' ? 'saved' : 'recent', message.conversation)
      .then(sendResponse, (error) => {
        trackError({ type: error?.name || 'Error', message: String(error?.message || error).slice(0, 200), context: `store ${pageHost || ''}`.trim(), functionName: 'storeConversation' });
        sendResponse({ ok: false });
      });
    return true;
  }
  if (message?.type === 'OPEN_FEEDBACK') {
    const query = typeof message.query === 'string' ? message.query : '';
    chrome.tabs.create({ url: chrome.runtime.getURL(`feedback.html${query ? `?${query}` : ''}`) })
      .then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
    return true;
  }
  return false;
});
