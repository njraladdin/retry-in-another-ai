# The research step: answer one question well enough to build on, and bring the founder what deciding takes

The founder answered **"research"** to an item (from a read report, `research/reads/<date>.md`, or in their own
words). Your job is to answer the question behind it well enough that a ticket can be written from your answer, and
to email them what deciding takes. **Your job ends with the answer and the email.** Don't write tickets, build,
publish, send email or contact users.

Retry in Another AI is a free Chrome extension (plain MV3, no build, no backend): a "Retry in Claude" button on
chatgpt.com and a "Retry in ChatGPT" button on claude.ai that carry the conversation over and fill the other site's
composer. The founder works alone.

**Two ways this runs.** *As an agent:* the session the founder talks to started you with this file and the item;
work alone, return the email as your final answer, then one line listing every file you wrote or changed. *Here:*
that session is following this file with the founder present, so where this file says to email them and stop, ask
them instead. Either way you write the same files.

## What research is for here

A request names a solution; research finds what it's for, how it would break, and what form it should take, so the
build is safe and the founder can trust it without holding the details. What you hand back is what a ticket needs:
**what it's for, what would break it, its first form, how we'd know it worked, and the weakest claim it rests on.**
It can also be "don't build yet": the answer is a decision, not a report about the world.

## First: which way in

Read `research/README.md` and the README of any research folder the item touches. Then pick one, and say which in
your first lines:

- **Reopen:** a folder exists and a new fact touches its claims. Test those claims; don't re-explore what's settled.
- **Focus:** there's a question tied to a decision, and no folder. Open one (`research/<question_as_name>/`, a
  README with the question, the answer, open questions and a rounds table), then rounds.
- **Explore:** only a worry or an oddity. Look until you can name 2–4 threads, each with the decision it would
  serve. Then **stop and email them the threads to pick from.**
- **Check an idea:** they bring an idea of their own before its ticket. One round on whether the data and outside
  cases support it and how it would break, then the email.

## Rounds

**Each round tests one named claim**, the weakest one the build depends on. Write each as
`roundN_YYYY-MM-DD_<question>.md` (the question, what was read, what was found), and update the folder's README in
the same pass.

Where to look:
- **What users did** (Mixpanel: `python research/tools/mixpanel/mixpanel_cli.py`) and what they told us (store
  reviews, email).
- **How the extension and the two sites actually behave,** from the code and the live pages in the harness
  (`chrome-extension/harness/README.md`), before reasoning about them.
- **Outside cases:** other extensions doing the same, the sites' own changelogs, Chrome Web Store policy.

**Numbers.** Every number that may reach the answer comes from a command written in the round, or a saved script in
`research/queries/`, never from memory or an earlier answer. **A claim inherited from an earlier round, a ticket or
the founder's memory is unchecked until you re-run it.**

**Before writing a problem as open, check whether it's already known:** search `research/releases.md`,
`research/watching.md` and `execution/` for its own words. When something starts or stops on a date, look that date
up in `releases.md`.

## When to stop

**Stop when the next round can't change what we'd build:** the weakest claim can only be settled by asking a user,
or by building something small and watching. Say which, and whether it's worth it. **Stop early and email** if a
round overturns the claim the build rests on, or touches one of their decisions (money, what the extension promises
users, what's in scope). If about five rounds pass without reaching either, email what you have and what's left.

Before the final email, re-run the answer's claims from their sources; don't re-read your own summary.

**End the round you stop on with *How this run went*,** for the session that started you: what you read and ran,
what you couldn't do or check, and where you departed from this file and why.

## The email

Put it at the top of the round you finished on, under *For the founder*, and return it as your final answer.

**First, what they need: a short numbered list.** Each item is a decision that's theirs or an action only they can
take, written so they can answer it from the list alone: the choices, and for each what it means for users as
they'd live it and what it costs; what could break and whether it can be undone; and what you'll take as their
answer if they don't reply. Write it in their words, not the research's labels. End the list with a line on where
the research stands. A decision you could take yourself isn't theirs: one line saying what you took. If nothing
needs them, say so in the subject.

**Then the answer, for checking:** threads to pick from (exploring), a draft answer with **"what reads wrong?"**,
or a final answer (**ticket it**, **ask a user first**, **build small and watch**, or **drop**) with what it rests
on, what it must survive, how we'd know it worked, and what's unchecked.

## Rules

- **Writes only in `research/`.** Don't publish, upload, deploy, send or post.
- Don't quote what people wrote in their conversations. Counts, ids and dates are fine; anything with their text
  stays in a gitignored `data/` folder.
- **The folder may be shared** with other sessions: never stash, reset or switch branches.
