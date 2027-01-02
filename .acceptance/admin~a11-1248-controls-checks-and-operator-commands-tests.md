A11-1248, step 3 of 4. `isTransient` calls a failure that carries the worker's `retrySkipped` transient, so a recoverable fault the worker had no time to retry is reissued.

Acceptance:
```bash
pnpm exec rstest run src/transient-fault.test.ts
```
