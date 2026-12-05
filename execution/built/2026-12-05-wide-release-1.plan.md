# Ticket: wide release, chunk 1. "Continue in X" with a menu, a popup home, failures that never strand anyone (1.2.0)

## For the founder

**What changes for users:**
- The button now reads **"Continue in Claude"** (or "Continue in ChatGPT"), with a small **▾** next to it.
- The ▾ menu offers:
  - **Copy conversation**, to paste into any AI;
  - **Gemini, Grok, Perplexity and DeepSeek**, each marked "coming soon";
  - **Something wrong?**
- The new tab opens instantly.
- If anything fails, the person is told why and given the conversation to copy, so it never just does nothing.
- Clicking the toolbar icon opens a small popup: how to use it, a "Saved conversations, coming soon" section, and
  a feedback link.
- The store listing is rewritten around continuing a conversation.

**Why this chunk first:** it's the frame every later idea lands in. The button and menu are where continue,
copy and other AIs live. The popup is where saved chats, an account and plans will live. And it fixes the path
that lost 2 of our 3 real users (a click that did nothing). Everything in it is cheap, needs no new permission,
and each piece ships with its tracking, so the release itself is the experiment. Saving chats waits for chunk 2,
because it needs a decision on the `unlimitedStorage` permission.

**Your decisions (settled 2026-12-05):**
1. **Name:** keep "Retry in Another AI". The description and screenshots lead with "continue".
2. **Feedback:** our own form, saved to **Firestore** (Firebase is needed later anyway). See section 7, including
   the setup steps only you can do.
3. **"Coming soon" AIs:** Gemini, Grok, Perplexity, DeepSeek.

**Needs your eyes:** yes. The button, the menu, the popup, every message and the listing are things users see.
Build it with Claude and look before publishing.

**What could break, and can it be undone:** the button is how people use the extension. If the menu breaks a
site's action bar, it's the 1.0 failure again. `Buttons Missing` from 1.1.1 would show it within a day, and
rolling back means re-publishing 1.1.1 (same day, plus store review time). The instant-open change touches the
handoff between tabs, which is the core flow, so the harness walk below is a must.

**Ready to build:** yes, on top of 1.1.1 (commit `8f77c2b`).

## Where it comes from

The desire-paths list (`research/how_people_use_it/desire_paths.md`). This chunk takes rows 1, 2, 8, 9, 10 and 11,
plus the popup frame for row 13. What it leaves, and why, is marked there and under *Out of scope*. The evidence is
thin (3 real users, 5 clicks), so these are bets that each come with their own measure, not fixes for proven
problems.

## What to build

### 1. The button: "Continue in X" plus ▾ (rows 1, 9)
- Relabel to "Continue in Claude" / "Continue in ChatGPT". The tooltip says what happens: "Open Claude with this
  conversation so far, ready to send".
- A narrow ▾ attached to the button's right side, in the same pill, opens a small menu anchored to it:
  1. Continue in Claude / ChatGPT (same as the button)
  2. **Copy conversation**, with the hint "paste into any AI"
  3. A divider, then Gemini · Grok · Perplexity · DeepSeek, each labelled "soon"
  4. A divider, then **Something wrong?**
- The menu closes on outside click, Escape, or scroll. It's keyboard reachable. It follows the site's light or
  dark theme, like the button already does (inherit colour).
- It must survive both action bars: the ChatGPT width squeeze (`data-turn-action-width="content"`) and Claude's
  hover-only bar. It must not shift the site's own buttons. Check the ▾ doesn't make ChatGPT's bar wrap on a
  narrow window.
- Tracking: `Retry Clicked` gets `surface: 'button'|'menu'`. Add `Menu Opened {site}`.

### 2. Open the tab instantly (row 2)
- Today, `window.open` runs after awaiting the API reads, which is the suspected popup-block on 2 of 5 real
  clicks. Open the target tab **synchronously in the click handler**, then read the conversation and write the
  handoff.
- The receiving side must wait for a handoff that arrives *after* its page loads. Today `receiveHandoff` reads
  storage once. A pending marker (written synchronously-ish at click, with the `handoff_id`) plus
  `chrome.storage.onChanged`, or polling, both work. The builder picks. The 2-minute expiry and the 20 s
  composer wait stay.
- If reading fails *after* the tab is open, the new tab must not sit empty with no explanation. Send it a "failed"
  handoff, and show message 3b there.
- Keep 1.1.1's outcome chain intact. `Retry Tab Opened.ok` should now be ~always true. That's the measure.

### 3. Failures that never strand anyone (row 2)
A small toast, in the extension's own style, near the button (source) or top-centre (target). Every toast that
has text to give has a **Copy conversation** button. Clipboard writes need a user gesture, so it's a button, not
automatic.
- a. **Source, can't read the chat** (API and page fallback both empty): "Couldn't read this conversation. [Copy
  what's visible] [Something wrong?]". Copy only if the page fallback got anything.
- b. **Target, the handoff arrived marked failed:** "Couldn't bring the conversation over. [Something wrong?]".
- c. **Target, signed out** (`signed_in:false` from 1.1.1): "Sign in to Claude, then the conversation will be
  filled in." Keep the handoff for the full 2 minutes so it still lands after sign-in if the page reloads into the
  composer. If that can't work across the login redirect, say "Sign in, then press Continue again" and offer
  [Copy conversation].
- d. **Target, no composer, or the prefill failed:** "Couldn't fill the message box. [Copy conversation]".
- e. **Target, expired** (over 2 min): nothing to show. The tab wasn't opened by a click the person is waiting on.
- Tracking: `Failure Shown {kind: a|b|c|d, site}`, `Fallback Copied {kind}`.

### 4. Copy conversation, for any AI (rows 2, 8)
- The menu item reads the conversation exactly like Continue does, and puts the same `formatHandoff` text on the
  clipboard. Show a toast: "Copied. Paste it into any AI."
- Clipboard from a content script on an https page, inside the click: `navigator.clipboard.writeText`. No new
  permission. If it throws, fall back to a hidden textarea plus `execCommand('copy')`.
- Tracking: `Conversation Copied {surface: 'menu'|'toast', from, messages, chars, handoff_id}`. It carries the
  same snippet and properties as `Retry Clicked`, so copies can be read like continues.

### 5. Other AIs, "coming soon" (row 8)
- Clicking Gemini, Grok, Perplexity or DeepSeek shows: "Continue in Gemini is coming. Your click counts as a
  vote. For now: [Copy conversation]".
- Honest: it says it's not built, and gives the working alternative right there.
- Tracking: `Other AI Clicked {ai, site}`. Then `Fallback Copied` from that toast, with `kind: 'other_ai'`.

### 6. The toolbar popup: the future home (rows 10, 13)
- Add `action.default_popup` (`popup.html`, plain HTML/CSS/JS like the rest, no build). The `action` key is not a
  permission, so there's no re-consent prompt.
- Layout, top to bottom:
  - Name and one line on what it does.
  - "How to use": the button under any reply on ChatGPT or Claude, and the ▾ menu.
  - **Saved conversations**: an empty state reading "Coming soon: save conversations and reuse them anywhere".
    A [Tell me more] link adds a vote and shows "Thanks, noted".
  - Footer: Something wrong? · version.
- No sign-in, no account and no pricing, not even greyed out. Those come when there is something real behind them.
- Tracking: `Popup Opened`, `Saved Teaser Clicked`, `Feedback Opened {surface: 'popup'|'menu'|'toast'}`.

### 7. Feedback, saved to Firestore (row 10)
- **The form is an extension page,** `feedback.html` (plain HTML/JS, opened in a new tab by every "Something
  wrong?" link). It holds one text box ("What happened, or what do you wish it did?"), an optional email, and a
  Send button. It fills in hidden context itself: `version`, `site` and `surface` (from the URL params of the
  link that opened it), the device id from `chrome.storage.local`, `kind` (the failure kind, if opened from a
  failure toast) and the last `handoff_id`. A report can then be matched to its Mixpanel timeline.
- **It writes with the Firestore REST API** (`POST https://firestore.googleapis.com/v1/projects/<project>/databases/(default)/documents/feedback?key=<web API key>`).
  No Firebase SDK and no build step, matching the rest of the extension. An extension page can call it without
  a new permission, because Firestore's REST endpoint answers CORS. **Check this in the unpacked extension
  first.** If it fails, stop and ask rather than add a host permission.
- **The document:** `{ message (≤ 5,000 chars), email (optional, ≤ 200), version, site, surface, kind, device_id,
  handoff_id, created_at: server timestamp }`. Show "Thanks, I read every one of these" on success, and keep the
  text with a retry button on failure.
- **Which Firebase project:** **`retry-in-another-ai-landing`** (settled 2026-12-05: the founder created the
  database there). It's the same project as the landing page (`landing-page/.firebaserc`).
- **Security rules** (`landing-page/firestore.rules`, deployed with `firebase deploy --only firestore:rules`).
  Anyone can create a well-formed feedback doc. Nobody can read, change or delete through the API. You read in
  the console.
  ```
  rules_version = '2';
  service cloud.firestore {
    match /databases/{db}/documents {
      match /feedback/{id} {
        allow create: if request.resource.data.keys().hasOnly(
                           ['message','email','version','site','surface','kind','device_id','handoff_id','created_at'])
                      && request.resource.data.message is string
                      && request.resource.data.message.size() > 0
                      && request.resource.data.message.size() <= 5000
                      && (!('email' in request.resource.data) || (request.resource.data.email is string
                          && request.resource.data.email.size() <= 200))
                      && request.resource.data.created_at == request.time;
        allow read, update, delete: if false;
      }
      match /{document=**} { allow read, write: if false; }
    }
  }
  ```
  Spam risk: the key is public, as every Firebase web key is, so anyone could post junk. The size limits cap the
  damage. Add App Check later if junk actually shows up.
- **Setup steps for the founder** (one-time, in the Firebase console for `retry-in-another-ai-landing`):
  1. ✓ **Done 2026-12-05:** the Firestore database was created in `retry-in-another-ai-landing`, the same project
     as the landing page. The builder reads its location from the console or `firebase firestore:databases:list`.
  2. Project settings → General → copy the **Web API key** and **project id** into the build. They are not
     secrets. The landing page's `App.jsx` already shows the same config.
  3. Google Cloud console → APIs & Services → Credentials → that browser key → API restrictions: allow **Cloud
     Firestore API** (plus whatever the landing page uses). Leave application restrictions off, because extension
     pages send no website referrer.
  4. From `landing-page/`: `firebase deploy --only firestore:rules` (the build adds `firestore.rules` and the
     `firestore` entry in `firebase.json`).
  5. Read feedback: Firestore → `feedback` collection, newest first.
- **Privacy policy:** add one line: feedback you send (and your email, if you choose to leave one so we can reply)
  is stored in Google Firebase to answer and improve the extension.
- **Contact, everywhere (founder 2026-12-05):** the only public contact is **X: [@njraladdin](https://x.com/njraladdin)**.
  No founder email on any page we write: privacy policy, listing text, feedback page, uninstall page. The store
  already shows the developer email. The privacy policy's contact and deletion lines were switched to X on
  2026-12-05 (uncommitted in `landing-page/public/privacy-policy.html`). The feedback page's footer says "Or find me on X:
  @njraladdin". The optional email box on the form is the *user's* address, for a reply. It stays.
- Tracking: `Feedback Opened {surface}` (already listed) and `Feedback Sent {surface, has_email, chars}`.

### 8. Listing rewrite (rows 1, 11). The founder does this in the dashboard; the build drafts the text.
- Draft: short description, long description and screenshot captions, all leading with "Continue your ChatGPT
  conversation in Claude, or your Claude conversation in ChatGPT, with one click. Or copy it for any AI."
- Remove "no data collection". It's already corrected per the 1.1.1 ticket's step 1. Keep it consistent with the
  privacy policy.
- Contact line in the description, if any: X @njraladdin only, with no email.
- New screenshots: the button and menu on both sites, and the popup. The founder takes them after the walk.
- Save the draft as `execution/2026-12-05-wide-release-1.listing.md`.

## What a fix has to survive
- Both sites, the API path and the page-text fallback, and chats with files, images or long histories (the
  128k-character chat must still continue and copy).
- ChatGPT keeps old chats' turns hidden in the DOM. The menu must anchor to the visible button.
- Claude's action bar is hover-only. An open menu must not vanish when the bar hides.
- No new permissions in `manifest.json` (only the `action` key). The Firestore call from `feedback.html` must work without a host permission. If anything seems to need one, stop and ask.
- 1.1.1's events keep their names and properties. New events add to them.

## How to check it worked
In the harness (`chrome-extension/harness/README.md`), on both sites, with `allowApi` and `allowOpen` on only for
steps 2–4:
1. Button reads "Continue in X" and ▾ opens the menu. Screenshot both sites, light and dark.
2. Continue: the tab opens at once (`__retry.opened` is recorded during the click, not after the API call). The
   receiving page fills once the handoff lands.
3. Copy conversation: the clipboard holds the transcript, and the toast shows.
4. Signed-out target, and an emptied composer selector: toasts c and d show, and Copy works.
5. Gemini in the menu: the vote toast shows, and Copy works from it.
6. Feedback: from a failure toast, send a message. It appears in Firestore with `kind`, `handoff_id` and `device_id`. A read through the REST API is refused (rules).
7. Popup: load the unpacked extension in Chrome (the harness can't show `action` popups). Click the icon and check
   the layout. Screenshot it.
8. `__retry.events()` shows every new event once per action.
Clear any composer you filled, and delete the test chats.

## Numbers it should move
- `Retry Tab Opened.ok` false share: suspected 2 of 5 before, about 0 after.
- Clicks with no outcome: 2 of 5 before (1.1), 0 after.
- New, readable from day 1: menu opens per click, copies vs continues, votes per other AI, popup opens, saved-teaser
  clicks, feedback opens, failures by kind.

Row for `research/watching.md` when it ships:

| Shipped | Change | What should move, and the command | Read on |
|---|---|---|---|
| (date) 1.2.0 | Continue + menu, instant tab, failure toasts, Copy, other-AI votes, popup | Tab-open failures ~0; copies vs continues; votes per AI; saved-teaser clicks per popup open: `mixpanel_cli.py fetch --days 7` then `events` | publish date + 7 days, then the desire-paths checkpoint |

## Out of scope (stays in the pool, `desire_paths.md`)
- **Saving conversations (row 13):** chunk 2. It needs the `unlimitedStorage` decision. The popup's teaser
  measures interest meanwhile.
- **Account, sync, plans (row 13, later layer):** only after saves show takers. It needs our own server holding
  chats.
- **Long-chat choices: send as a file, last N turns (row 3), and choosing what to carry (row 6):** wait for 1.1.1's
  `Retry Send Error` and `chars` data to show whether long handoffs actually fail. They'd slot into the ▾ menu
  later.
- **Continue from the usage-limit banner (row 7):** needs each site's banner markup, found in the harness first.
  Good chunk 2 candidate.
- **"Continued from" link back for round trips (row 4):** wait for `is_round_trip` counts.
- **Reading canvas and tool output (row 5):** a reader fix. Wait for 1.1.1's `assistant_chars` and
  `skipped_nodes` to confirm, then a small ticket of its own.
- **"Rate it" after successful sends (row 11):** cheap, but it asks something of users. Better once the failures
  this chunk fixes are confirmed gone.

## How this run went
Written from the desire-paths list and the agreed chunk. I checked the repo state: 1.1.1 is committed as
`8f77c2b`. I didn't walk the harness for this ticket. These are left to the builder: the ▾ fitting ChatGPT's bar,
the menu surviving Claude's hover bar, and handoffs surviving the login redirect.

## Build log (2026-12-05)
- **Re-check:** the reasons hold. `window.open` in 1.1.1 runs after the API reads; `receiveHandoff` reads storage
  once; ChatGPT's bar still squeezes buttons without `data-turn-action-width="content"`; Claude's bar is still
  hover-only. The privacy policy's X-only contact was already committed (`14a7953`), not uncommitted as written
  above. Firestore answers the REST API with this project's web key (a read came back `PERMISSION_DENIED` from the
  rules, not a key error), and a write from an extension page gets through CORS with no host permission.
- **Chunk 1** (`b0623ad`): pill + menu, instant open with a pending marker, toasts a–d, copy, other-AI votes, popup,
  feedback page, `firestore.rules`. Checked on a mock page in Chromium with the harness, and with the unpacked
  extension (popup, feedback page, real `chrome.storage` across tabs).
- **Chunk 2:** walked on the real sites (harness README, *Walks*, 2026-12-05 1.2.0); toast copy button made
  secondary next to "Open X"; privacy policy and listing draft; package.
- Report: `2026-12-05-wide-release-1.report.md`.
