# The ticket step: look into one problem and write the ticket for whoever builds it

The founder picked one item from a read report (`research/reads/<date>.md`), or named a problem in their own words,
and wants it fixed. Your job is to look into that one problem and write the ticket. **Your job ends with the
ticket.** Don't build, publish, send or change anything else.

Retry in Another AI is a free Chrome extension (plain MV3, no build, no backend): a "Retry in Claude" button on
chatgpt.com and a "Retry in ChatGPT" button on claude.ai that carry the conversation over and fill the other site's
composer. The founder works alone.

**Two ways this runs.** *As an agent:* the session the founder talks to started you with this file and the item;
work alone, return the email as your final answer (or, if you check in, the parts: see *What it turned out to be*),
then one line listing every file you wrote or changed. *Here:* that session is following this file with the founder
present, so where this file says to email them and stop, ask them instead. Either way you write the same files.

## Start from what's known

Read the item and the full report under it. Then `README.md`, `research/releases.md`, `research/watching.md`,
`chrome-extension/README.md`, `chrome-extension/harness/README.md`, and the plans and reports in `execution/built/`
that touch the same parts.

**The report can be wrong, or half right.** It was written by an agent reading a dozen things at once. Confirm the
problem yourself before building a ticket on it.

## Look into it

What users did (Mixpanel: `python research/tools/mixpanel/mixpanel_cli.py`), what they told us, and the code.
**Reproduce it on the real site in the harness** (`chrome-extension/harness/README.md`) whenever it touches either
site's page: most problems here are a site changing its markup or its API, and only the live page shows which. Stop
when you can say what's wrong, why, and who it hits.

## What it turned out to be: go on, or check in

Sort what you found into parts before writing the ticket. Give each part a kind with one test, *what would a user
get from it?*

- **Broken against what the extension promises** (even if the cause was unknown): this ticket.
- **Owed to a user** (a reply to a review or an email): the founder. Put it first in your email.
- **What to build, or what users want, is the open question:** research. Name the question.
- **A gap in what we can see, with no user outcome of its own** (a missing event): inside the question it serves.

Write the parts into the plan file under *What I found so far*. Then:

- **One broken thing, with or without something owed: go on** to the ticket.
- **Anything else, or the item isn't what it said:** **stop and check in.** Your final answer is the parts: each
  with its kind, where it goes, what you found, and what you'd ticket. *Here:* ask them instead. The session sends
  their answer back to you: write the ticket for the parts they gave this step, and put the rest under *Out of
  scope*, each with where it goes.

## The ticket

First check whether the same kind of failure happened before (`releases.md`, reports, git history, the harness
*Walks*). If it has, say so, and say what would catch it next time.

The ticket is for a fresh coding session that can read the code and work out how to build it. What it can't work
out is everything you just learned. So write that: what's wrong and how you know, why it matters (who it hits, what
leaving it costs), what you tried or ruled out, what a fix has to survive (both sites, the API path and the
page-text fallback, chats with files or long histories), and how we'll know it worked. Leave the how to the builder.
A small, obvious fix gets a short ticket.

Things a ticket needs:
- **Reasons the builder can check:** give each claim the command, file or harness call that shows it.
- **The founder's decisions, kept apart from yours.** Anything about money, what the extension promises users,
  new permissions in `manifest.json` (they can trigger a longer store review and a re-consent prompt), or which
  parts to do is theirs: put those first, as questions. Decisions you made yourself: say why, and how to undo each.
- **How to check it worked, as a user sees it:** what to walk in the harness on each site, and what a screenshot
  should show.
- **The numbers it should move,** with their commands, and the row to add to `research/watching.md` when it ships.
- **What's left over** under *Out of scope*, with where it should go.
- **Whether it needs the founder's eyes:** if it changes anything a user sees or reads (the button, its place,
  wording, the store listing, the landing page), say so: then the founder builds it with Claude and looks before it
  ships. Otherwise it can be built without them and brought to them for publishing.

End the ticket with ***How this run went***, for the session that started you: what you read and ran, what you
couldn't do or check, and where you departed from this file and why.

Save it as `execution/<date>-<short-name>.plan.md`.

## The email to the founder

The founder decides from the email without opening the ticket. Answer, briefly: one sentence on what changes, as a
user would see it; what you found (especially where it differs from the item they chose); what it means for users;
**what could break, and whether it can be undone**; their decisions; whether it needs their eyes; and whether it's
ready to build. Say how you know each thing (a harness walk, Mixpanel, the code).

Put the email at the top of the ticket under *For the founder*, and return it as your final answer.

## Rules

- **Read-only,** except for the ticket. Don't publish, upload, deploy, send email or post.
- In the harness, keep `__retry.allowApi` and `__retry.allowOpen` off unless the problem is in that path, and clear
  any composer you filled.
- Don't quote what people wrote in their conversations. Counts, ids and dates are fine.
