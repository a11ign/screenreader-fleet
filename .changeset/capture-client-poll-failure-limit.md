---
"@a11ign/screenreader-fleet": minor
---

`captureTolerantly` takes `pollFailureLimit`: how many consecutive failed polls end the wait for a capture. The default stays 5, so every existing caller behaves as before. `Infinity` retries a failed poll until the operation's own deadline (`did not finish within`, code `ETIMEDOUT`), the only way the poll loop then gives up (A11-651).
