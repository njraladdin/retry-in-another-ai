# Report: wide release, chunk 1 (1.2.0). Continue in X with a menu, a popup, failures that never strand anyone

## For the founder

**What changes, as a user sees it:** the button under every reply now reads "Continue in Claude ▾" (or "Continue in
ChatGPT ▾"); the ▾ menu has Copy conversation, Gemini/Grok/Perplexity/DeepSeek marked "soon", and Something
wrong?; the new tab opens the moment you click; any failure shows a small message with the text to copy; clicking
the toolbar icon opens a popup.

**What could break, and can it be undone:** the pill is wider than 1.1.1's button (166 px against about 130). On a
very narrow ChatGPT column (reply under ~330 px) it wraps to a second line under the action bar; ChatGPT's own
buttons don't move. The instant-open change rewrites the handoff between tabs, the core flow. If either goes
wrong, `Buttons Missing` or a drop in `Retry Prefilled` shows it within a day, and the only undo is publishing
1.1.1's code again as 1.2.1 (another store review).

**How I know:**
- Walked on the real chatgpt.com and claude.ai in the browser pane (dark theme), API path on. That covered the pill
  in both action bars, the menu (including on Claude after the pointer left the hover-only bar), Copy, the Gemini
  vote, a Continue click (the tab opened 2 ms after the click, before any API request), and a late handoff filling
  both composers 2.5–3 s after the page loaded. It also showed toasts b, c and d and a flat round-trip transcript.
- Unpacked extension in Chromium (real `chrome.storage` across tabs, mock pages for the two sites): Continue opened
  the tab after 105 ms, the API read took 1.5 s, and the new tab still filled. One `handoff_id` ran through
  Tab Opened → Clicked → Received → Prefilled, and "Something wrong?" opened `feedback.html` with the context.
- The zip builds: 15 files, 33 KB, manifest 1.2.0, no new permissions (only the `action` key).

**What I couldn't check:**
- **Feedback doesn't save yet.** Firestore still refuses writes until you deploy the rules (below). The write
  reaches Firestore from the extension page with no host permission; it came back `PERMISSION_DENIED`.
- The light theme on both sites (your accounts are in dark).
- Copying to the clipboard on the real sites: the pane denies the clipboard to pages. I checked it in Chromium
  with the unpacked extension.
- The real signed-out redirect on Claude. I faked signed-out instead.
- A 128k-character chat.
- Events reaching Mixpanel. I blocked Mixpanel in the end-to-end run. One earlier local run did send two test
  events (`Popup Opened`, `Saved Teaser Clicked`) from a throwaway device.

**Decisions you may want to reverse** (each has its *why* and *how to undo* below):
1. An extra failure kind, **"blocked"**: when the browser refuses the new tab, a toast says so and offers [Open
   Claude] and [Copy conversation].
2. **"Copy what's visible"** (toast a) copies the chat's on-screen text, because the ticket's rule ("only if the page
   fallback got anything") can never be true when that toast shows.
3. The manifest `description` is now the new short description. It's part of the listing, so 1.2.0 changes the
   store's one-liner on its own.

**Before publishing, two things only you can do:**
1. From `landing-page/`: `firebase deploy --only firestore:rules --project retry-in-another-ai-landing`. Then send a
   test message from the feedback page and look for it in Firestore → `feedback`.
2. Deploy the landing page too, or at least `privacy-policy.html` (it now covers Copy and feedback in Firebase).
   The listing links to it.

**The ask: come and look before publishing.** Load `chrome-extension/` unpacked (or the PR's branch). Then check:
- **ChatGPT, light and dark:** the pill under a reply, the ▾ menu, Copy conversation, then paste somewhere.
- **Claude:** the same, plus Continue in ChatGPT end to end.
- **Popup:** click the toolbar icon. The layout, and "Tell me more" → "Thanks, noted".
- **Feedback page:** after the rules deploy, send one message.
- **Listing:** read the draft in `execution/built/2026-12-05-wide-release-1.listing.md` and take the screenshots.

## What changed for users
- Button: "Continue in Claude" / "Continue in ChatGPT", tooltip "Open Claude with this conversation so far, ready to
  send", with a ▾ half in the same pill.
- Menu (▾): Continue · Copy conversation ("paste into any AI") · Gemini, Grok, Perplexity, DeepSeek ("soon") ·
  Something wrong?. It's a list in `menuItems()` so chunk 2 can add items. It lives on `<body>`, positioned under
  the pill (above when there's no room). It closes on an outside click, Escape (focus returns to ▾), scroll or
  resize. Arrow keys, Home and End move between items, and ArrowDown on the ▾ opens it. It follows the site's
  theme (`dark` class / `data-mode`, else the text colour's luminance).
- Continue: the tab opens inside the click. The conversation is read after that, and the new tab waits for it.
- Toasts: a (can't read), b (handoff arrived failed, or never completed within 60 s), c (signed out: the handoff
  stays for its 2 minutes so the page after sign-in fills it), d (no composer / insert failed), blocked (see
  decisions), plus "Copied. Paste it into any AI." and the other-AI vote toast.
- Copy conversation: the same text Continue would hand over, put on the clipboard.
- Popup: name and one line, How to use, Saved conversations (coming soon + Tell me more), footer: Something
  wrong? · version. Sections are separate blocks for chunk 2.
- Feedback page `feedback.html`: message (≤5,000), optional email (≤200), hidden context, "Thanks, I read every one
  of these", retry on failure, footer "Or find me on X: @njraladdin".
- Privacy policy: Continue/Copy wording, menu and popup usage events, a *Feedback you send* section, Firebase as a
  processor.

## Tracking (new events add to 1.1.1's, none renamed)
`Retry Clicked.surface` and `Retry Tab Opened.surface` (`button`|`menu`) · `Menu Opened {site}` · `Conversation
Copied {surface, …same properties as Retry Clicked}` · `Other AI Clicked {ai, site}` · `Failure Shown {kind:
a|b|c|d|blocked, site}` · `Fallback Copied {site, kind: a|c|d|blocked|other_ai|copy_retry}` · `Popup Opened` ·
`Saved Teaser Clicked` · `Feedback Opened {surface, site, kind}` · `Feedback Sent {surface, site, kind,
has_email, chars}` · `Retry Handoff Received.waited_ms` · `Retry Prefill Failed.reason` gains `source_failed`
and `source_timeout` · `Retry Failed.to: 'clipboard'` when a copy can't read the chat.

## What the re-check changed
Nothing in the plan. Noted in the ticket's build log: the privacy policy's X-only contact was already committed,
and the Firestore REST call works from an extension page without a host permission (checked before building on it).

## Decisions, and how to undo each
- **Pending marker + polling.** The click writes `{pending: true}` with the `handoff_id`, then opens the tab. The new
  tab accepts a handoff only if it's for its site and (when found after load) no older than 4 s, so tabs already
  open never pick one up. It polls every 250 ms for up to 60 s for the completed handoff. Polling rather than
  `storage.onChanged` keeps it identical in the harness. Undo: `LATE_HANDOFF_WINDOW_MS`, `PENDING_WAIT_MS`,
  `waitForHandoff()` in `content.js`.
- **"Blocked" toast** (beyond a–d). Why: the instant open should make it rare, but if Chrome still refuses, the
  handoff is waiting and one click finishes it. Undo: the `if (!tabOpened)` block in `finishContinue`.
- **"Copy what's visible" copies the chat's on-screen text** (`visibleThreadText`). Why: see the email. Undo: pass
  `null` there to drop the button.
- **Feedback opens through the background** (`OPEN_FEEDBACK` → `chrome.tabs.create`, no permission needed), not
  `window.open` from the page, which would need `web_accessible_resources` and make the extension detectable by
  sites. Undo: the `OPEN_FEEDBACK` branch in `background.js`.
- **Firestore write via `documents:commit`** with a `REQUEST_TIME` transform on `created_at`, because a plain create
  can't set a server timestamp and the rules require `created_at == request.time`. Empty context fields are left
  out of the document.
- **Manifest description** = the new short description. Undo: restore 1.1.1's line in `manifest.json`.
- **The "soon" AIs have a dashed placeholder icon**, not their logos (no third-party marks in the menu).
- **The pill may wrap on very narrow ChatGPT columns** rather than hiding its label. Undo/alternative: a container
  query that hides the label under a width.
- **Clipboard:** the write starts inside the click with a `ClipboardItem` whose text resolves after the read,
  so a slow API read doesn't lose the click's permission. It falls back to `writeText`, then to a hidden textarea.
  If all three fail, a "Ready to copy" toast asks for one more click.

## Evidence
- Real sites: `chrome-extension/harness/README.md` → *Walks* → "2026-12-05, 1.2.0".
- Chromium + unpacked extension: popup screenshot, feedback page (`PERMISSION_DENIED` until the rules are deployed),
  end-to-end Continue across two tabs through real `chrome.storage`, feedback opened from the menu.
- `node scripts/release.js package` → `release-1.2.0.zip`: background.js, content.js, feedback.{css,html,js},
  icons ×4, manifest.json, mixpanel.js, pages.css, popup.{css,html,js}. No harness, scripts or docs.

## How this run went
- Ran here (the ticket asks for the founder's eyes), in a cloud session with the founder's computer linked.
- Read the ticket, `content.js`, `background.js`, `mixpanel.js`, the harness, `release.js`, the privacy policy and the
  landing page's Firebase config.
- The pane can't reach the cloud session's localhost, and pasting the 50 KB harness into each page was costly. I
  packed it on github.com in the pane instead (same-origin raw fetch of the pushed branch), now in the harness
  README. A first try put a packed HTML file in the repo folder on the founder's computer. The pane refuses
  `file://`, so I deleted that file again.
- The pane blocks tabs that pages open and denies them the clipboard. So the real-site walk checked the "blocked"
  toast instead of a real second tab, and the clipboard was checked in Chromium.
- `npx terser` (to shrink the payload) was refused by the session's safety check. I didn't need it.
- I sent two test events to the real Mixpanel project before I started blocking it (see the email).
- On the founder's computer the repo's `main` has a local commit, `30123b9 backup`, that isn't on GitHub, plus
  uncommitted changes. This PR is based on GitHub's `main` (`14a7953`) and I didn't touch those.

## Not done, and why
- Firestore rules deploy and the feedback walk (step 6): need the founder's Firebase login.
- Light-theme screenshots, store screenshots: the founder's accounts are in dark; screenshots are theirs.
- A 128k-character chat: not walked this time. The read and format code is unchanged from 1.1.1, which walked it.

## How it ships
1. Merge the PR. `manifest.json` is already 1.2.0.
2. `firebase deploy --only firestore:rules --project retry-in-another-ai-landing`. Then deploy the landing page so
   the privacy policy is live.
3. Walk it yourself (the ask above), then `node scripts/release.js upload` and `publish --confirm`.
4. Paste the listing draft and screenshots in the dashboard.
5. Add a `research/releases.md` row: "<date> | 1.2.0 | Continue in X + ▾ menu (copy, other-AI votes, feedback),
   instant tab, failure toasts, popup".
6. Add the `research/watching.md` row from the ticket (*Numbers it should move*).

## What to watch after
- `Retry Tab Opened.ok` false share → about 0, and clicks with no outcome → 0.
- `Buttons Missing` (the pill is wider) and `Failure Shown` by kind.
- `Conversation Copied` against `Retry Clicked`, `Other AI Clicked` by AI, and `Saved Teaser Clicked` per
  `Popup Opened`.
- The `feedback` collection, newest first.
