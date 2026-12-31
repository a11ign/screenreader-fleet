---
"@a11ign/screenreader-fleet": minor
---

The source passes every recommended rule of `@hey-proxie/clean-code-lint`. Every entry of `exports` keeps its names, and every command keeps its flags, words and exit codes.

`a11ign-guest-run` and `a11ign-normalise-fleet` can be started as installed commands. Their built files had no `#!` line, so a shell read the JavaScript as a shell script.

The JSON of a worker's answer has a type, `WorkerBody`, where it was `any`: a field it does not name reads as `unknown`. `compare-workers.mjs`, which is only a command, no longer exports `outDirFor`.
