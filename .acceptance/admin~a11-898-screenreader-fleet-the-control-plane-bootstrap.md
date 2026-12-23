A11-898, step 1 of 2. `bootstrap-control-plane.sh` installs Node 24 (NodeSource `setup_24.x`) on a host without Node, and every role stops in step 2 if the Node on the host has no `corepack`.

The tests run the script's step 2 with stand-ins for `curl`, the NodeSource setup script, `apt-get` and `node`; nothing reaches the network or apt.

Acceptance:
```bash
pnpm exec rstest run src/control-plane-node.test.ts src/control-plane-bootstrap.test.ts src/control-plane-token.test.ts
bash -n src/provisioning/bootstrap-control-plane.sh
! grep -n 'deb.nodesource.com/setup_lts' src/provisioning/bootstrap-control-plane.sh
```
