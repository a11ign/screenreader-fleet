A11-831, step 2 of 2. The control plane keeps no GitHub token (a11ign/control#206), so `bootstrap-control-plane.sh` no longer asks a rebuilt one to write the token file. `gh` is still installed.

Acceptance:
```bash
pnpm install --frozen-lockfile
pnpm exec rstest run src/control-plane-token.test.ts src/install-server-owner.test.ts src/edge-pin-parity.test.ts
bash -n src/provisioning/bootstrap-control-plane.sh
```
