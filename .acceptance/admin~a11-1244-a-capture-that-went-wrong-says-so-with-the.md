A11-1244, step 2 of 4. The gate report counts the headings and links an open modal seals off as structure, so an empty capture of a page sealed with `[inert]` fails it, as one behind a native modal does.

Acceptance:
```bash
pnpm exec rstest run src/gate-report.test.ts
```
