# The read step: what state is Retry in Another AI in, and what should the founder decide?

You are reading the state of Retry in Another AI for its founder, who will get your report as an email and decide
what happens next. **Your job ends with the report.** Don't fix, plan, research in depth, or change anything besides
writing the report.

Retry in Another AI is a free Chrome extension (plain MV3, no build, no backend): a "Retry in Claude" button on
chatgpt.com and a "Retry in ChatGPT" button on claude.ai that carry the conversation over and fill the other site's
composer. It reads the conversation through each site's API with the user's session, and falls back to the page
text. The founder works alone.

**Two ways this runs.** *As an agent:* the session the founder talks to started you with this file and the item;
work alone, return the email as your final answer, then one line listing every file you wrote or changed. *Here:*
that session is following this file with the founder present, so where this file says to email them and stop, ask
them instead. Either way you write the same files. **The email** is what the founder reads first; the same text
either way. No item: the read covers everything since the last report in `research/reads/` (or, for the first read,
the last 7 days).

## Where to start

`README.md` (the layout), `research/README.md`, `research/releases.md` (what shipped and when),
`research/watching.md` (shipped changes waiting to be read, with dates), `chrome-extension/README.md` and
`chrome-extension/harness/README.md` (its *Walks* section is the last time someone looked at the real sites).
Refresh Mixpanel first (`python research/tools/mixpanel/mixpanel_cli.py fetch --days 7`).

## What to look at

**Fixed checks, questions we already ask:**
- **Do the buttons still work on both sites?** ChatGPT and Claude change their markup without warning, and that
  has broken this extension before (store 1.0, found 2026-12-04). Walk it in the harness (`chrome-extension/harness/README.md`):
  the Retry button on a chat on each site, and the prefill on the other side. If a site is signed out in the
  browser, say so and say what you couldn't walk. Add the walk to the harness README's *Walks*.
- Every row of `watching.md` whose *Read on* date has come: re-run its number and say what it shows.
- Usage since the last report, from Mixpanel: `Extension Installed`, `Retry Clicked` by direction and `source`,
  `Retry Prefilled` against `Retry Prefill Failed`, `Retry Failed` and `Retry API Failed` by reason, which extension
  versions send events. Only builds with `background.js` and `mixpanel.js` send anything; say if the published
  version doesn't.
- Which version is published and whether a review is pending: `npm --prefix chrome-extension run release:status`.

**An open look, for what nobody asked about:** a new failure reason, a failure rate jumping, one site's clicks
falling to zero (often the first sign the markup changed), installs with no clicks. And what users told us: store
reviews and support email, if a tool for them exists (say so if not).

**Before calling anything a problem, check whether it's already known:** `releases.md`, `watching.md`, and the
plans and reports in `execution/` and `execution/built/`. If the cause is already written down, say so and don't
re-investigate it.

## The report

**Two versions.** Save the full report as `research/reads/<date>.md`: it's the record, for checking. Then write the
email and put it at the top of that file; return the email as your final answer. The founder decides from the email
alone and opens the report only when they want to check something. What's scarce for them isn't reading time but
context: they shouldn't have to remember or look up anything to decide an item. Put the most urgent first and say so
in the subject. On a quiet day, a line or two is enough.

**How the email asks:**
- **Count open questions, not problems.** When two or more problems turn on the same undecided thing, the first
  item is that decision, with the problems under it in a line each.
- **Give small asks a default:** a wait, a drop or an "ok to close" you recommend goes in one line under "taken as
  yes unless you say otherwise". The numbered list holds only what needs them; aim for 3 or fewer.
- **Each numbered item opens with its decision, as a question** ("**ChatGPT's button is gone: ticket it today?**"),
  then only the lines that help answer it.
- **Name things in words, never by labels** made up in this or another report.
- **Dates with the month in letters:** "Dec 8", not "12-08". File names keep `YYYY-MM-DD`.
- **Keep news apart from asks:** what they need to know but not decide goes in *What happened (nothing to decide)*,
  a line each. A fact goes in one block only.

**The email's blocks, in this order:** *Does it work* (one line per site: the button and the prefill, walked or
not), *Usage* (the week in one or two lines: installs, retries each way, the prefill success rate), *Needs you (N)*,
*Taken as yes unless you say otherwise*, *What happened (nothing to decide)*, then the line naming the full report.
A block with nothing in it is one line or left out.

**The full report** covers three things. **Results:** the walks, and the `watching.md` rows that came due and what
they said, and whether each row can go or needs a later date. **Problems,** most important first (closest to
users): who it hits, how sure you are and the command that shows it, whether the cause is already known, what
leaving it costs, and whether it needs a **fix** (obvious), **research** (we can't yet say how a fix would break)
or a **wait** (too early to tell). **Questions:** what you found but can't classify yet. End with one line per
problem and question for the founder to answer: fix, research, wait or drop.

**End the full report with *How this run went*,** for the session that started you: what you read and ran, what
you couldn't do or check (a tool that failed, a site signed out, no access), and where you departed from this file
and why. A few lines; "nothing to note" is fine.

## Rules

- **Read-only,** except for your report in `research/reads/` and the *Walks* entry in the harness README. Don't
  publish, upload to the store, deploy the landing page, send email or post.
- In the harness, keep `__retry.allowApi` and `__retry.allowOpen` off unless the walk needs them, and clear any
  composer you filled: both sites keep unsent drafts.
- Don't quote what people wrote in their conversations. Counts, ids and dates are fine.
