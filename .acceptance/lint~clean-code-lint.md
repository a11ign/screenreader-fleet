The lint of this repository is `@hey-proxie/clean-code-lint` with every recommended rule on, those that need types included. There are no ignore comments, and a comment cannot turn a rule off. `eslint.config.ts` has three scoped settings, each with its reason beside it.

Every test of `main` is still here under its own title. Every `bin` file that is JavaScript starts with a `#!` line after the build.

Acceptance:

```bash
set -euo pipefail
pnpm run lint
pnpm run typecheck
pnpm run build
for name in doctor check-worker-code compare-workers gate-report guest-run normalise-fleet; do head -1 "dist/$name.mjs" | grep -qx '#!/usr/bin/env node'; done
pnpm test
```
