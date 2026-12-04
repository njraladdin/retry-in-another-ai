# research/

## tools/mixpanel: what users did

`mixpanel_cli.py` is an identical copy of maxmemory's `research/tools/mixpanel/mixpanel_cli.py` (its
`version` says which). Don't edit it here alone; change it in one place and copy it to the others. Its own
README is maxmemory's and mentions maxmemory paths; what differs here is only the config:

- Keys: `research/tools/mixpanel/.env` (gitignored; template in `.env.example`). Mixpanel project **4090149**,
  using the org service account copied from maxmemory.
- Cache: `research/sources/mixpanel/data/raw/events.jsonl` (gitignored). In a Claude project thread the tool
  uses `/mnt/project-files/mixpanel/events.jsonl` instead, which is this project's own shared folder.
- No register of people (`MIXPANEL_REGISTER_FILE` is unset), so WHO is an email, uid or device id.

```
python research/tools/mixpanel/mixpanel_cli.py doctor
python research/tools/mixpanel/mixpanel_cli.py fetch --days 7
python research/tools/mixpanel/mixpanel_cli.py events
```

On 2026-12-04 the service account was accepted for project 4090149 and the project had no events yet.
The extension's events (`Extension Installed`, `Retry Clicked`, `Retry Prefilled`) arrive from builds that
include `background.js` and `mixpanel.js` (the store's 1.0 doesn't).
