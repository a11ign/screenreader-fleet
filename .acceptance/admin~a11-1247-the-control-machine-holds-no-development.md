A11-1247, step 2 of 2. `@a11ign/toolchain` moves from `dependencies` to `devDependencies`, so a production install of the fleet package no longer brings the test runner, rspack or TypeScript.

Acceptance:
```bash
pnpm run build
pnpm exec rstest run src/production-closure.test.ts src/engines-floor.test.ts src/built-package.test.ts
```
