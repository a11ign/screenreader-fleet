---
"@a11ign/screenreader-fleet": patch
---

`@a11ign/judge` is an optional peer (`peerDependenciesMeta`), still `^0.5.12`. As a required peer (A11-537) it made `pnpm install` in `control`, which takes this package as a deployed fleet layer and may declare nothing but the two layers (ADR 0012, ADR 0045), report an unmet peer and pull judge, scorer and evidence in. No fleet module imports judge, so control installs none. A consumer that has judge still resolves to its one copy, and npm still refuses a judge outside the range (pnpm reports it as an unmet peer). `a11ign-doctor`'s `judge` check still fails without judge when the backend is local, and its fix now calls judge an optional peer (A11-776).
