# Round 1, 2026-12-05: what can't we see, and what would content capture take?

## For the founder

1. **Privacy policy (needs you, now, whatever we do about content).** `landing-page/public/privacy-policy.html`
   says "No data is transmitted to our servers or third parties". 1.1 already sends usage events to Mixpanel,
   with a device id, browser, OS, chat length and message count. Options:
   (a) Rewrite the policy now to cover usage analytics, and check that the listing's Privacy practices tab
   matches. This costs an hour, and you can always revise it later.
   (b) Leave it. That risks a Web Store takedown or a rejection on the next review.
   If you don't reply, I'll take (a) as your answer and draft the text in the next build ticket.
2. **Content capture: opt-in, or nothing.** The Web Store requires affirmative consent before collecting, and a
   human may read a chat only with the user's explicit consent to that. So it can't be on by default, and it
   can't arrive silently in an update. As users would see it: after install, or after the update for existing
   users, a page opens: "Help improve Retry: share the conversations you retry with the developer. They are read
   by the developer to improve the product, kept 90 days, with emails, phone numbers and keys removed first.
   [Share] [No thanks]". There is also a switch in the extension's options to turn it off. It costs a small
   backend (Firebase, which the landing page already uses), an onboarding page and a privacy policy section.
   How many people say yes is unknown, which is the weakest point. Opt-in rates for "share data to improve"
   prompts are often low; we'll only know by shipping it. If you don't reply, I'll take this design as the plan.
3. **Retention.** I suggest 90 days for stored conversations, with auto-delete. Longer gives you more to
   read, but more to lose if it leaks. If you don't reply, I'll take 90 days.

Where it stands: the event list below is ready to ticket. The content design is ready to ticket once you confirm
items 2 and 3. Nothing in this round needs a user interview first.

## What was read and run

- `chrome-extension/content.js`, `background.js`, `mixpanel.js` (as shipped in commit `cec5256`, version 1.1).
- Mixpanel project 4090149, 2026-12-02 → 2026-12-05 07:57 UTC, via `mixpanel_cli.py fetch --days 3`. There are
  150 events. The per-event listing came from a Python pass over the cache (`/mnt/project-files/mixpanel/events.jsonl`)
  that printed every non-`update` event with its properties.
- Chrome Web Store policy: [Limited Use](https://developer.chrome.com/docs/webstore/program-policies/limited-use)
  and [Disclosure requirements](https://developer.chrome.com/docs/webstore/program-policies/disclosure-requirements).
- Mixpanel limits: [track API](https://docs.mixpanel.com/reference/track-event), plus Mixpanel community answers
  quoting the property reference: string properties hold 255 bytes, events must be under 1 MB.
- `landing-page/public/privacy-policy.html` (last updated November 2024).

## What we saw on day 1 (the gaps, in the data)

- 5 real Retry clicks from 3 devices. 3 have a matching `Retry Prefilled`. 2 have **no outcome event at all**:
  no `Prefilled`, no `Prefill Failed`, no `API Failed`.
- One device sent the same 87-message, 128,310-character Claude chat to ChatGPT twice, 8 minutes apart. Both
  times we recorded "Prefilled". We can't tell whether they sent it, whether ChatGPT rejected it for length, or
  whether it got turned into an attachment.
- Clicks and prefills can only be paired by device and timestamp. Nothing joins them.
- No event has a country (`mp_country_code` is missing on all 150), because `/track` is called without `ip=1`.
- We have installs and updates (6 new installs, 128 updates), but nothing about who opens ChatGPT or Claude day
  to day, so there's no denominator for "3 people clicked".

## Gaps, and what closes each

### A. A click whose outcome we can't know

In `content.js`, these paths end with no event:

| Path | Why it's silent | Fix |
|---|---|---|
| Tab never opens | `window.open` runs after awaited API calls. If the user activation has expired, the popup blocker returns `null`, and nothing checks for that | `Retry Tab Opened {handoff_id, ok: bool, ms_since_click}` |
| Handoff expired (>2 min) | `receiveHandoff` removes it and returns silently | `Retry Prefill Failed {reason:'expired', age_ms}` |
| Tab closed before 20 s | The 20 s wait never ends, so nothing fires | Fire `Retry Handoff Received` as soon as the content script picks it up. "Received but never prefilled" is then visible |
| Not signed in on the target | claude.ai redirects to /login and ChatGPT shows a logged-out composer. Neither is recorded | On receive, add `signed_in` (ChatGPT: `/api/auth/session`. Claude: path is not `/login`, and `/api/organizations` returns 200) and `landing_path` |
| Content script not on target | (none) | Covered by `Received`: a click with `Tab Opened ok` but no `Received` |

Joining them: generate a `handoff_id` (UUID) at click time, store it with the handoff, and put it on every event in
the chain. The funnel per click is then **Clicked → Tab Opened → Received → Prefilled / Prefill Failed(reason) →
Sent**.

### B. What happened after the prefill

- **Did they send it?** Watch the target tab's composer submit (Enter or the send button) and fire
  `Retry Sent {handoff_id, edited: bool, ms_after_prefill}`. Compare the text at send time with what we inserted.
  Stop watching after 10 minutes or when they navigate away.
- **Did the site accept it?** After sending, look for the site's error banner (length limits) and fire
  `Retry Send Error {reason}`. This matters for the 128k-character case.
- **How did it land?** `insertText` already knows whether the paste was "handled". Add
  `landed_as: 'text' | 'attachment' | 'insertText'` to `Retry Prefilled`.
- **Repeat clicks:** add `ms_since_last_click` and `same_conversation: bool` to `Retry Clicked`, so a retry of a
  retry shows up as one.

### C. The click itself, and the conversation's shape

Add to `Retry Clicked`: `reply_index_from_end` (was it the latest reply?), `attachments`, `images`, `is_round_trip`
(the chat already started with our wrapper), `conversation_age_days` (if the API gives it), the `model` the site
reports, `api_ms`, and `page_messages` (when we fell back to the page).

### D. Reach and health

- **Daily actives:** send `Site Active {site, signed_in, buttons_added}` at most once a day per device per site.
  This gives the denominator for click rate and DAU, and it catches breakage.
- **Buttons broken by a site change:** if assistant replies are present but `buttons_added` stays 0 after 30 s,
  send `Buttons Missing {site, replies_found, bar_found}`. 1.0 was broken on both sites, and nobody knew.
- **Errors:** `trackError` exists in `mixpanel.js` but nothing calls it. Wire it into the `scan()` catch and the
  receive path.
- **Uninstalls:** `chrome.runtime.setUninstallURL` pointing to a landing-page URL with the device id and version.
  It can also carry a one-question "why?" form.
- **Country:** send to `/track/?ip=1` and `/engage/?ip=1`. The request comes from the user's browser, so this
  gives real geolocation. Mixpanel discards the IP after parsing it.
- **Install source:** the listing URL can carry `utm_source`. Read it on the onboarding page (see below) and
  send it with `Extension Installed`.

### E. Conversation content

The founder ruled out local labels, so this section is only about capturing the real text, compliantly.

**Where it can live.** Not Mixpanel. String properties hold 255 bytes, so a 128k-character chat would arrive
cut to its first line or so. Put the text in its own store, keyed by `handoff_id`, and send Mixpanel only
`content_shared: true` and the id. Firebase is the fit, since the landing page already uses it. Use a Cloud
Function as the write endpoint, which takes one chat per click. It checks the extension's id and size and
rate-limits per device. It writes to Cloud Storage (no 1 MiB document limit) with a lifecycle rule that deletes
after the retention period. It's private to the founder's Google account: no public bucket, and no direct client
writes to Firestore.

**What the Web Store requires** (quoted from the policy pages above):
- Prominent disclosure of what is collected and how it's used, and **affirmative, informed consent**, before
  collecting. Data practices that change after install need their own prominent disclosure. So existing 1.x
  users must see the prompt too, not just new installs.
- Limited Use: the data is used only for the extension's single purpose ("providing or improving"). No ads, no
  sale, no data brokers, and no transfer except as needed to provide or improve the product.
- **Humans may read user data only with the user's explicit consent to read it** (or aggregated and anonymized,
  or for security or legal reasons). Reading chats is the whole point, so the consent must say **a person will
  read them**. "Improve the product" alone isn't enough.
- The website must state compliance with the Limited Use requirements, and the privacy policy must describe all
  of this. The listing's Privacy practices tab must declare "Website content" and "Personal communications" as
  collected.
- Some users are in the EU and the UK (geo will confirm). GDPR also needs consent that is freely given,
  specific, and as easy to withdraw as to give. An options-page switch covers withdrawal. A delete-my-data path
  can be an email address in the policy, with the device id shown in options.

**Consent UI (the first form).**
- Opens once in a new tab after install, and after the update for existing users. This is the extension's own
  page (`onboarding.html`), so it needs no new permission.
- Two equal buttons, with no pre-checked box. The default is "not shared" until they choose.
- The options page holds a switch to change it later, plus "delete what I've shared".
- Track `Content Consent {choice, surface: 'onboarding'|'options'}`. The opt-in rate is the first number to read.

**Keeping risk low.**
- *Redact locally before upload:* emails, phone numbers, credit-card-shaped numbers (Luhn check), IBANs,
  API keys and tokens (`sk-…`, `AKIA…`, `ghp_…`, JWTs, long base64 and hex strings), and IP addresses. Each is
  replaced with a placeholder like `[email]`. Record `redactions` counts so we can see what fired. This won't
  catch names or health details. Say so in the consent text, not in the fine print.
- *Send only what the click already builds* (the handoff text). No scanning of other chats.
- *Cap the size:* say 200k characters. Above that, store the first and last parts with a `truncated` flag.
- *Retention:* auto-delete after 90 days, using a Cloud Storage lifecycle rule. It's enforced, not a promise.
- *Access:* only the founder's account. Read in the Firebase console or a local script, and never copy chats
  into the repo, Mixpanel or tickets (this matches this skill's rule: anything with users' text stays in a
  gitignored `data/` folder).
- *Sampling* is optional. With 5 clicks a day there's nothing to sample yet. Revisit at volume.

**How we'd know it worked:** opt-in rate from `Content Consent`, at least 1 stored chat per opted-in click, zero
unredacted keys in a manual check of the first 20, and no store review rejection.

## What this round couldn't check

- The popup-blocker explanation for the 2 silent clicks. It needs a harness test with a slow API response.
- What the listing's Privacy practices tab currently says. That's in the developer dashboard, not the repo.
- The Mixpanel 255-byte limit is taken from community answers that quote Mixpanel's property reference, not
  from the reference page itself.
- Opt-in rate: unknowable until shipped.

## How this run went

I read the shipped code, pulled 3 days of Mixpanel (the device's network blocks api.mixpanel.com, so the CLI ran
in the cloud container with the same `.env`), and read the Web Store policy pages. I didn't run the harness. One
departure from `research.md`: that file says "don't quote what people wrote". The content plan changes that for
opted-in users, so the plan keeps their text out of the repo and out of Mixpanel, as that rule intends.
