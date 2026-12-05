# Report: wide release, chunk 2 (1.3.0). Keep and reuse your conversations, on your own computer

## For the founder

**What changes, as a user sees it:** the ▾ menu gains **Save conversation**; every chat they continue or copy is
kept under **Recent** (the last 50, can be switched off); and the toolbar popup's "coming soon" teaser is now
**Saved · Recent** lists with search, where each chat can be continued in Claude or ChatGPT, copied, opened at its
original chat, saved (Recent) or deleted. All of it stays on their computer.

**What could break, and can it be undone:**
- The handoff itself: the Recent write happens after the handoff is written and isn't awaited, so a storage failure
  can't stop a Continue. A Copy is stored only once the clipboard write succeeded.
- A user's saved list can only be lost the way the popup says: deleting, clearing Recent, or uninstalling.
- The popup changed completely (the teaser and its `Saved Teaser Clicked` event are gone).
- Undo: publishing 1.2.0's code again as 1.3.1 (another review). Saved chats would stay in IndexedDB, unused.

**How I know:**
- **Real sites, in the browser pane** (API path and page path): Save on a ChatGPT chat and a Claude chat gave
  the right messages (ending with the reply), the chat's own title, its URL, and the toast. A Claude chat that was
  itself a round trip saved as one flat transcript. Continue on both sites produced the Recent record, identical
  to the handoff. A saved chat handed to claude.ai/new (as the popup's Continue writes it) filled the composer.
  Composer cleared afterwards.
- **Unpacked extension in Chromium** with mock pages for both sites (the popup and IndexedDB can't run in the pane):
  - save on both sites, and saving again updates it instead of duplicating;
  - Continue and Copy add to Recent, without a second copy of a saved chat;
  - with the switch off, nothing is added;
  - search finds a word from inside a message;
  - popup Copy, popup Continue (filled the other site's composer), Delete;
  - Mixpanel received the new events with counts only.
- **Load:** 300 saved + 50 recent generated 128k-character chats (33 MB on disk). The popup lists all 300 in 60–90 ms.
  The first full-text search loads everything and keeps up with typing, and later searches take about 35 ms.
  Recent stays at 50.
- **Package:** `release-1.3.0.zip`, 16 files, 42 KB (adds `store.js`). No new permissions.

**What I couldn't check:**
- The popup in your own Chrome and its look in the light and dark system themes. I only saw it light, in Chromium.
- "Open original" and Continue opening real tabs from the popup. In Chromium the tab opened, but it went to the
  real site, which I had replaced with mock pages for the test.
- Copy → Recent on the real sites (the pane denies the clipboard).
- A popup Continue landing on chatgpt.com (I walked it on claude.ai; it's the same receiving code 1.2.0 walked on
  both).

**Decisions you may want to reverse** (each with its undo below):
1. **Save includes the clicked reply**, and the text ends "Pick up from there. My next message:" for the person to
   type after. Continue and Copy still end at the prompt, as before.
2. **Continue or Copy on a chat that's already saved only moves it to the top of Recent.** The version you saved is
   kept, not overwritten.
3. **The popup reads IndexedDB itself**, not by message through the background as the ticket said, so a list of
   long chats opens fast. The background still does all writes coming from the sites.
4. **Each popup item offers Continue in both AIs** (the other one highlighted), so a chat can also restart on its own
   site.
5. **Ticket defaults taken:** Recent on (decision 1), nothing about paying (decision 2).

**Before publishing:** deploy the landing page so the privacy policy's new paragraph is live (the listing links it).

**The ask: come and look before publishing** (menu item, popup, wording). Load `chrome-extension/` unpacked from
this branch, then:
- **ChatGPT and Claude:** ▾ → Save conversation under a reply; read the toast.
- **Popup:** the Saved tab, open an item, try Continue in the other AI, Copy, Open original, Delete; the Recent tab
  after a Continue, the switch and Clear recent; search a word from inside a chat.
- Screenshots from Chromium are in the project files, `build-1.3.0/`.

## What changed for users
- ▾ menu: Continue · Copy conversation · **Save conversation** ("on this computer") · other AIs · Something wrong?.
- Save toast: "Saved. Find it in the extension's popup." (or "Saved again (updated)…") plus "Click the extension's icon
  in the toolbar, top right ↗ (under the puzzle piece if it isn't pinned)." A failed read shows toast a as before;
  a failed write says "Couldn't save this conversation." with Something wrong?.
- Popup: tabs Saved (count) · Recent (count), search box, list (site logo, title, turns, relative date; "Saved ·" on
  Recent items that are saved). Click an item for Continue in Claude / Continue in ChatGPT / Copy / Open original /
  Save (Recent, unsaved) / Delete. Empty states say what to do. Recent tab: "Keep recent conversations on this
  computer" switch and Clear recent (click twice). "Stored only on this computer. Uninstalling the extension removes
  them." How to use is folded (open when both lists are empty). Footer: Something wrong? · Questions? @njraladdin
  on X · version.
- Privacy policy: a paragraph on saved and recent conversations (the ticket's sentence, plus where they're kept,
  the 50 limit and the switch).

## Tracking (new; none renamed)
`Conversation Saved {from, turns, chars, is_update, quota_mb (first save only)}` · `Recent Setting Changed {on}` ·
`Recent Cleared {count}` · `Popup Opened {saved_count, recent_count}` (was no properties) · `Saved Searched {tab,
query_chars, results}` (once per popup open) · `Saved Conversation Used {action: copy|continue|open|delete|save, kind:
saved|recent, age_days, from, to (continue), handoff_id (continue)}` · `Retry Tab Opened.surface: 'popup'`. The
receiving tab's `Retry Handoff Received` / `Retry Prefilled` / `Retry Sent` carry the popup's `handoff_id`. `Retry
Failed.to: 'saved'` when Save can't read the chat. Removed: `Saved Teaser Clicked` (the teaser is gone).

## What the re-check changed
Nothing. The quota claim holds (10,737 MB on the extension origin without `unlimitedStorage`).

## Decisions, and how to undo each
- **Save includes the reply** (`includeReply` in the four readers, `formatSaved`). Why: a saved chat without its last
  answer would be missing what the person saved it for. `HANDOFF_RE` also accepts the saved ending, so a chat
  that began from a saved item still unwraps into one flat transcript. Undo: call `readConversation` without
  `includeReply` in `onSave` and use `formatHandoff`.
- **One record per chat** (`<site>:<conversation id>`) with `saved_at` and `recent_at`, so "if it's also saved,
  don't store it twice" holds. A Recent hit on a saved chat only bumps `recent_at`. Delete removes a chat from the
  tab you're on, and the record goes once it's in neither list. Undo: `putConversation` / `removeFrom` in `store.js`.
- **Recent from Copy only after the copy succeeded.** Why: a failed copy isn't a use. Undo: move the
  `storeConversation('recent', …)` call in `onCopyConversation` above the `ok` check.
- **The popup reads IndexedDB directly** (same origin), and full text loads only on the first keystroke. Undo: route
  `listItems`/`getBody` through background messages.
- **The popup's Continue writes the full handoff, then opens the tab** (`chrome.tabs.create`, no user-activation
  needed) since the popup closes when the tab opens. No pending marker is needed.
- **Title:** API title → the tab's title (page fallback, " - Claude" stripped) → first user message, 60 characters
  (after unwrapping a handoff).
- **Chats with no id in the URL** are keyed by their path.
- **Clear recent asks for a second click** instead of a confirm dialog.

## Evidence
- Real sites: `chrome-extension/harness/README.md` → *Walks* → "2026-12-05, 1.3.0".
- Chromium runs: scripts kept outside the repo (one-off). Results are quoted above. Screenshots are in the project
  files, `build-1.3.0/`.
- `node scripts/release.js package` → `release-1.3.0.zip`: background.js, content.js, feedback.{css,html,js}, icons ×4,
  manifest.json, mixpanel.js, pages.css, popup.{css,html,js}, store.js.

## How this run went
- Ran in this thread (the ticket asks for your eyes), in a cloud session. Your computer was linked only for the
  browser pane walk.
- Read the ticket, `content.js`, `background.js`, `popup.*`, `mixpanel.js`, the harness, `release.js`, the privacy
  policy, and the 1.2.0 report.
- Branched from GitHub's `main` (`7e3ebfa`, which already dropped the duplicate 1.2.0 ticket).
- Playwright can't intercept tabs the extension itself opens, so the popup's Continue test opened a real Claude
  page (a Cloudflare challenge) that I then pointed at the mock. Worth knowing for the next popup test.
- Found and fixed while checking: the Recent switch showed on the Saved tab (a CSS `display` beat `hidden`).
- No events went to the real Mixpanel: every Chromium run answered Mixpanel locally.

## Not done, and why
- The popup in your Chrome, both themes, and the store screenshots: they're yours to check.
- No `research/releases.md` or `watching.md` rows: they go in when it's published.

## How it ships
1. Merge the PR (`manifest.json` is already 1.3.0). 1.2.0 isn't published yet, so publishing this ships both.
2. Deploy the landing page (privacy policy), and the Firestore rules from 1.2.0 if not done yet.
3. Walk it yourself (the ask above), then `node scripts/release.js upload` and `publish --confirm`.
4. `research/releases.md`: "<date> | 1.3.0 | Save conversation, Recent, popup Saved/Recent with search (local)".
5. `research/watching.md`: the row in the ticket (*Numbers it should move*), read on publish date + 14 days.

## What to watch after
- Takers: devices with a `Conversation Saved`, or `Saved Conversation Used` with `kind: recent`. Their return share
  (3+ days in 14) against non-takers.
- `Saved Conversation Used` by action and `age_days`, and `Popup Opened` with non-zero counts.
- `quota_mb` (expect thousands), `Recent Setting Changed {on: false}` share, and any `Error` with
  `function_name: storeConversation`.
- That `Retry Prefilled` per `Retry Clicked` doesn't drop from 1.2.0.
