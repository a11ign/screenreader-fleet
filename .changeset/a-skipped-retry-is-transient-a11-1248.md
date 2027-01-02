---
"@a11ign/screenreader-fleet": patch
---

`isTransient` answers true for a failure that carries the worker's `retrySkipped`: a recoverable fault (a lost browser, a foreign window, a focus walk past its deadline) that came too late in the hard timeout for the worker to retry it is reissued by the host again (A11-1248).
