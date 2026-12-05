# What can't we see in analytics, and how do we see real conversation content compliantly?

Opened 2026-12-05 (Focus). The question behind it is the founder's: after a day of 1.1, the read had to say a click
"may mean" something. We should know what happened instead of guessing. We also want to see what people actually
carry between ChatGPT and Claude, meaning the real content. The founder has ruled out locally computed topic
labels. In another extension those left them blind.

The decisions this serves:
1. Which events and properties go into the next build (1.1.1) so every click ends in a known outcome.
2. How conversation content is captured: the consent flow, where it is stored, redaction and retention, so the
   extension stays in the Chrome Web Store and users keep trusting it.

## Answer so far (round 1)

- **Outcomes.** 1.1 tracks the start (`Retry Clicked`) and the end (`Retry Prefilled`), but not the steps in
  between, and nothing joins the two. 4 kinds of failure send no event at all: the tab didn't open, the handoff
  expired, the tab was closed before 20 s, or the user wasn't signed in. That is why 2 of the 5 real clicks have
  no outcome. The fix is a `handoff_id` on every event, plus 6 new events (see round 1). That is ticketable now.
- **Reach and health.** We can't see daily actives, whether the buttons appeared, uninstalls, or country. Each of
  these has a small fix, also in round 1.
- **Content.** Mixpanel can't hold it (255 bytes per string property). It needs its own store, with Mixpanel
  holding only an id. The Web Store requires prominent disclosure and affirmative consent before collection, and
  a human may read a chat only with the user's explicit consent to that. So the only compliant form is **opt-in,
  in the extension's own UI, that says plainly we will read the conversations**, with local redaction and a
  retention limit. **Our privacy policy already conflicts with 1.1:** it says nothing is sent to third parties,
  but 1.1 sends usage events to Mixpanel. That needs fixing whatever is decided about content.

## Open questions

- What share of users opt in to content sharing? We can only find out by building the prompt and watching.
  This is the weakest claim the content plan rests on.
- Why did the 2 clicks with no outcome fail? The suspect is a popup blocker: `window.open` runs after awaited
  API calls, which can expire the click's user activation. Unchecked. The new events will tell.
- What does the store listing's "Privacy practices" tab currently declare? It's not in the repo. The founder
  should check it in the developer dashboard.

## Rounds

| # | Date | Claim tested | Result |
|---|---|---|---|
| 1 | 2026-12-05 | "Mixpanel tells us what happened after a click, and we can collect content as long as we disclose it" | No on both counts: 4 silent failure paths, and content needs opt-in consent, a separate store, and a privacy policy rewrite |
| 2 | 2026-12-05 | "People use it to retry one answer in the other AI" | Not so far: all 5 real clicks carried 5 to 87 turns, and one person made a round trip. It looks like "continue this chat", not "retry". Adds transcript-fidelity properties to the ticket. 3 users only, so these are hypotheses to re-read after 1.1.1 |

## Decided 2026-12-05 (founder)

No opt-in flow and no separate content store. Content is a short, locally scrubbed snippet (200 characters) of
the retried message, sent as a Mixpanel property. The privacy policy and the store's Privacy practices tab will
be updated to match. This is the cheap minimum, and the remaining store-policy risk is accepted. Ticket:
`execution/2026-12-05-tracking-gaps.plan.md`.

Desire paths found here are now kept as a working list in `../how_people_use_it/desire_paths.md` (2026-12-05).
