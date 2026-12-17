`captureTolerantly` takes `pollFailureLimit` (default 5, unchanged). `Infinity` retries failed polls until the operation's own deadline, which is then the only way the poll loop gives up. Step 2 of 3 of A11-651; `control` adopts it in step 3.

Acceptance: bash -c 'npx tsc --noEmit && npx rstest run src/capture-poll-limit.test.ts src/capture-async.test.ts src/capture-client.test.ts'
