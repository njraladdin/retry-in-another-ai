# Retry in Another AI: the Chrome extension

Plain MV3, no build step: this folder is the extension. Load it unpacked from `chrome://extensions`.

| File | |
|---|---|
| `content.js` | the Retry buttons on chatgpt.com and claude.ai, and filling the other site's composer |
| `background.js` | service worker: forwards `TRACK` messages from the content script to Mixpanel |
| `mixpanel.js` | Mixpanel tracking (adapted from maxmemory). project 4090149 |
| `harness/` | run the content script on the real sites without installing it (see `harness/README.md`) |
| `scripts/release.js` | publish to the Chrome Web Store |

## Publishing (Chrome Web Store API)

Adapted from maxmemory's `scripts/release.js`. Needs, in the project root `.env` (gitignored):
`CWS_EXTENSION_ID` (the store id from the listing URL), and a service account key at
`secrets/chrome-web-store-service-account.json` (gitignored) or wherever `CWS_SERVICE_ACCOUNT_KEY` points.
`CWS_PUBLISHER_ID` defaults to the publisher maxmemory ships under.

```
node scripts/release.js status                 # read-only
node scripts/release.js package                # release-<version>.zip, no upload
node scripts/release.js upload                 # package + upload, does not submit
node scripts/release.js publish --confirm      # submit for review
```

Bump `version` in `manifest.json` first. The package is this folder minus `harness/`, `scripts/`,
`package.json`, docs, zips and dotfiles.
