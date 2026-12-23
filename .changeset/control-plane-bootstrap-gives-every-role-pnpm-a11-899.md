---
"@a11ign/screenreader-fleet": patch
---

`bootstrap-control-plane.sh` gives every role the `pnpm` command, not only the lab roles (A11-899), so `fleet:inventory-install` and `fleet:control-host-install` can install control's layers on a new control host. On an existing control host without `pnpm`, run the script again. A host with no `corepack` is now refused at step 2, whatever its role.
