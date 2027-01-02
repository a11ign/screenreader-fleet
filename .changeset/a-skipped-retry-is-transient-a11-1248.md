---
"@a11ign/screenreader-fleet": patch
---

`isTransient` answers true for a failure that carries the worker's `retrySkipped`: a recoverable fault (a lost browser, a foreign window, a focus walk past its deadline) that came too late in the hard timeout for the worker to retry it. A caller gets that answer once it puts the field of the worker's response body on the error it asks about (A11-1248).
