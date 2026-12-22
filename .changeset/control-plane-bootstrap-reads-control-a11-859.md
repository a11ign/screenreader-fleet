---
"@a11ign/screenreader-fleet": patch
---

`bootstrap-control-plane.sh` builds a control plane again (A11-859). It clones `a11ign/control` at `A11Y_CONTROL_PATH` (default `~/control`) for every role, and clones the core only for a lab role, where it lays the worker, fleet, lab and control packages under `packages/` at the releases `deploy-pins.json` names. A missing `ansible/requirements.yml` now stops it.

On a host an older bootstrap built, `packages/nvda-worker` and `packages/worker-fleet` are clones. The script now refuses them by name rather than replace them: move them away and run it again. It does the same for any other directory under those four paths that holds files it did not lay.
