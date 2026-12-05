// The toolbar popup: what the extension does, how to use it, and the "saved conversations" teaser.
// Tracking goes through the background like the content script's (TRACK messages).
const VERSION = chrome.runtime.getManifest().version;
const track = (event, properties = {}) => {
  try {
    chrome.runtime.sendMessage({ type: 'TRACK', event, properties }, () => void chrome.runtime.lastError);
  } catch {
    // ignore
  }
};

document.getElementById('version').textContent = `v${VERSION}`;
track('Popup Opened', {});

document.getElementById('saved-more').addEventListener('click', (event) => {
  track('Saved Teaser Clicked', {});
  event.currentTarget.hidden = true;
  document.getElementById('saved-thanks').hidden = false;
});

document.getElementById('feedback').addEventListener('click', async () => {
  track('Feedback Opened', { surface: 'popup', site: null, kind: null });
  const { retryLastHandoffId } = await chrome.storage.local.get(['retryLastHandoffId']);
  const params = new URLSearchParams({ surface: 'popup', v: VERSION });
  if (retryLastHandoffId) params.set('handoff_id', retryLastHandoffId);
  await chrome.tabs.create({ url: chrome.runtime.getURL(`feedback.html?${params}`) });
  window.close();
});
