# A11-711 step 1 of 3: `a11ign-gate-report`

Adds a bin that reads a fetched fleet job and reports whether its captures found the structure their pages have (the Owner's `gate-report.py`), exiting 1 when any capture skipped every sweep or is empty although the page census counted headings or links.

Acceptance:
```bash
pnpm exec rstest run src/gate-report.test.ts
node src/gate-report.ts --dir=src/fixtures/gate-report/good/fj-good --baseline=src/fixtures/gate-report/good/fj-good | tail -1 | grep -qx 'CORRECTNESS: ok'
! node src/gate-report.ts --dir=src/fixtures/gate-report/v0225/fj-v0225 | tail -1 | grep -qx 'CORRECTNESS: ok'
```
