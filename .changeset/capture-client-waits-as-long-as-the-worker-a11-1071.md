---
"@a11ign/screenreader-fleet": minor
---

`CAPTURE_CLIENT_TIMEOUT_MS` is 820 s (was 620 s), so a client does not give up on a capture that a worker with a 720 s hard timeout still finishes: with 60 s of desktop preparation the longest answer is 780 s (A11-1071). A capture that ends sooner ends at the same time; only how long a client waits for one that has not ended changes.
