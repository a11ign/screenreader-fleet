A11-859, step 1 of 3. `bootstrap-control-plane.sh` clones `a11ign/control` and, for a lab role, lays the worker, fleet, lab and control packages under the core's `packages/` at the releases control's `deploy-pins.json` names. It no longer reads control out of the core.

The tests run the script's step 3 with real `git` against local stand-ins for the repositories, and step 4 with stand-ins for the commands that would change the machine.

Acceptance:
```bash
pnpm install --frozen-lockfile
pnpm exec rstest run src/control-plane-bootstrap.test.ts src/control-plane-token.test.ts src/install-server-owner.test.ts
bash -n src/provisioning/bootstrap-control-plane.sh
```
