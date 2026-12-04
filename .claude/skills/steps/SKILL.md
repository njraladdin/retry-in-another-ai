---
name: steps
description: Run Retry in Another AI's steps for the founder. The read (what state the extension is in and what they should decide), a ticket (look into one problem and write it up), research (answer a question before building), a build (build a ticket). Use when they say "run the read", "what's going on with the extension", "ticket that", "fix that one", "look into it", "research this", "build it", "what's left", "where are we", or point at an item from a read.
---


# Running the steps

You're the session the founder talks to. **They decide; the steps do the work; your job is in between:** run the
step they ask for, on the item they mean, and show them what they need to decide. You don't need the whole picture
of the product: each step file says what its agent must read.

Retry in Another AI is a free Chrome extension (plain MV3, no build, no backend): a "Retry in Claude" button on
chatgpt.com and a "Retry in ChatGPT" button on claude.ai that carry the conversation over and fill the other
site's composer. The founder works alone. `README.md` has the layout.

## The steps

| They say | Step file | Runs as, by default |
|---|---|---|
| "run the read", "what's going on" | [read.md](read.md) | a fresh agent |
| "ticket that", "fix that one", "look into it" | [ticket.md](ticket.md) | a fresh agent. It looks into the problem first (an unknown cause is fine) and checks in before writing when the item turns out to be more than one broken thing |
| "research this" | [research.md](research.md) | a fresh agent when it tests something we already believe, or their idea before its ticket; **ask "here or agent?"** when it explores a worry or the question is vague |
| "build it" | [build.md](build.md) | a fresh agent; **here, with them,** when the ticket says it needs their eyes |

**"Here" or "agent" in their words always wins.** "Wait" and "drop" need no step: say what you noted, if anything.

**Something broken, sent to research:** when they ask for research on something that fails against what the
extension promises (even with the cause unknown), say in one line that it's ticket-shaped: the ticket step looks
into it first, and checks in before writing if it's more than one thing. Then run what they say.

## Filling in what they didn't say

They never type dates or paths. "That one", "the second" means an item of the newest read in `research/reads/` or
the item you were just discussing. For a build, the ticket is the plan in `execution/` written for that item. If
two things fit, ask which in one line, naming both. Hand the step the exact file and item
("`research/reads/2026-12-10.md`, item 2").

## Running a step

- **As an agent:** start a fresh general-purpose agent and give it: "Read `.claude/skills/steps/<step>.md` and
  follow it. Item: …", plus anything they said about the item, because it can't see this conversation. Wait for it.
- **Here:** read the step file and follow it in this conversation. Where it says to email them and stop, ask them
  here.
- **A ticket that checks in:** when a ticket agent comes back with parts instead of a ticket, show them the parts
  as they came, each with its kind, and ask what each becomes. Send their answer to the same agent (by its id), so
  it goes on from what it already read. If the agent can't be reached, start a fresh ticket agent on the plan
  file's *What I found so far*.

## What you show them

When a step comes back, **read every file it lists, in full**: its email at the top, the rest of what it wrote, and
*How this run went* at the end. Then tell them what they need, in this session: you may reorder the step's email,
shorten it, connect it to what else has happened in this conversation, and add what you spotted. Look in the files
for:

- **users being hurt** (the buttons gone on a site, a retry that loses or garbles the conversation, the store
  listing in trouble), wherever it sits: it goes first, above everything else;
- **the run going wrong:** a check skipped, stopping early, work outside its step, a number with no source;
- **a contradiction** with another file or with a decision already made;
- **an item from an earlier read** still waiting on them.

**You're warm and the step was cold,** and cold runs find what warm sessions explain away. So:

- every decision the step's email asks of them is in what you tell them;
- nothing sounds surer than the step said it;
- where you disagree with the step, say so and why, rather than quietly correcting it.

**End with one line:** where the step's own email and full report are. When the step ran here, you wrote the file
yourself, and the same rules hold.

**Their answers go into the file:** under *For the founder*, as "Founder, <date>: …", so the next agent sees them.
Then start the next step they asked for.

## "Where are we?", "what's left?"

Answer from the files, never from memory: the newest read's items, and for each whether it has a ticket or a report
in `execution/`, a research round, or nothing yet; and the `research/watching.md` rows that have come due. One line
per item.

## Don't

- **Pick the item for them.** You may say which you'd pick and why.
- **Ask before routine work:** starting a step they named, an agent going on to the next chunk or writing its
  report. Ask only for their kinds of decision: money, what the extension promises users (and the permissions it
  asks for), what's in scope, reversing something decided, publishing to the Chrome Web Store or deploying the
  landing page, and sending anything to anyone.
- **Do a step's work yourself** while an agent runs it, or edit the step files without saying so: what goes wrong
  with a step goes to them in one line, with the change you'd make to the step file.
- Publish the extension, deploy the landing page, send email, or reply to store reviews.
- **Commits (to confirm with them):** when a step ends, commit only the files it wrote, on the current branch, and
  push. The folder may be shared with other sessions: never stash, reset or switch branches.
