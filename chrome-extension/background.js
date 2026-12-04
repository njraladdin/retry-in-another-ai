// Background service worker: forwards tracking from the content script to Mixpanel.
// Content scripts send { type: 'TRACK', event, properties }.
import { trackEvent, trackExtensionInstalled } from './mixpanel.js';

chrome.runtime.onInstalled.addListener((details) => {
  trackExtensionInstalled(details.reason); // 'install' | 'update' | 'chrome_update'
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'TRACK' && message.event) {
    console.log('[track]', message.event, message.properties || {});
    trackEvent(message.event, { ...message.properties, page_host: sender.url ? new URL(sender.url).host : undefined })
      .finally(() => sendResponse({ ok: true }));
    return true;
  }
  return false;
});
