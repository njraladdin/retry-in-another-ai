// The feedback form (opened by every "Something wrong?" link). Saves to Firestore through its REST
// API: no SDK, no build, no host permission (Firestore answers CORS). The project's security rules
// (landing-page/firestore.rules) allow creating a well-formed `feedback` document and nothing else.
//
// The web API key and project id are not secrets: every Firebase web app ships them (the landing
// page's App.jsx has the same ones). The key must allow the Cloud Firestore API.
const FIREBASE_PROJECT = 'retry-in-another-ai-landing';
const FIREBASE_WEB_KEY = 'AIzaSyAwdLYVCr6BPjBSnpba1-g5dDCK8URlxJE';
const DATABASE = `projects/${FIREBASE_PROJECT}/databases/(default)`;
const COMMIT_URL = `https://firestore.googleapis.com/v1/${DATABASE}/documents:commit?key=${FIREBASE_WEB_KEY}`;

const params = new URLSearchParams(location.search);
const context = {
  version: chrome.runtime.getManifest().version,
  site: params.get('site') || '',
  surface: params.get('surface') || '',
  kind: params.get('kind') || '',
  handoff_id: params.get('handoff_id') || ''
};

const track = (event, properties = {}) => {
  try {
    chrome.runtime.sendMessage({ type: 'TRACK', event, properties }, () => void chrome.runtime.lastError);
  } catch {
    // ignore
  }
};

const $ = (id) => document.getElementById(id);
const form = $('form');
const message = $('message');
const email = $('email');
const send = $('send');
const status = $('status');
message.focus();

const setStatus = (text, isError = false) => {
  status.textContent = text;
  status.className = isError ? 'error' : '';
};

// One write: create feedback/<random id> (fails if it exists), with created_at set by the server so
// the rules can check it equals request.time.
async function save(fields) {
  const id = crypto.randomUUID().replace(/-/g, '');
  const toValue = (v) => ({ stringValue: String(v) });
  const body = {
    writes: [{
      update: {
        name: `${DATABASE}/documents/feedback/${id}`,
        fields: Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== '' && v != null).map(([k, v]) => [k, toValue(v)]))
      },
      currentDocument: { exists: false },
      updateTransforms: [{ fieldPath: 'created_at', setToServerValue: 'REQUEST_TIME' }]
    }]
  };
  const response = await fetch(COMMIT_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}));
    throw new Error(detail?.error?.status || `HTTP ${response.status}`);
  }
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const text = message.value.trim().slice(0, 5000);
  const address = email.value.trim().slice(0, 200);
  if (!text) {
    setStatus('Write a line first.', true);
    message.focus();
    return;
  }
  send.disabled = true;
  setStatus('Sending…');
  try {
    const { retry_device_id: deviceId, retryLastHandoffId } = await chrome.storage.local.get(['retry_device_id', 'retryLastHandoffId']);
    await save({
      message: text,
      email: address,
      ...context,
      handoff_id: context.handoff_id || retryLastHandoffId || '',
      device_id: deviceId || ''
    });
    track('Feedback Sent', { surface: context.surface, site: context.site || null, kind: context.kind || null, has_email: Boolean(address), chars: text.length });
    form.hidden = true;
    $('thanks').hidden = false;
  } catch (error) {
    // The text stays in the box; the button becomes a retry.
    send.disabled = false;
    send.textContent = 'Try again';
    setStatus(`Couldn't send it (${String(error?.message || error).slice(0, 60)}). Your text is still here.`, true);
  }
});
