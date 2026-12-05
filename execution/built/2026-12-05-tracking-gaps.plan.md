# Ticket: close the tracking gaps so every Retry click ends in a known outcome (1.1.1)

## For the founder

**What changes for users:** nothing they can see in the extension. What changes is what we see: every click gets
a known outcome, plus daily actives, country, broken-button alerts, uninstalls, and a short snippet of what people
retry. The privacy policy and the store's Privacy practices tab get updated to say so.

**One ticket or several?** One. Everything except the privacy policy is in the same three files
(`content.js`, `background.js`, `mixpanel.js`), ships as one version, and is checked in one harness walk. The
privacy policy and store disclosure are step 1 of the same ticket, because they must be live no later than the
build that sends snippets.

**What you decided (2026-12-05):** no opt-in flow and no separate store. Content is a snippet that fits within
Mixpanel's string limit. Move fast.

**The risk that stays, said once:** the Web Store policy asks for prominent disclosure and affirmative consent
before collecting user data, and chat text counts. Updating the policy and the Privacy practices tab is the
cheap minimum, not full compliance. If a reviewer flags it, the likely result is a rejected update or a
takedown notice with a deadline to fix, not an instant ban. Removing the snippet (one property) is a same-day
fix. Undoable: yes.

**Decisions I took (say if you want them otherwise):**
- The snippet is the **latest user message** (the question being retried), first 200 characters, after a cheap
  local scrub of emails, phone numbers, card numbers and API keys. I chose the latest message because it says what
  the person wanted to ask the other AI. To undo: change one function.
- The snippet goes on `Retry Clicked` only, not on every event.

**Needs your eyes:** yes, the privacy policy wording and the store listing's Privacy practices answers. The
extension code doesn't change anything users see and can be built without you.

**Ready to build:** yes.

## What's wrong and how we know

From day 1 of 1.1 (Mixpanel 4090149, 2026-12-04 20:41 → 2026-12-05 07:57 UTC, `mixpanel_cli.py fetch --days 3`,
then a pass over `/mnt/project-files/mixpanel/events.jsonl`):

- 5 real Retry clicks from 3 devices. 2 of them have **no outcome event at all**: no `Retry Prefilled`, no
  `Retry Prefill Failed`, no `Retry API Failed`.
- Clicks and prefills can only be paired by device and time. Nothing joins them.
- `mp_country_code` is missing on all 150 events.
- Apart from installs and updates, there's nothing about who uses ChatGPT or Claude day to day, so "3 people
  clicked" has no denominator.

The silent paths in `chrome-extension/content.js`:

| Path | Where | Why it's silent |
|---|---|---|
| Tab never opens | `onRetryClick`: `window.open(...)` after `await` of the API reads | Return value not checked. If the click's user activation expired during the API calls, Chrome's popup blocker returns `null` (suspected cause of the 2 silent clicks, unverified) |
| Handoff expired | `receiveHandoff`: `if (Date.now() - handoff.at > HANDOFF_MAX_AGE_MS)` | Removes the handoff, then returns with no event |
| Tab closed before 20 s | `receiveHandoff` wait loop | The `no_composer` event fires only after the loop finishes |
| Not signed in on target | `receiveHandoff` | Never checked. claude.ai sends you to `/login`, and ChatGPT shows a logged-out composer |
| After prefill | `insertText` | We don't know whether they sent it, edited it, or the site rejected it (one device sent a 128,310-character chat to ChatGPT twice, 8 minutes apart) |
| Country | `mixpanel.js` `sendToMixpanel` | Posts to `/track/` without `ip=1`, so Mixpanel doesn't geolocate ([track API](https://docs.mixpanel.com/reference/track-event)) |
| Errors | `mixpanel.js` exports `trackError` | Nothing calls it. `scan()` failures only reach `console.warn` |

The same kind of failure happened before: per `research/releases.md`, 1.0 had no Retry button on either site for
an unknown time, and nobody knew until someone looked. `Buttons Missing` below is what would catch it next time.

Full reasoning: `research/analytics_tracking_gaps/round1_2026-12-05_what_we_cant_see.md`.

## What to build

### 1. Privacy policy and store disclosure (founder looks before it ships)
- Rewrite `landing-page/public/privacy-policy.html`. It currently says "No data is transmitted to our servers or
  third parties", which is already wrong for 1.1. The new text should say we send usage events to Mixpanel: a
  random device id, browser/OS, country (derived from IP, which is not stored), which sites, click outcomes,
  conversation length and message counts, and **a short excerpt (up to 200 characters) of the message being
  retried, with emails, phone numbers, card numbers and keys removed**. Say why (improving the extension), that
  it's never sold or used for ads, and add the Limited Use line ("…will adhere to the Chrome Web Store User Data
  Policy, including the Limited Use requirements"). Give a contact for deletion requests, by device id.
- Store listing → Privacy practices: declare "Website content" and "Personal communications" (the excerpt) and
  "User activity". Tick the three certifications. Do this in the developer dashboard when publishing. The founder
  does this.
- Deploy the landing page (Firebase Hosting) **before** publishing 1.1.1.

### 2. One id per handoff, and the outcome chain
Generate a `handoff_id` (`crypto.randomUUID()`) at click time. Store it in the handoff and put it on every event
below. The funnel per click becomes:

`Retry Clicked` → `Retry Tab Opened` → `Retry Handoff Received` → `Retry Prefilled` | `Retry Prefill Failed` → `Retry Sent` | `Retry Send Error`

- `Retry Tab Opened {handoff_id, ok}`: `ok = window.open(...) !== null`. When it's false, say so to the user? **No,
  out of scope here** (see below). Just record it. Also add `ms_since_click`, the time from click to open.
- `Retry Handoff Received {handoff_id, from, age_ms, signed_in, landing_path}`: fires as soon as the target
  content script reads the handoff, before waiting for the composer. `signed_in`: on ChatGPT,
  `/api/auth/session` has an `accessToken`. On Claude, the path isn't `/login` and `/api/organizations` returns
  200. Don't block the prefill on this check.
- `Retry Prefill Failed {handoff_id, reason}`: add `reason: 'expired'` (with `age_ms`) on the expired path. Keep
  `no_composer` and add `signed_in`.
- `Retry Prefilled`: add `handoff_id`, plus `landed_as: 'paste'|'insertText'` from `insertText`. `paste` means the
  editor handled the paste event, and Claude may have turned it into an attachment.
- `Retry Sent {handoff_id, ms_after_prefill, edited}`: watch the target composer for up to 10 minutes or until the
  tab navigates away. Fire on the first send (Enter without Shift in the composer, or a click on the site's send
  button). Set `edited` when the composer text at send time differs from what we inserted (compare length and the
  first 200 characters, after trimming). Once only per handoff.
- `Retry Send Error {handoff_id, reason}`: if a site error appears within 15 s of sending, mainly the
  message-too-long error. The builder should check in the harness what each site shows for an over-long message,
  and match that. If neither site shows something reliable, drop this event and say so in the report.

### 3. More on `Retry Clicked`
Add: `handoff_id`; `reply_index_from_end` (0 = the latest reply); `attachments` and `images` (count the
`[attached file` / `[image]` markers already produced); `is_round_trip` (the first message matched `HANDOFF_RE`);
`api_ms`; `ms_since_last_click` (from `chrome.storage.local`); and **`snippet`**: the latest user message,
scrubbed (step 5), first 200 characters.

### 4. Reach and health
- `Site Active {site, signed_in, buttons_added}`: at most once a day per device per site (track the last-sent date
  in `chrome.storage.local`). Send it about 30 s after load, so `buttons_added` is meaningful.
- `Buttons Missing {site, replies_found, bars_found}`: when assistant replies exist but none got a button after
  30 s. Once per page load at most.
- Wire `trackError` into the `scan()` catch and the `receiveHandoff` and `onRetryClick` catches. Context: the
  function name. Cap message and stack at 200 characters.
- `chrome.runtime.setUninstallURL(...)` in `background.js`, pointing to a landing-page URL with `?v=<version>&d=<device id>`.
  The page itself can be a plain "sorry to see you go" for now, and it gets hit counts from Firebase Hosting logs,
  or from a Mixpanel event fired by that page if that's easy.
- Country: send to `/track/?ip=1` and `/engage/?ip=1` in `mixpanel.js`.

### 5. The scrub (cheap, local, before anything leaves)
A small function in `content.js` that replaces: emails → `[email]`; phone numbers (7 or more digits with common
separators) → `[phone]`; 13–19-digit card-shaped numbers that pass a Luhn check → `[card]`; keys and tokens
(`sk-…`, `sk-ant-…`, `AKIA…`, `ghp_…`/`github_pat_…`, `xox…`, JWT `eyJ….….…`, any 32+ character run of
base64 or hex) → `[secret]`. Scrub **before** truncating to 200 characters. Add `snippet_redactions` (count)
to the event. It won't catch names or health details. That's accepted.

### What a fix has to survive
- Both sites, the API path and the page-text fallback (snippet and counts come from `messages`, whichever path
  produced them).
- Chats with files or images (markers counted, never sent as file names: the scrub should also turn
  `[attached file: <name>]` into `[attached file]` in the snippet).
- Very long chats (the 128k-character case): the snippet stays at 200 characters, and no event carries the full
  text. Check that the encoded event is a few KB at most.
- No new permissions in `manifest.json`. `api.mixpanel.com` already works from the service worker in 1.1, as day-1
  data shows. If something seems to need a new permission, stop and ask the founder.
- Tracking must never break the page (existing pattern: try/catch, fire and forget).

## How to check it worked

In the harness (`chrome-extension/harness/README.md`), with `allowApi` and `allowOpen` on for this walk only, and
the background console open so you can watch the `[track]` logs:
1. ChatGPT → Claude on a short chat: expect Clicked, Tab Opened(ok), Received(signed_in), Prefilled, then Sent
   after you press Enter, **all with the same `handoff_id`**. Then delete that test chat on Claude.
2. Claude → ChatGPT, the same.
3. Click, then close the new tab within 5 s: expect Received and no Prefilled. That's now visible as a drop.
4. Click with the target site signed out: expect Received with `signed_in:false`, then Prefill Failed.
5. A message containing a fake email and `sk-test…` key: the snippet shows `[email]` and `[secret]`.
6. Reload either site: one `Site Active` per site per day, not one per reload.
Screenshot: the background console showing one handoff's full chain.

After publishing, in Mixpanel (`python research/tools/mixpanel/mixpanel_cli.py fetch --days 2` then `events`):
`mp_country_code` is present, and every `Retry Clicked` from 1.1.1 has a matching `Retry Tab Opened` with the same
`handoff_id`.

## Numbers it should move, and the watching row

- Share of 1.1.1 clicks with no outcome event: 2 of 5 today. Target: 0, because every click now ends in a named
  event or a visible drop-off step.
- New numbers that become readable: click → sent rate, signed-out share, tab-blocked share, DAU per site, clicks per
  DAU.

Add to `research/watching.md` when it ships:

| Shipped | Change | What should move, and the command | Read on |
|---|---|---|---|
| (date) 1.1.1 | Outcome chain with handoff_id, snippet, Site Active, ip=1 | Every 1.1.1 `Retry Clicked` has a `Retry Tab Opened` with the same `handoff_id`, and countries are present: `mixpanel_cli.py fetch --days 3` then `events` | publish date + 3 days |

## Out of scope

- **Telling the user when the tab was blocked, or when they're signed out on the other site.** That's a
  user-facing fix. Ticket it once the new events show how often it happens (read step).
- **Fixing the popup-blocker cause itself** (opening the tab before the API await). Same: wait for the data.
- **Opt-in, a separate content store, retention policies:** decided against on 2026-12-05. Recorded in
  `research/analytics_tracking_gaps/`.
- **Install source (utm)** needs an onboarding page that doesn't exist. Skip it for now.

## How this run went

I read `content.js`, `background.js`, `mixpanel.js`, the privacy policy, and day-1 Mixpanel data (fetched in the
cloud container, because the PC's sandbox can't reach api.mixpanel.com). Policy text is from the Web Store
Limited Use and Disclosure pages. I didn't walk the harness, so these are unverified: the popup-blocker
explanation, and what each site shows for an over-long message. Both are left to the builder's walk. One
departure from `ticket.md`: it says to stop at one broken thing. This ticket bundles many missing events because
the founder asked for one ticket for the gaps, and they share files and a release.

## Built (2026-12-05)

Built as planned; see `2026-12-05-tracking-gaps.report.md`. Re-check notes: ChatGPT's send button lost its id and
test id (selector widened, plus a form-submit hook); Claude's composer is now tiptap and still matched. Added
`user_chars`, `assistant_chars`, `empty_turns`, `skipped_nodes` on `Retry Clicked` at the research thread's request
(round 2, path 4). `Retry Send Error` is in but unverified.
