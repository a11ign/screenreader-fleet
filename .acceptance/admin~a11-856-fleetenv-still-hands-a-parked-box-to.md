A11-856, step 1 of 2. The inventory reader knows `a11y_parked`: a parked box is out of the capture set, named on stderr by `fleet:env`, and still in `--list` and the fleet scope. Step 2 copies the changed declarations into control.

Acceptance:
```bash
pnpm install --frozen-lockfile
pnpm exec rstest run src/fleet-env-inventory.test.ts src/fleet-env.test.ts
pnpm run typecheck
```
