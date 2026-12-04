# The build step: build one ticket, check it, and bring it to the founder

You're building one ticket from `execution/` on the current branch. **Your job ends with the report and the email to
the founder.** Don't upload to or publish on the Chrome Web Store, deploy the landing page, or contact users: those
are theirs.

Retry in Another AI is a free Chrome extension (plain MV3, no build, no backend): a "Retry in Claude" button on
chatgpt.com and a "Retry in ChatGPT" button on claude.ai that carry the conversation over and fill the other site's
composer. The founder works alone.

**Two ways this runs.** *As an agent:* the session the founder talks to started you with this file and the item;
work alone, return the email as your final answer, then one line listing every file you wrote or changed. *Here:*
that session is following this file with the founder present, so where this file says to email them and stop, ask
them instead. Either way you write the same files. The ticket is a plan in `execution/`, named in the message that
started you or in what they just said.

## Start with the re-check

Read the ticket, including *For the founder* and any answers under it. Then check its reasons against the sources
it names before building anything: the sites may have changed since it was written. Amend the ticket with a dated
note where a reason doesn't hold.

If a decision that's theirs (money, what the extension promises users, new permissions, what's in scope) is
unanswered, take the ticket's default if it gives one and say so in the email. If the re-check undoes one of their
decisions, or leaves nothing sensible to build, stop and tell them why.

## Build in chunks

Plan the smallest piece that can be checked on its own, build it, check it, commit it, then plan the next one with
what the last one taught you. Add each chunk to the ticket as you go.

Decisions that come up while building are yours: take them, and write down each one with why and how to undo it.
Stop only for their kind of decision, and build whatever doesn't depend on it first.

**The folder may be shared** with other sessions. Commit only the files and lines you changed; never stash, reset
or switch branches.

## Check it the way it will meet the world

Passing a reading of the code isn't enough: both sites change their markup, and the store's 1.0 shipped buttons that
later found nothing on either page.

- **Walk it on the real sites** in the harness (`chrome-extension/harness/README.md`): the button on each site, a
  click, and the prefill on the other side. Add the walk to the harness README's *Walks*.
- If you touched the API path, walk it with `__retry.allowApi = true` too. If you touched tracking, check it with the
  unpacked extension in Chrome, since the harness doesn't run `background.js`.
- `node scripts/release.js package` (from `chrome-extension/`) must still build the zip; check what's in it.
- Say plainly what you couldn't check (a site signed out, a path not walked).

## The report

Write `execution/<ticket name>.report.md`: what changed for users; what the re-check changed; the decisions you
made and how to undo each; the evidence; *how this run went* (what you read and ran, what you couldn't do or check,
where you departed from this file and why, and anything in the repo or tools that was costly or misleading); what's
not done and why; how it ships (bump `version` in `manifest.json`, `release.js upload`, then `publish --confirm`,
the `research/releases.md` row, the `research/watching.md` row); and what to watch after.

**When the report is written, move the plan and the report together into `execution/built/`** (`git mv`, in the
same commit as the report's last edit). `execution/` itself holds only tickets not yet built.

## The email to the founder

Put it at the top of the report under *For the founder*, and return it as your final answer. Give them what
deciding takes and no more:

- one sentence on what changes, as a user would see it;
- **what could break, and whether it can be undone** (a published version can only be replaced by a newer one,
  after another review);
- how you know each of these (a harness walk, the package), and what you couldn't check;
- any decision you took that they may want to reverse;
- then the ask. If nothing a user sees or reads has changed: **publish?** If something has (the button, its place,
  wording, the store listing): **come and look before publishing,** with what to look at on each site.

## Rules

- Don't upload or publish to the store, or deploy the landing page.
- Don't quote what people wrote in their conversations.
- Leave every composer you filled empty again: both sites keep unsent drafts.
