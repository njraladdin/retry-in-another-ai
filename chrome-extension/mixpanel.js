// mixpanel.js - Mixpanel tracking for the extension's background service worker.
// Adapted from maxmemory's chrome-extension/js/background/mixpanel.js: same payload shape
// (UTF-8-safe base64, Simplified ID Merge, a fresh $insert_id per event), without sign-in.
// Every event is keyed on a random device id kept in chrome.storage.local.
//
// Mixpanel project 4090149. MIXPANEL_TOKEN is that project's *project token* (Project Settings >
// Access Keys). It ships inside the extension, so it is not a secret, but it must be this
// project's token, not maxmemory's.
const MIXPANEL_TOKEN = '76566d49f3b8f1bda50ed5b1b182b5a8';
const MIXPANEL_API_HOST = 'https://api.mixpanel.com';

const DEVICE_ID_KEY = 'retry_device_id';

function getSystemInfo() {
  const ua = navigator.userAgent;
  const os = ua.includes('Windows') ? 'Windows'
    : ua.includes('Mac OS X') ? 'Mac OS X'
    : ua.includes('Android') ? 'Android'
    : ua.includes('Linux') ? 'Linux'
    : 'Unknown';
  const browser = ua.includes('Edg/') ? 'Edge' : ua.includes('Chrome') ? 'Chrome' : 'Unknown';
  const version = (ua.match(/Chrome\/(\d+)/) || [])[1] || 'Unknown';
  return { $os: os, $browser: browser, $browser_version: version };
}

let deviceIdInFlight = null;
export function getDeviceId() {
  if (!deviceIdInFlight) {
    deviceIdInFlight = (async () => {
      const stored = await chrome.storage.local.get([DEVICE_ID_KEY]);
      if (stored[DEVICE_ID_KEY]) return stored[DEVICE_ID_KEY];
      const id = crypto.randomUUID();
      await chrome.storage.local.set({ [DEVICE_ID_KEY]: id });
      return id;
    })().finally(() => { deviceIdInFlight = null; });
  }
  return deviceIdInFlight;
}

/**
 * UTF-8-safe base64. Raw btoa(JSON.stringify(data)) throws on any character above U+00FF
 * (curly quotes, emoji, non-Latin chat titles), which would silently drop the event.
 */
export function encodeMixpanelData(data) {
  const bytes = new TextEncoder().encode(JSON.stringify(data));
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

async function sendToMixpanel(endpoint, data) {
  if (!MIXPANEL_TOKEN) return null;
  try {
    // ip=1: Mixpanel derives country/region/city from the request's IP (the IP itself isn't kept).
    // Without it mp_country_code is never set. Anything after '#' in the endpoint is a label only.
    const response = await fetch(`${MIXPANEL_API_HOST}/${endpoint.split('#')[0]}/?ip=1`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `data=${encodeURIComponent(encodeMixpanelData(data))}`
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.text();
  } catch {
    // Analytics must never break the extension.
    return null;
  }
}

export async function trackEvent(eventName, properties = {}) {
  try {
    const deviceId = await getDeviceId();
    await sendToMixpanel('track', {
      event: eventName,
      properties: {
        ...properties,
        ...getSystemInfo(),
        token: MIXPANEL_TOKEN,
        distinct_id: deviceId,
        $device_id: deviceId,
        time: Math.floor(Date.now() / 1000),
        // <= 36 bytes, alphanumerics and "-" only, unique per event (Mixpanel dedups on it).
        $insert_id: crypto.randomUUID(),
        platform: 'chrome_extension',
        extension_version: chrome.runtime.getManifest()?.version
      }
    });
  } catch {
    // ignore
  }
}

export async function updateUserProperties(properties = {}) {
  const deviceId = await getDeviceId();
  await sendToMixpanel('engage#profile-set', {
    $token: MIXPANEL_TOKEN,
    $distinct_id: deviceId,
    $set: properties
  });
}

export const trackExtensionInstalled = (installationType = 'install') =>
  trackEvent('Extension Installed', { installation_type: installationType });

export const trackError = (errorData) =>
  trackEvent('Error', {
    error_type: errorData.type,
    error_message: String(errorData.message || '').slice(0, 200),
    error_stack: String(errorData.stack || '').slice(0, 200),
    context: errorData.context,
    function_name: errorData.functionName
  });
