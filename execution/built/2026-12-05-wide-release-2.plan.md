# Ticket: wide release, chunk 2. Keep and reuse your conversations, on your own computer (1.3.0)

## For the founder

**What changes for users:**
- The ▾ menu gets **Save conversation**.
- Every conversation they continue or copy is also kept under **Recent**.
- The toolbar popup's "coming soon" teaser becomes a real list: **Saved** and **Recent**, with search. Each item
  can be copied, continued in ChatGPT or Claude, opened at its original chat, or deleted.
- Everything stays on their computer. No account, nothing uploaded.

**Why this chunk next:** row 13 ("keep and reuse my context") is where you sense the money is, and chunk 1 builds
its home (the popup). The cheapest honest test of that hunch is the real thing, done locally. Do people save, and
do savers come back more? If they do, that's the vein, and the account, sync and plans are built on demonstrated
use. It also serves the round-trip row (4), because each saved item links back to its source chat.

**The storage decision mostly goes away.** I'd flagged that saving would need the `unlimitedStorage` permission.
That's only true for `chrome.storage.local` (10 MB). Saving in the extension's own **IndexedDB** (from the
background worker or popup, not the content script) uses Chrome's normal per-origin quota, which is a share of
free disk space, typically gigabytes. So no permission and no store re-review. The builder should confirm this
with `navigator.storage.estimate()` in the unpacked extension. If it's wrong, stop and ask.

**Your decisions (my default in brackets):**
1. **Recent, kept automatically.** Every continue and copy is kept locally, the last 50, with a switch in the popup
   to turn it off and a "clear" button. Or only what people explicitly save? [Keep Recent. It gives everyone a
   history from day one, which is the fastest way to learn whether history matters. It's local only, and the
   popup says so.]
2. **The "Pro" question.** Show nothing about paying yet? [Nothing. No pricing until there's something worth
   paying for. The savers' return rate is the signal.]

**Needs your eyes:** yes (menu item, popup list, wording).

**What could break, and can it be undone:** saving can't break the handoff if it's fire-and-forget after the
handoff is written. Make it so. Data stays on the user's computer, so the only loss risk is the user's own saved
list. Uninstalling wipes it, so the popup should say that. Rollback means re-publishing 1.2.0.

**Ready to build:** after chunk 1 (1.2.0), because it fills chunk 1's popup and menu.

## What to build

### 1. Save (▾ menu)
- **Save conversation**: reads the conversation like Continue does, and stores `{ id, title, from_site,
  source_url, messages (role, text), text (the formatted handoff), chars, turns, created_at, kind: 'saved' }`.
  Toast: "Saved. Find it in the extension's popup", with a small pointer to the toolbar icon.
- **Title:** the site's own chat title when the API gives it (ChatGPT `title`, Claude `name`). Otherwise the first
  user message, cut to 60 characters.
- Saving the same chat again **updates** it (key: `from_site` + conversation id) and doesn't duplicate.
- Tracking: `Conversation Saved {from, turns, chars, is_update}`.

### 2. Recent (automatic, decision 1)
- On every Continue and Copy, keep the same record with `kind: 'recent'`. Keep the last 50 and drop the oldest.
  If it's also saved, don't store it twice.
- A popup switch, "Keep recent conversations on this computer", on by default, plus a "Clear recent" button.
- Tracking: `Recent Setting Changed {on}`, `Recent Cleared`.

### 3. The popup list (replaces chunk 1's teaser)
- Tabs or sections: **Saved** · **Recent**. Each item shows title, site icon, turn count and relative date.
- A search box filters by title and text, locally.
- Per item: **Copy** (clipboard plus toast) · **Continue in ChatGPT / Claude** (reuses the handoff path, with the
  tab opened from the popup click) · **Open original** (`source_url`) · **Save** (on Recent items) · **Delete**.
- Empty states say what to do ("Use ▾ → Save conversation under any reply").
- Footer line: "Stored only on this computer. Uninstalling removes them."
- Tracking: `Popup Opened {saved_count, recent_count}`, `Saved Searched`, `Saved Conversation Used {action:
  copy|continue|open|delete|save, kind, age_days}`.

### 4. Storage
- IndexedDB in the extension origin, accessed from the background worker. Content scripts and the popup talk to it
  by message.
- On first use, log `navigator.storage.estimate()` and add the quota to `Conversation Saved` once
  (`quota_mb`), to confirm the headroom.
- No upload of any saved content. Mixpanel gets counts only, plus 1.1.1's scrubbed snippet on the
  Continue/Copy events as before.

### 5. Contact and policy
- Any contact line in the popup ("Questions? @njraladdin on X") uses X only, never an email (founder 2026-12-05).
- No privacy policy change is needed for the content: saved and recent conversations never leave the computer.
  Add one sentence saying so, so the policy covers the feature: "Conversations you save or that appear under
  Recent are stored only in your browser and are never sent to us."

## What a fix has to survive
- Both sites, the API and page paths, and chats with files or images (store the markers, never file contents).
- The 128k-character chat: saving, listing and searching must stay quick with 50 Recent and a few hundred Saved
  items of that size. Test with generated records.
- Continuing from the popup has no source page. The handoff must work from the popup's own click (open the tab
  synchronously there too).
- No new permissions.

## How to check it worked
Unpacked extension in Chrome (the harness can't show the popup or extension IndexedDB):
1. Save from ▾ on both sites. Each item appears in the popup's Saved list with the right title. Saving again
   updates it.
2. Continue once. The chat appears in Recent. Turn the switch off, continue again, and nothing new appears.
3. Search finds a word from inside a message.
4. From the popup: Copy, Continue in the other site (fills the composer), Open original, Delete.
5. Seed 300 records of 128k characters. The popup opens in under half a second, and search keeps up while typing.
6. Mixpanel (or the background console): the events above, with no conversation text except 1.1.1's snippet.

## Numbers it should move (the vein test for row 13)
- Takers: devices with at least 1 `Conversation Saved`, or a `Saved Conversation Used` on a Recent item.
- Return share: takers seen on 3+ days in 14, against non-takers.
- Reuse depth: `Saved Conversation Used` per taker, by action and `age_days` (does anyone come back to old chats?).

Row for `research/watching.md`:

| Shipped | Change | What should move, and the command | Read on |
|---|---|---|---|
| (date) 1.3.0 | Save, Recent and the popup list (local) | Takers and their return share vs non-takers; reuse by age: `mixpanel_cli.py fetch --days 14` | publish date + 14 days |

## Out of scope (stays in the pool)
- **Account and sync (row 13, later layer):** only if takers and their return share make it the vein. It needs our
  own server holding chats, and with it consent, the privacy policy, deletion and security.
- **Paying (row 13):** decision 2. Nothing shown until the vein test.
- **Continue from the usage-limit banner (row 7):** needs each site's banner markup, found in the harness. It's
  the next cheapest vein. Chunk 3 candidate.
- **Long-chat options (row 3), choosing what to carry (row 6), canvas reading (row 5):** still waiting for 1.1.1's
  data.
- **"Rate it" (row 11):** once chunk 1's failure fixes are confirmed.

## How this run went
Written from the pool and chunk 1. The IndexedDB-quota claim is from how Chrome's storage quota works for
extension origins. I haven't run it in this extension, so the builder checks it first (above).

## Build log
- **2026-12-05, re-check:** the storage claim holds. `navigator.storage.estimate()` in the unpacked extension (Chromium,
  no `unlimitedStorage`) reports a quota of 10,737 MB on the extension origin, in the popup and the service worker.
  Nothing else in the ticket depended on the sites.
- **Chunk 1 (one commit):** `store.js` (IndexedDB: `items` for the list, `bodies` for the content), the background's
  `STORE_CONVERSATION`, ▾ Save conversation, Recent on Continue and Copy, the popup's Saved/Recent lists with search
  and per-item actions, the privacy policy paragraph, manifest 1.3.0. Checked in Chromium (mock pages) and with 300 +
  50 generated 128k-character chats.
- **Walk:** both real sites in the pane (harness README, *Walks*, 1.3.0). Report: `2026-12-05-wide-release-2.report.md`.
