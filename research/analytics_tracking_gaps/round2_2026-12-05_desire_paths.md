# Round 2, 2026-12-05: what are people trying to do, from what we can already see?

## For the founder

1. **People are moving whole conversations, not retrying one answer.** All 5 real clicks carried 5 to 87
   messages. None was a first-question "ask the other one too". If this holds over the next week, the product is
   "continue this chat in the other AI", and the name, button label and listing should say that. Nothing to
   decide yet. I'll re-read this once 1.1.1's events are in, and bring it back to you then.
2. **Nothing else needs you.** I added one thing to the build thread: the store listing's own description says
   "no data collection", which 1.1 already contradicts. It gets fixed alongside the privacy policy.

Where it stands: five clicks is an anecdote, not a pattern. Each path below is named so the 1.1.1 events can
confirm or kill it. The tracking ticket already covers most of what's needed. Two small additions are listed at
the end.

## What was read and run

- Mixpanel 4090149, re-fetched 2026-12-05 08:13 UTC (`mixpanel_cli.py fetch --days 1`). The cache holds 152
  events: 138 `Extension Installed`, 8 `Retry Clicked`, 6 `Retry Prefilled`. I listed every non-install event
  with `from`, `to`, `messages`, `chars`, `source` and device, then checked which clicking devices also had an
  install or update event (4 of 4 did).
- The store listing and its reviews page
  ([listing](https://chromewebstore.google.com/detail/retry-in-another-ai-trans/kbagmbnacemgilnkkejfblmlkcmjkpbo)),
  read 2026-12-05.
- `chrome-extension/content.js` (1.1), to see what `messages` and `chars` mean. `messages` is the number of
  turns after merging adjacent same-role turns. `chars` is the length of the whole text we put in the composer,
  including our wrapper.

Excluded: device `37653555` (the founder's harness walk on 2026-12-04 20:42–20:44, version 1.0 from the
unpacked build).

## The data, in one table

| Device | Time (UTC) | Direction | Turns | Chars | Outcome event |
|---|---|---|---|---|---|
| 176a39d6 | 12-05 03:58 | ChatGPT → Claude | 27 | 3,489 | none |
| c6bcbb2b | 12-05 04:04 | Claude → ChatGPT | 7 | 11,274 | none |
| c75e9392 | 12-05 05:32 | ChatGPT → Claude | 5 | 3,291 | Prefilled |
| c75e9392 | 12-05 06:41 | Claude → ChatGPT | 87 | 128,310 | Prefilled |
| c75e9392 | 12-05 06:49 | Claude → ChatGPT | 87 | 128,310 | Prefilled |

Reach: 138 install or update events in about 12 hours (6 new installs). The store shows **370 users**. Chrome
rolls updates out over days, so most of the base hasn't reached 1.1 yet. OS mix across all events: Windows 115,
macOS 31, Linux 6. The store has **1 review, 1 star** (Aug 2025, "not functional"), already answered by the founder
on 2026-12-04.

## Desire paths

### 1. Carry a long conversation over, rather than get a second opinion on one answer
*Seen:* every real click had at least 5 turns, and the median is 27. None had 1, which is what a "retry this
answer" use would mostly look like.
*Points to:* the job is **continuing**, not comparing. The button says "Retry in Claude", and the listing leads
with "retry". The wording people would recognise is closer to "Continue in Claude". Long histories are the main
case, not the edge case.
*Inferred gap:* we can't tell why they switch. It could be a usage limit, a bad answer, a missing feature (files,
search, a model), or just preference. The snippet in 1.1.1 will help: the latest user message often says it
("this isn't working", "try again").

### 2. Round trips: start in one, work in the other, come back
*Seen:* device `c75e9392` went ChatGPT → Claude at 05:32 with 5 turns, then Claude → ChatGPT at 06:41 with 87
turns.
*Points to:* the founder's own earlier design already plans for this (`HANDOFF_RE` flattens a chat that began
with our wrapper). People may use the pair as one workspace and hop whenever one stalls.
*Inferred gap:* we can't tell whether the 87-turn Claude chat was the one we opened at 05:32 (43 exchanges in 69
minutes is possible for fast back-and-forth), or an older one. `is_round_trip` in the tracking ticket answers
this.

### 3. The very long handoff, sent twice
*Seen:* the same 128,310-character chat was carried to ChatGPT twice, 8 minutes apart, and both times it was
"Prefilled".
*Points to:* the first one most likely didn't work as hoped. ChatGPT may have rejected a message that long, or
it was too slow, or the answer was poor. 128k characters is roughly 30k+ tokens pasted as one message. That size
is where per-message input caps sit. This hasn't been checked in the harness.
*Inferred gap:* nothing after "Prefilled" is tracked today. The ticket's `Retry Sent` / `Retry Send Error` events
close it. **What it may point to for the product:** for long chats, hand over a file attachment or a trimmed
transcript (last N turns plus the first message) instead of one giant paste. Build nothing until the events show
how often long handoffs fail.

### 4. Two clicks that went nowhere
*Seen:* `176a39d6` and `c6bcbb2b` each clicked once, got no outcome event, and never clicked again.
*Points to:* a first click that fails is probably the whole relationship. That is how the 1-star review happened.
These two are the most important users to understand.
*Inferred gap, new:* **`176a39d6`'s transcript looks too thin.** 27 turns in 3,489 characters is about 130
characters per turn, including our wrapper. The other real clicks run 650 to 1,600 per turn. One possible reason:
the ChatGPT API reader skips content it doesn't recognise. It keeps only `text` and `multimodal_text` with
`recipient === 'all'`, so canvas, code-interpreter output or some newer reply shapes may be dropped, leaving a
skeleton. Another: it was simply a chatty conversation. Unchecked. In the harness, a chat with canvas or tools
would settle it.

### 5. Installs keep coming to a 1-star listing
*Seen:* 6 new installs overnight, with nothing promoting it.
*Points to:* there's organic search demand for "move a chat between ChatGPT and Claude". The listing is the
bottleneck. One old review saying it's broken is the first thing people see.
*Inferred gap:* we can't see listing views versus installs. The developer dashboard has those, so it isn't a
tracking job. Worth a look by the founder.

## Gaps this round adds to the tracking ticket

The ticket (`execution/2026-12-05-tracking-gaps.plan.md`) already covers paths 2 and 3 and most of 4. Two small
additions for the build thread:

- **Transcript fidelity** (path 4): on `Retry Clicked`, add `user_chars`, `assistant_chars` and
  `empty_turns` (turns that came back with no text), plus `skipped_nodes` (API nodes dropped because of
  content type or recipient). A skeleton transcript then shows up as a number.
- **Why they switch** (path 1): nothing new to build. The snippet covers it. Read it on the first re-read.

## How we'd know

Re-read 7 days after 1.1.1 ships:
- Share of clicks with 1 turn versus 5 or more (path 1).
- Share with `is_round_trip` (path 2).
- Prefilled → Sent rate by `chars` bucket (path 3).
- `assistant_chars` per turn on ChatGPT-origin clicks, and Received/Prefilled for first-time clickers (path 4).

## How this run went

I used Mixpanel (fetched in the cloud container) and the store listing and reviews page. I didn't walk the
harness, so the ChatGPT-reader theory (path 4) and the length-cap theory (path 3) are both untested. With 3 real
users, every path here is a hypothesis named so the next data can settle it, not a finding.
