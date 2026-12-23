---
"@a11ign/screenreader-fleet": patch
---

`bootstrap-control-plane.sh` installs Node 24, not NodeSource's current LTS, which is now Node 26 and has no `corepack` (A11-898). Every role now stops in step 2 if the Node on the host has no `corepack`, and names how to replace it. It also stops if an older Node earlier on `PATH` still answers after the install.
