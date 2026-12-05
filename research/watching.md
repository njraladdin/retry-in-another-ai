# Watching: shipped changes waiting to be read

One row per shipped change whose effect we haven't read yet. The read step re-runs each row once its *Read on*
date has come, then removes it or moves the date.

| Shipped | Change | What should move, and the command | Read on |
|---|---|---|---|
| 2026-12-05 (submitted) 1.1.1 | Outcome chain with handoff_id, snippet, Site Active, ip=1 (shipped inside 1.3.0) | Every `Retry Clicked` has a `Retry Tab Opened` with the same `handoff_id`, and countries are present: `mixpanel_cli.py fetch --days 3` then `events` | store approval + 3 days |
| 2026-12-05 (submitted) 1.2.0 | Continue + menu, instant tab, failure toasts, Copy, other-AI votes, popup (shipped inside 1.3.0) | Tab-open failures ~0; clicks with no outcome 0; copies vs continues; votes per AI: `mixpanel_cli.py fetch --days 7` then `events` | store approval + 7 days, then the desire-paths checkpoint |
| 2026-12-05 (submitted) 1.3.0 | Save, Recent and the popup list (local) | Takers (a `Conversation Saved`, or `Saved Conversation Used` on a Recent item) and their return share (3+ days in 14) vs non-takers; reuse by action and `age_days`; `quota_mb`: `mixpanel_cli.py fetch --days 14` | store approval + 14 days |
