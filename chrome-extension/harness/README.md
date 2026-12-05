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

**From a cloud session** (the local server isn't reachable from the pane): push the branch, open the repo on
github.com in the pane (signed in), and pack there with the pane's JavaScript tool. Same-origin `fetch` of
`/njraladdin/retry-in-another-ai/raw/<branch>/chrome-extension/<file>` reads `content.js`, `harness/stub.js`,
`harness/boot.js` and `manifest.json`; build `window.name` exactly as `load.html` does, then `navigate` to the
site. Going chatgpt.com → claude.ai directly clears `window.name`, so pack on GitHub again before the second site.
The pane blocks tabs a page opens (`window.open` returns null), and denies the clipboard to pages.
After editing an extension file, start again from step 1. A reload clears `window.name`, but step 3 kept the
code in the tab's sessionStorage: `new Function(sessionStorage.retryHarness)()`. Moving between chats
inside either site doesn't reload, so the script keeps running, as it would in the extension.

On the page, `window.__retry` has:

| | |
|---|---|
| `__retry.buttons()` | the Continue pills on the page: text, visible or not |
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

**2026-12-05, 1.2.0 (Continue + ▾ menu, instant tab, failure toasts):** packed from GitHub in the pane, API path on.
- ChatGPT (dark, 1024 px): "Continue in Claude ▾" sits in the action bar's row after ChatGPT's own buttons, nothing
  shifted. With the reply column squeezed to 300 px the pill wraps to a second line under the bar; the site's
  buttons stay put. The ▾ menu opens below (above when there's no room), in the site's dark theme; arrow keys and
  Escape work; Copy conversation read through the API and showed "Copied".
- Continue: `window.open` ran 2 ms after the click, before the first API request. The pane blocks tabs a page
  opens, which showed the "browser blocked the new tab" toast with Open Claude / Copy conversation.
- claude.ai/new and chatgpt.com: seeded with a *pending* handoff, completed 2.5–3 s later; both composers filled
  (`Retry Handoff Received waited_ms` 2540 / 3071, then `Retry Prefilled paste`). Composers cleared afterwards.
- Toasts on the real sites: b (handoff marked failed) on chatgpt.com; c (signed out, faked by answering
  `/api/organizations` with 403) on claude.ai, which keeps the handoff and shows no d after the 20 s wait; d (composer
  hidden with CSS) on claude.ai.
- Claude chat: the pill follows Claude's buttons; the menu stays open after the pointer leaves the hover-only bar;
  Gemini shows the vote toast; a round trip (ChatGPT → Claude → ChatGPT) gives one flat transcript.
- Not checkable in the pane: the clipboard (the pane denies it to pages; checked in Chromium with the unpacked
  extension instead), and the popup and feedback page (extension pages; also checked there).

**2026-12-05, 1.3.0 (Save conversation, Recent):** packed from GitHub in the pane; saves and recents show up as
`STORE_CONVERSATION` messages in `__retry.sent` (the harness has no background or IndexedDB).
- ChatGPT chat ("Prime number answer"): the ▾ menu shows Save conversation after Copy. Save under the last reply,
  API path: four messages ending with the reply, the chat's own title, the `/c/<id>` URL, text ending "Pick up from
  there. My next message:", and the "Saved" toast with its toolbar pointer. Page path: the same messages and title
  (from the tab's title). Continue: a `recent` record identical to the handoff text (the pane blocked the tab as
  before). Copy stores no recent in the pane, because the pane denies the clipboard (only a successful copy counts).
- Claude chat ("Prime number square", itself a round trip): Save, API and page path, gave the same text with one
  flat `<conversation>` ("had with ChatGPT and Claude"); Continue gave a `recent` record ending at the prompt.
- claude.ai/new seeded with the saved text as a popup Continue would write it (`from: 'claude'`, `to: 'claude'`):
  `Retry Prefilled paste`, the composer showed the transcript ending "Pick up from there. My next message:".
  Composer cleared afterwards.
- Not checkable in the pane: the popup and IndexedDB (extension pages; checked in Chromium with the unpacked
  extension and mock pages for both sites, plus 300 saved + 50 recent generated 128k-character chats).
