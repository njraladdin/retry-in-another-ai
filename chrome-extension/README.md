# Retry in Another AI: the Chrome extension

Plain MV3, no build step: this folder is the extension. Load it unpacked from `chrome://extensions`.

| File | |
|---|---|
| `content.js` | the "Continue in X ▾" pill and its menu on chatgpt.com and claude.ai, the failure toasts, and filling the other site's composer |
| `background.js` | service worker: forwards `TRACK` messages to Mixpanel; opens `feedback.html` for the content script; stores saved and recent conversations (`STORE_CONVERSATION`) |
| `store.js` | saved and recent conversations in the extension's IndexedDB, on this computer only (used by the background and the popup) |
| `popup.html/.js/.css` | the toolbar popup: Saved and Recent lists with search and per-item actions, how to use it, feedback link |
| `feedback.html/.js/.css` | the "Something wrong?" form; writes to Firestore (`retry-in-another-ai-landing`) through its REST API |
| `pages.css` | styles shared by the popup and the feedback page |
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
