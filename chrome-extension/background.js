// Background service worker: forwards tracking from the content script to Mixpanel.
// Content scripts send { type: 'TRACK', event, properties } and { type: 'ERROR', error }.
import { trackEvent, trackError, trackExtensionInstalled, getDeviceId } from './mixpanel.js';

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
  return false;
});
