# Report: close the tracking gaps (1.1.1)

## For the founder

**What changes for users:** nothing they can see in the extension. The privacy policy now says what we collect,
and there's a new "sorry to see you go" page that opens after an uninstall.

**What could break, and can it be undone:** the Retry button and the prefill code paths are the same as 1.1;
everything new is wrapped so a tracking failure can't stop a retry. A published version can only be replaced by a
newer one after another review. The snippet can be removed in one line (`...makeSnippet(messages)` in
`content.js`) if a reviewer objects.

**How I know:** walked on the real chatgpt.com and claude.ai in the harness, with the API path on, both
directions. Each handoff's events carried one `handoff_id` from click to send. The snippet came out as
"…My contact is [email] and my key is [secret]". The package builds (8 files, 20 KB, version 1.1.1, no new
permissions). Test chats deleted.

**What I couldn't check:**
- The background (`background.js`, `mixpanel.js`): the `ip=1` country fix, the uninstall URL, and `Error` events
  only run in the installed extension. Load `chrome-extension/` unpacked once and watch the service worker
  console for `[track]` lines before publishing.
- Signed out on the target site (I didn't sign you out of anything).
- `Retry Send Error`: Claude turns a 4 MB paste into an attachment with no warning before sending, and I
  didn't send an over-long message to either site. The watcher is in, matched on "too long / length limit"
  wording outside message bodies, but it's unverified.

**Decisions you may want to reverse:** see *Decisions* below. The main ones: the snippet is the latest user
message; `edited` compares against what the composer held right after the prefill; and I added four properties
the research thread asked for (`user_chars`, `assistant_chars`, `empty_turns`, `skipped_nodes`).

**Needs you before publishing:**
1. Read the new privacy policy (`landing-page/public/privacy-policy.html`). The contact email in it is the one
   the old policy had, `aaldynjr@gmail.com`. If that's a typo, fix it there, since deletion requests go to it.
2. Deploy the landing page (privacy policy + `uninstalled.html`) **before** publishing 1.1.1.
3. In the store dashboard, update the Privacy practices tab and the listing description (wording below).
4. Then: commit, `node scripts/release.js upload`, `publish --confirm`.

## Store wording (paste into the developer dashboard)

**Privacy practices → Single purpose:**
> Adds a "Retry in Claude" / "Retry in ChatGPT" button to chatgpt.com and claude.ai that carries the current
> conversation to the other AI and fills its message box.

**Permission justifications:**
- *storage:* Holds the conversation for a moment while it's carried to the other site, plus a random device id
  and the dates used to send usage events at most once a day.
- *Host permission (claude.ai):* Reads the conversation you choose to retry from Claude, and fills Claude's
  message box when a conversation arrives from ChatGPT.

**Data usage, tick these:**
- **Website content**: the length of the conversation and a short excerpt (up to 200 characters) of the message
  being retried, with emails, phone numbers, card numbers and keys removed.
- **Personal communications**: the same excerpt, since it's part of a chat.
- **User activity**: Retry clicks and their outcome, and which of the two sites the extension is used on.

Leave the rest unticked (no personally identifiable information beyond what's above, no health, financial,
authentication, location beyond country, or web history).

**Certifications, tick all three:** not sold to third parties outside the approved use cases; not used or
transferred for purposes unrelated to the item's single purpose; not used to determine creditworthiness or for
lending.

**Privacy policy URL:** https://retryinanotherai.web.app/privacy-policy.html

**Listing description:** it currently says the extension works entirely in your browser with no data collection
or external servers. Replace that sentence with:
> Your conversation goes straight from one site to the other in your browser. The extension sends anonymous usage
> events (including a short, scrubbed excerpt of the message you retry) to help us fix and improve it. See the
> privacy policy for details.

## What changed

`chrome-extension/content.js`
- Every click gets a `handoff_id` (stored in the handoff), and the chain is now
  `Retry Clicked → Retry Tab Opened → Retry Handoff Received → Retry Prefilled | Retry Prefill Failed → Retry Sent | Retry Send Error`.
- `Retry Clicked` adds `handoff_id`, `reply_index_from_end`, `attachments`, `images`, `is_round_trip`, `api_ms`,
  `ms_since_last_click`, `snippet` (≤200 chars, scrubbed), `snippet_redactions`, plus `user_chars`,
  `assistant_chars`, `empty_turns`, `skipped_nodes` (from research round 2, path 4).
- `Retry Tab Opened {ok, ms_since_click}`: `ok` is false when `window.open` returned null (popup blocker).
- `Retry Handoff Received {age_ms, signed_in, landing_path}` fires when the target reads the handoff, without
  waiting for the composer or holding up the prefill. `landing_path` is only the first path segment (`/new`,
  `/c`, `/chat`, `/login`), so no conversation ids.
- `Retry Prefill Failed` now always has a `reason`: `expired` (with `age_ms`), `no_composer`, or
  `insert_failed` (previously unnamed), and `signed_in`.
- `Retry Prefilled` adds `landed_as: paste | insertText`.
- `Retry Sent {ms_after_prefill, edited, landed_as}`: Enter in the composer, a click on the send button, or the
  composer's form submitting. Once per handoff, for up to 10 minutes.
- `Retry Send Error {reason, site_message, before_send}` (unverified, see above).
- `Site Active {signed_in, buttons_added}`: once a UTC day per site, 30 s after load.
- `Buttons Missing {replies_found, bars_found, path_kind}`: replies on the page and no button on two checks in a
  row (30 s apart, for 10 minutes). Once per page load.
- Errors from `scan()`, `onRetryClick`, `receiveHandoff` and the two new timers go to `Error` events (each
  distinct error once per page load, message and stack capped at 200).
- The scrub: emails, phone numbers (7+ digits, dates left alone), Luhn-valid card numbers, `sk-`/`sk-ant-`,
  `AKIA`, `ghp_`/`github_pat_`, `xox?-`, JWTs and 32+ character base64/hex runs; `[attached file: name]` becomes
  `[attached file]`. Scrub first, then cut to 200.

`chrome-extension/background.js`: handles `{type: 'ERROR'}` → `trackError`; sets the uninstall URL
(`https://retryinanotherai.web.app/uninstalled.html?v=<version>&d=<device id>`) on install, update and startup.

`chrome-extension/mixpanel.js`: `ip=1` on every request; the `engage#profile-set` endpoint was posting to a URL
whose `#…` made the query part a fragment, now stripped. Error message and stack capped at 200.

`chrome-extension/manifest.json`: version 1.1.1. No permission changes.

`landing-page/public/privacy-policy.html`: rewritten. `landing-page/public/uninstalled.html`: new; sends one
`Extension Uninstalled` event to Mixpanel with the device id and version (deduplicated per device).

## What the re-check changed

- ChatGPT's send button no longer has `#composer-submit-button` or `data-testid="send-button"`; it's
  `form button[type=submit][aria-label="Send"]`. Added to the selector, plus a form `submit` hook as a fallback.
- Claude's composer is now a tiptap ProseMirror editor in a form; the existing selector still finds it.
- The ticket's reasons held otherwise.

## Decisions I took (and how to undo each)

- **Snippet = latest user message.** If that message is itself our handoff wrapper, the part after the wrapper.
  Undo: change `makeSnippet`.
- **`edited` baseline is the composer right after the prefill,** not the inserted text: when Claude turns a long
  paste into an attachment the composer is empty, and comparing with the inserted text would always say edited.
  Undo: compare with `handoff.text` in `watchAfterPrefill`.
- **`Retry Send Error` kept although unverified.** It only fires on short "too long / length limit" text outside
  message bodies. Undo: delete the MutationObserver in `watchAfterPrefill`.
- **Site Active uses the UTC date.** Simple and the same for everyone.
- **Buttons Missing checks 20 times over 10 minutes**, not once at 30 s, because a fresh `/new` page has no
  replies yet.
- **Round-2 properties added** on the research thread's request: `user_chars`, `assistant_chars`, `empty_turns`,
  `skipped_nodes`.
- **Uninstall page lives at `/uninstalled.html`** on the existing Firebase site and records itself in Mixpanel.

## Evidence (harness walk, 2026-12-05, API path on)

- ChatGPT → Claude: Clicked (snippet scrubbed, 2 redactions, `api_ms` 614) → Tab Opened `ok:false` (the pane
  blocks script-opened tabs, which is the path this event is for) → Received `signed_in:true` → Prefilled
  `paste` → Sent after Enter, `edited:false`. One `handoff_id` throughout.
- Claude → ChatGPT: the same chain, Sent via the send button.
- Edited before sending (typed " Answer in one word."): Sent `edited:true`.
- Expired handoff (5 min old): Received, then Prefill Failed `reason: expired`.
- Site Active fired on Claude 30 s after load (`signed_in:true, buttons_added:1`).
- Encoded `Retry Clicked` is about 0.6 KB.
- Found on the way: if the page doesn't have focus, both editors ignore the paste and `insertText`, and 1.1
  reported this as a bare Prefill Failed. It's now `insert_failed`. A tab opened by a click has focus, so real
  users rarely hit it.

## How this run went

Read the ticket, `content.js`, `background.js`, `mixpanel.js`, the harness and the privacy policy. Unit-tested
the scrub in Node (emails, keys, JWT, AWS, GitHub, Slack tokens, cards with and without Luhn, phone numbers,
dates, UUIDs, URLs). The harness's `serve.js` can't be reached from the browser pane in this setup, so I injected
the same packed code through the pane's JavaScript tool instead. That needed a minified copy; I checked it
against the file and the only differences were the minifier's variable names. Not walked: the tab closed before
prefill (the code fires Received before waiting for the composer, so it'll show as Received with no
Prefilled), signed-out, Site Active once-per-day across reloads (the harness storage resets on reload), and the
background.

## Not done

- Commit, landing-page deploy, store upload and publish: waiting for you.
- `research/watching.md` and `research/releases.md` rows: add on publish day.

## How it ships

1. Load unpacked, check the `[track]` lines and one Mixpanel event with `mp_country_code`.
2. `firebase deploy` from `landing-page/` (privacy policy + uninstall page).
3. Store dashboard: Privacy practices + listing description (above).
4. `node scripts/release.js upload`, then `node scripts/release.js publish --confirm`.
5. Rows in `research/releases.md` and `research/watching.md`:

| Shipped | Change | What should move, and the command | Read on |
|---|---|---|---|
| (date) 1.1.1 | Outcome chain with handoff_id, snippet, Site Active, ip=1 | Every 1.1.1 `Retry Clicked` has a `Retry Tab Opened` with the same `handoff_id`, and countries are present: `mixpanel_cli.py fetch --days 3` then `events` | publish date + 3 days |

## What to watch after

Share of `Retry Tab Opened ok:false` (the suspected popup-blocker cause), share of Received with
`signed_in:false`, click → Sent rate, and any `Buttons Missing`.
