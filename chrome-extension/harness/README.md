# Harness: the extension on the real chatgpt.com and claude.ai

Runs the real content script (`../content.js`, whatever the manifest lists) on the real sites without
installing the extension, with a stubbed `chrome`. Made for Claude's built-in browser pane (`navigate` +
`javascript_tool`), but any browser tab where you can run code in the console works. Adapted from
maxmemory's `chrome-extension/harness/chatgpt/`.

```
node chrome-extension/harness/serve.js        (or: npm --prefix chrome-extension run harness)
```

1. Open http://localhost:5199/harness/load.html. It packs the content scripts, `stub.js` and `boot.js`
   into `window.name`.
2. In the **same tab**, go to https://chatgpt.com/ or https://claude.ai/new from the address bar (the
   pane's `navigate`). `window.name` survives that, but not a redirect the site makes itself (for
   example claude.ai sending a signed-out tab to `/login`), so be signed in to the site in that browser first.
3. Run `new Function(window.name)()`. It answers `{ status: 'injected', files: 1, errors: [] }`.
   Through `javascript_tool` the first call after a navigation can answer an `EvalError` (CSP); the same
   call again goes through.

Both sites' CSPs refuse scripts and fetches from localhost, which is why the code travels in `window.name`.
After editing an extension file, start again from step 1. A reload clears `window.name`, but step 3 kept the
code in the tab's sessionStorage: `new Function(sessionStorage.retryHarness)()`. Moving between chats
inside either site doesn't reload, so the script keeps running, as it would in the extension.

On the page, `window.__retry` has:

| | |
|---|---|
| `__retry.buttons()` | the Retry buttons on the page: text, which style, visible or not |
| `__retry.events()` | the analytics events the page sent (`TRACK` messages), in order |
| `__retry.sent` | every `chrome.runtime.sendMessage` |
| `__retry.store` | the stubbed `chrome.storage.local` (in memory, gone on reload) |
| `__retry.opened` | `window.open` calls; no tab opens unless `__retry.allowOpen = true` |
| `__retry.alerts` | `alert()` calls (recorded, so they don't block the page) |
| `__retry.handoff()` | what a Retry click stored for the other site (`{ retryHandoff }`), ready to pass as `seed` there |
| `__retry.allowApi` | `false` by default: the content script's reads of the site's API are refused, so a click uses the page-text fallback and reads nothing beyond the page. Set `true` to walk the API path |
| `__retry.apiCalls` | the API requests the script made or tried |
| `__retry.reply = (m) => …` | answer a `sendMessage` differently (default `{ ok: true }`) |

**Walking a retry end to end.** The two sites can't share the stub's storage, so carry it by hand:

1. On chatgpt.com, open a chat, click "Retry in Claude", then copy `JSON.stringify(__retry.handoff())`.
2. Pack again (`load.html`), go to claude.ai/new, and inject with that seed:
   `new Function(window.name)({ seed: { retryHandoff: { to: 'claude', from: 'chatgpt', text: '…', at: Date.now() } } })`.
   The script fills Claude's composer as it would after a real click (it waits 600 ms for the site to restore
   any unsent draft, then replaces it). Same the other way with `to: 'chatgpt'`.
3. Clear the composer afterwards: both sites keep an unsent draft.

How it differs from the installed extension: the script runs in the page's own JavaScript world, not an
isolated one; `load` has already fired when it starts (boot.js runs `load` listeners at once); and the
background (`background.js`, `mixpanel.js`) doesn't run, so nothing reaches Mixpanel. Check tracking with
the unpacked extension loaded in Chrome (`chrome://extensions` → Load unpacked → `chrome-extension/`).

## Walks

**2026-12-04, before the rewrite (store 1.0):** no Retry button on either site (both changed their markup),
and ChatGPT's `#prompt-textarea` was gone; only the prefill on Claude worked.

**2026-12-04, after the rewrite (page-text fallback, `allowApi` off):**
- ChatGPT chat: a "Retry in Claude" button in each reply's action bar. Clicking the last one stored the earlier
  exchange plus the last prompt (a file-only first message shows as `[attached file]`) and opened claude.ai/new.
- claude.ai/new: the handoff replaced the restored draft in the composer; `Retry Prefilled` sent.
- Claude chat: a "Retry in ChatGPT" button in the reply's action bar; a one-exchange chat hands over just the prompt.
- chatgpt.com: the handoff filled the composer and the send button was enabled.
- Not walked yet: the API path (reading `/backend-api/conversation/<id>` and
  `/api/organizations/<org>/chat_conversations/<id>` with the session), which is what the extension uses first.

**2026-12-04, full round trip, both read paths (1.0 → 1.1):** ChatGPT → Claude → ChatGPT → Claude on fresh
two-exchange chats, each click done once with `allowApi` off and once on; both paths gave the same handoff
every time, and both composers filled and sent. Found and fixed in 1.1:
- ChatGPT squeezed the button to 32px (`.turn-action-controls button:not([data-turn-action-width="content"])`),
  so its outline cut through the label. The button now carries that attribute and `width: auto`.
- Retrying a chat that began with a handoff nested a second `<conversation>` inside the first; the wrapper on
  the first message is now unwrapped into one flat transcript ("a conversation I had with ChatGPT and Claude").
- ChatGPT keeps the previous chat's turns hidden in the DOM after moving between chats, so the page fallback
  read the other chat's prompts too; it now reads only the clicked reply's `<main>`. It also dropped the "…"
  ChatGPT adds to a clamped long prompt.
- On Claude the button sat after the hover-only timestamp (a gap under the reply); it now follows Claude's
  own buttons.

**2026-12-05, 1.1.1 tracking (API path on, both directions):** injected through the pane's JavaScript tool
(the local server isn't reachable from the pane in a cloud session). Each handoff's `Retry Clicked`, `Retry Tab
Opened`, `Retry Handoff Received`, `Retry Prefilled` and `Retry Sent` carried one `handoff_id`; the snippet came
out scrubbed (`[email]`, `[secret]`); `edited` was true after typing before sending; a 5-minute-old handoff gave
`Prefill Failed reason:expired`; `Site Active` fired 30 s after load. Found:
- ChatGPT's send button is now `form button[type=submit][aria-label="Send"]` (no id or test id).
- Claude's composer is a tiptap ProseMirror editor in a form.
- Without page focus neither editor accepts the paste or `insertText`: click into the composer first (in the
  same `browser_batch` as the injection), or the walk shows `Prefill Failed reason:insert_failed`.
- The first `new Function` after a navigation can hit the CSP; the same call again goes through.
