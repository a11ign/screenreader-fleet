A11-1071, step 3 of 3. `CAPTURE_CLIENT_TIMEOUT_MS` is 820 s, so a client outwaits a worker whose hard timeout is 720 s: 60 s of desktop preparation and the hard timeout make 780 s.

The test writes the worker's two numbers itself, because the pinned `@a11ign/screenreader-worker` is older than the release that raised its hard timeout.

Acceptance:
```bash
pnpm exec rstest run src/worker-http-client-owner.test.ts
```
