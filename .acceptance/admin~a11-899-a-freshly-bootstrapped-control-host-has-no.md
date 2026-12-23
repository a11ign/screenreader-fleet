A11-899, step 1 of 2. `bootstrap-control-plane.sh` gives every role the `pnpm` command at step 2, after its `corepack` check. A new control host can then install control's layers over SSH.

The tests run the script's step 2 with stand-ins for every command it calls. The script was not run on a real container.

Acceptance:
```bash
pnpm exec rstest run src/control-plane-pnpm.test.ts src/control-plane-node.test.ts src/control-plane-bootstrap.test.ts src/control-plane-token.test.ts
bash -n src/provisioning/bootstrap-control-plane.sh
```
