# mixpanel/: what players did

`mixpanel_cli.py`: fetch the raw export into a local cache, then ask it about one person or everyone. Run
`python3 research/tools/mixpanel/mixpanel_cli.py --help`.

**This file is shared with other projects as an identical copy.** Don't change it here alone; `version`
says which copy you have. **2026.12.04 (maxmemory):** in a Claude project thread (`/mnt/project-files/` exists) the
cache is `/mnt/project-files/mixpanel/events.jsonl`, so it outlives the thread; copy this change to the other copies. Project settings go in `.env` here instead (see `.env.example`): the keys, and
`MIXPANEL_EVENTS_FILE=../../sources/mixpanel/data/raw/events.jsonl`, which points it at this repo's cache (on the
PC; a cloud thread ignores it and uses the project's shared copy, above).

**Know before you trust it:** events are keyed on the Firebase uid. A person (`user WHO`, `timeline WHO`,
`--user WHO`) can be a register id from `research/accounts.md` (via `MIXPANEL_REGISTER_FILE` in `.env`), an
email, a uid or a guest device id, matched exactly. Part of one works only when it fits one person, and the
output says "partial match"; when it fits several it stops and lists them. An empty WHO is an error, so a
failed `$(grep …)` can't turn into everyone's events. Data caveats, including what a person's view can't see:
`research/sources/mixpanel/about_mixpanel.md`. Outage windows: `research/releases.md`.
