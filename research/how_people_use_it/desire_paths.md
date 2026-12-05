# Desire paths: the one list of what people want (seen in the data, or a hunch)

## For the founder (started 2026-12-05)

**Plan:** go wide, then narrow. Every row ships in a small, honest version in one wide release, **1.2.0**, together
with the tracking that shows who takes it. Things we haven't built ship as a "coming soon" control that says so and
counts clicks. Once the release is live, we rank the rows by takers and by how often those takers come back, and
go narrow on the best one (the vein), with its best users.

**How to read it:** each row is something people want. **Seen** rows come from the data. **Hunch** rows have no
evidence yet. The data is thin: 3 real users and 5 clicks on day 1 of 1.1. So most rows are hunches, said plainly.
Each row lists **ideas**, which are ways to serve it. An idea always ships with its tracking, so shipping it *is*
the experiment. To plan the release, pick ideas off rows, and the ticket is written from those.

| Want | Ideas (✓ = built) | Status |
|---|---|---|
| Carry a whole long conversation over, not retry one answer | Button says **"Continue in Claude / ChatGPT"** · listing rewritten around "continue" | 🎫 chunk 1 (1.2.0): relabel + listing · 💭 seen 5 of 5 clicks, only 3 people |
| The first click fails and the person never comes back | Open the tab right away (before reading the chat) · a clear message when it fails, with "copy to clipboard" as a fallback · tell them when they're signed out on the other site · **Copy the conversation instead of opening a site** (your idea, 12-05) | 🔨 tracking built (1.1.1) · 🎫 chunk 1: instant tab, failure messages, Copy |
| Very long chats choke the other side | Over a size limit, offer "send as a file" or "last N turns" · say the length on the button tooltip | 💭 1 person, sent 128k characters twice · left out of chunk 1: wait for 1.1.1's send data |
| Hop back and forth between the two | ✓ Round trips flatten (1.1) · a "continued from ChatGPT" link back to the original chat | 💭 1 person · chunk 2: saved items link back to their original chat · the in-chat link still waits for `is_round_trip` |
| Some of the chat gets lost (canvas, tool output) | Read canvas and tool content too · show the turn count on the button so it's visible | 💭 1 suspect transcript · 🔨 tracking built (1.1.1) · fix waits for its data |
| Choose what to carry | A small menu: whole chat · last few turns · only my last question | 💭 hunch · later in the ▾ menu |
| Switch when one AI hits its usage limit | When the site shows its limit banner, put "Continue in Claude / ChatGPT" right on it | 💭 hunch, fits the long sessions · chunk 3 candidate (needs the banners' markup) |
| Other AIs too (Gemini, Grok, Perplexity, DeepSeek) | **"Copy for any AI"** (your idea, 12-05): copy the formatted conversation, paste anywhere, works today for every AI, not a painted door · "Continue in ▾" menu with the others as "coming soon", counting clicks per AI · then build the winner | 🎫 chunk 1: Copy for any AI + "soon" votes for Gemini, Grok, Perplexity, DeepSeek |
| Retry one answer for a second opinion (the original idea) | Keep a plain "Ask Claude too" for the latest reply only | 💭 hunch; 0 of 5 clicks so far · chunk 1 measures it (menu vs button, `messages`) |
| We can't hear from anyone | ✓ Reply to the store review (12-04) · a "something wrong?" link in the failure message · a one-question form on the uninstall page | 🔨 uninstall page (1.1.1) · 🎫 chunk 1: "Something wrong?" in the menu, failures and popup |
| The listing holds people back (1 star, says "retry") | Rewrite title and screenshots around "continue" · after 3 successful handoffs, a gentle "rate it" link | 🎫 chunk 1: listing rewrite · "rate it" left for later |
| **Keep and reuse my context** (new, 12-05) | Save a conversation from the button · a menu of saved conversations · copy or continue any saved one · later, an account so they sync and persist (your ideas, 12-05) | 🎫 chunk 1: popup home · 🎫 **chunk 2 (1.3.0): Save, automatic Recent, popup list with search, copy, continue, open original, all on the computer** · account and paying later, if it's the vein · 💭 your sense that money lives here |
| We can't see what happens after a click | Outcome chain, snippet, daily actives, country | 🔨 built (1.1.1, `8f77c2b`) |

🌱 vein (go narrow) · ✅ live, collecting · 🎫 ticketed · 🔨 built · 👀 watching · 💭 hunch or thin evidence · ⚪ not started · ✖ dead end

**Chunks: the list is a pool, each ticket pulls one chunk from it.**
- **Chunk 1 → 1.2.0** (`../../execution/2026-12-05-wide-release-1.plan.md`): the stable frame plus the cheap veins.
  It has "Continue in X" with a ▾ menu, the tab opening instantly, failure messages with Copy, Copy for any AI,
  "soon" votes for other AIs, a toolbar popup as the future home (a saved-chats teaser, no fake sign-in or
  pricing), "Something wrong?" feedback, and the listing rewrite. *Why first:* every later idea lands in this
  frame (menu, popup). It fixes the path that lost 2 of 3 real users, and it needs no new permission.
- **Chunk 2 → 1.3.0** (`../../execution/2026-12-05-wide-release-2.plan.md`): keep and reuse your conversations,
  on the computer. Save from ▾, automatic Recent (last 50, can be switched off), and the popup list with search,
  copy, continue, open original and delete. *Why next:* it's your money hunch (row 13), tested as the real thing at
  the lowest cost. It fills chunk 1's popup, and the savers' return share is the vein test before any account.
- **Left in the pool, with why:** saving (now chunk 2) · account, sync, plans (only after
  saves show takers) · long-chat choices and what to carry (wait for 1.1.1's send data) · limit-banner continue
  (needs harness work, a chunk 2 candidate) · round-trip link (wait for `is_round_trip`) · canvas reading (wait for
  `skipped_nodes`) · "rate it" (once failures are confirmed gone).
- **What ticketing chunk 2 revealed:** saving doesn't need `unlimitedStorage` if it uses the extension's IndexedDB
  instead of `chrome.storage.local` (normal disk-based quota). The decision mostly goes away, to be confirmed in
  the build. Firestore (feedback, chunk 1) now exists in `retry-in-another-ai-landing`, so a later account or sync
  has a home.
- **What ticketing chunk 1 revealed:** the ▾ menu becomes the slot for later ideas (file/last N turns, scope, more AIs),
  and the popup becomes the slot for saved chats, an account and plans. So chunk 2's ideas are mostly small
  additions to these two surfaces, not new surfaces. The popup's "saved" teaser also gives row 13 its first
  signal before anything is built.

**Open question, read at the checkpoint:** do people come here to *continue* (long chats, round trips, limit
banners) or to *compare* (single answers, other AIs)? The first rows answer it, and the answer decides the name.

**Checkpoint:** 1.2.0 live, plus about 50 real clicks or 14 days, whichever is later. At today's volume, 14 days
alone may not be enough data.

---

*Below the line is Claude's working detail. Whoever moves a row updates it and the founder table in the same
commit. Rounds in `../analytics_tracking_gaps/` (and later folders) find rows. This list holds them, and tickets
pick ideas off them.*

**Layers** (from matrix-todo-tab, same meaning): **1** = broken on a path people already walk; **2** = an
improvement inferred from a path; **3** = not tied to a path yet (exploration, a hunch until shipped ideas show
takers).

**How a row moves:** hunch or open → ticketed → live (collecting) → at the checkpoint: **vein**, **keep**, or **dead
end**.

**The vein test, at the checkpoint** (Mixpanel, per device, from 1.2.0's release date): for each row, *takers* are
devices that used its idea at least once. Compare the share of takers with a second successful handoff on another
day against the same share for non-takers. A vein has 5+ takers and a clearly higher return share. Then read the
takers' timelines and snippets one by one before deciding, because counts this small mislead.

| # | Path | Layer | Who / evidence | Points to | Signal (Mixpanel) | State | Where |
|---|---|---|---|---|---|---|---|
| 1 | Carry a long conversation over | 2 | 5 of 5 real clicks carried 5–87 turns, median 27. Devices `176a39d6`, `c6bcbb2b`, `c75e9392` | Button label "Continue in X"; listing around "continue" | `Retry Clicked.messages`; clicks per `Site Active` device before and after the label change | ticketed, chunk 1 (relabel, listing) | `../analytics_tracking_gaps/round2_2026-12-05_desire_paths.md`, path 1 |
| 2 | First click fails silently, person gone | 1 | 2 of 3 real users (`176a39d6`, `c6bcbb2b`): a click, no outcome event, no return | Open the tab synchronously in the click handler and fill it when the transcript is ready (fixes the suspected popup block) · failure message with copy-to-clipboard · signed-out notice · a plain **Copy** next to the button, so no tab opens at all (founder 12-05) | Outcome chain: `Retry Tab Opened.ok`, `Retry Handoff Received.signed_in`, `Retry Prefill Failed.reason` | tracking built 1.1.1; fixes ticketed, chunk 1 | `../../execution/2026-12-05-tracking-gaps.plan.md`; round 1 table A |
| 3 | Very long handoffs | 1 | `c75e9392`: 128,310 chars to ChatGPT twice in 8 min. Length cap unverified | Over N chars: "send as file" (a `.txt` attachment via paste of a File) or "last N turns"; tooltip shows size | `Retry Send Error`; Prefilled → Sent by `chars` bucket; `Long Handoff Choice {option}` | open | round 2, path 3 |
| 4 | Round trips | 2 | `c75e9392`: ChatGPT → Claude (5 turns), then Claude → ChatGPT (87 turns) 69 min later | ✓ flatten (1.1, `HANDOFF_RE`); "continued from" link to the source chat, put in the handoff text or as a small chip | `Retry Clicked.is_round_trip`; `Source Link Clicked` | partly built; chunk 2 adds open-original | round 2, path 2 |
| 5 | Transcript loses content | 1 | `176a39d6`: 27 turns in 3,489 chars (~130/turn vs 650–1,600 for others). Unverified | Read canvas / tool / code content in `chatgptFromApi`; check in the harness with a canvas chat | `assistant_chars`, `empty_turns`, `skipped_nodes` | tracking built (1.1.1); fix waits | round 2, path 4 |
| 6 | Choose what to carry | 3 | Hunch, from long chats being the norm | Small menu on the button: whole chat · last 5 turns · only my last message | `Retry Clicked.scope` | hunch; in chunk 1 the ▾ menu is its future slot | chunk 1 ticket |
| 7 | Switch when one AI hits its limit | 3 | Hunch: the long sessions (87 turns) look like work sessions that run into limits | Detect each site's usage-limit banner and add "Continue in X" to it | `Limit Banner Seen {site}`, `Retry Clicked.from_limit_banner` | hunch; chunk 3 candidate | — |
| 8 | Other AIs | 3 | Hunch. Similar extensions (e.g. Cross AI, ContextBridge) cover more sites, so the want exists in the market | **Copy for any AI** (founder 12-05): the same handoff text to the clipboard, ready to paste into any AI. It's the honest way to serve this row now, because it really works everywhere · "Continue in ▾" menu: ChatGPT/Claude live, others marked "coming soon", each click counted | `Conversation Copied {surface: button\|menu\|saved, turns, chars}`; `Other AI Clicked {ai}`. Copy can't tell where it was pasted, so the "coming soon" clicks are what names the AI | ticketed, chunk 1 (Copy, votes) | — |
| 9 | Second opinion on one answer | 3 | Hunch; 0 of 5 clicks had 1 turn | Keep a direct "Ask X too" for the latest reply, carrying only that question | `Retry Clicked.messages == 1`, `reply_index_from_end` | measured by chunk 1 | — |
| 10 | Can't hear from users | 3 | One review (Aug 2025, 1 star, "not functional"), answered 12-04 | Uninstall page with one question (in 1.1.1) · "something wrong?" link in failure messages, to a short form | `Feedback Opened`, `Feedback Sent`; uninstall page hits | ticketed, chunk 1 (feedback links) | tracking ticket |
| 11 | The listing | 3 | 370 users, 1★ from 1 rating; 6 organic installs overnight anyway | Rewrite around "continue"; new screenshots; "rate it" link after 3 successful sends (never before a success) | Dashboard: listing views → installs; `Rate Prompt Shown/Clicked` | ticketed, chunk 1 (listing; rate-it left out) | — |
| 13 | Keep and reuse my context: save conversations, find them later, carry them anywhere | 3 | Hunch (founder 12-05). Leans for: real users carry long, worked-on chats (row 1) and hop between AIs (row 4), so the conversation is the asset, not the site. **Monetization hunch (founder):** paying is most likely around managing context (many saved chats, sync across devices, search), not around the single handoff. Untested | Save button beside Continue/Copy (stored on the device in `chrome.storage.local`. Its default ~10 MB quota holds dozens of long chats. More needs the `unlimitedStorage` permission, which is the founder's call because it shows in the store) · saved menu in the toolbar popup: list, search, copy, continue in X, delete · **later:** an account that syncs them. That means our own server holding users' full chats, which needs consent, a privacy policy, deletion and security, so it's a build to do on purpose once saves show takers | `Conversation Saved {turns, chars}`; `Saved Menu Opened`; `Saved Conversation Used {action: copy\|continue}`; return rate of savers (the vein test). Later: `Account Created`, and a "Pro" coming-soon click to test pay intent | chunk 2 ticketed (local save, Recent, list) | — |
| 12 | What we can't see after a click | 3 (tracking only) | Everyone | Outcome chain, snippet, `Site Active`, `Buttons Missing`, country | (the ticket's events) | built (1.1.1) | `../../execution/2026-12-05-tracking-gaps.plan.md` |

Sources: day-1 numbers from `research/tools/mixpanel/mixpanel_cli.py fetch --days 3` and the event listing in
`../analytics_tracking_gaps/round1_…` and `round2_…`; store figures from the listing page, read 2026-12-05.
