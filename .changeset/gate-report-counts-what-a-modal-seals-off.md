---
"@a11ign/screenreader-fleet": patch
---

`a11ign-gate-report` counts the headings and links an open modal seals off (`behindModal`) as the page's structure (A11-1244). An empty capture of an `aria-modal` page whose other content is `[inert]` now fails the report, as one behind a native modal already did. screenreader-worker's self-check applies the same rule.
