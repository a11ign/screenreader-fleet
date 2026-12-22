A11-827, step 2 of 2. The install server's unit is control's (`ansible/files/a11y-bootstrap.service`, laid by `ansible/install-server.yml`), so this repository's stale copy is deleted and the README, `serve-bootstrap.sh`'s header and `bootstrap-control-plane.sh` name the play. `serve-bootstrap.sh` changes in comments only.

Acceptance:
```bash
pnpm install --frozen-lockfile
pnpm exec rstest run src/install-server-owner.test.ts src/edge-pin-parity.test.ts
```
