# Releases: what shipped to the Chrome Web Store, and when

Newest first. One row per published version, plus anything that broke the extension without a release (a site
changing its markup counts). Store status: `npm --prefix chrome-extension run release:status`.

| Date | Version | What changed for users |
|---|---|---|
| 2026-12-05 (submitted for review) | 1.3.0 | First store update since 1.0, so it carries 1.1, 1.1.1 and 1.2.0 too. 1.3.0: ▾ Save conversation, Recent (last 50 continued or copied chats), and the popup's Saved/Recent lists with search, all on the user's computer (IndexedDB). 1.2.0: "Continue in Claude/ChatGPT ▾" with Copy conversation, other-AI votes and Something wrong?, the tab opening inside the click, failure toasts, the popup, the feedback page. 1.1.1: outcome tracking with handoff_id, scrubbed snippet, Site Active, uninstall page. 1.1: rewrite for both sites' current markup (API path + page fallback). |
| 2026-12-04 (found) | 1.0 (store) | Broken: no Retry button on either site, because both changed their markup. Only the prefill on Claude worked. |
| 2024-11 | 1.0 | First version. |
