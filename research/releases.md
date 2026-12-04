# Releases: what shipped to the Chrome Web Store, and when

Newest first. One row per published version, plus anything that broke the extension without a release (a site
changing its markup counts). Store status: `npm --prefix chrome-extension run release:status`.

| Date | Version | What changed for users |
|---|---|---|
| unreleased | (still 1.0 in `manifest.json`) | Rewrite of `content.js` for both sites' current markup, with the API path and a page-text fallback; Mixpanel tracking (`background.js`, `mixpanel.js`). Walked in the harness on 2026-12-04 (`chrome-extension/harness/README.md`). |
| 2026-12-04 (found) | 1.0 (store) | Broken: no Retry button on either site, because both changed their markup. Only the prefill on Claude worked. |
| 2024-11 | 1.0 | First version. |
