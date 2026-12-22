---
"@a11ign/screenreader-fleet": patch
---

`bootstrap-control-plane.sh` no longer warns that a GitHub token file is missing on the control plane (A11-831). The fleet-hold check there reads the public `fleet-gated` rows without a credential; `gh` is still installed.
