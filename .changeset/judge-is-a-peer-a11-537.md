---
"@a11ign/screenreader-fleet": minor
---

`@a11ign/judge` is a peer dependency (`^0.5.12`, required), no longer an exact `dependencies` pin (a11ign/a11ign ADR 0048, A11-537). A consumer installs one judge, its own, beside this package. With the exact pin, every `a11ign` release that moved judge ahead of the fleet installed a second judge, and through it a second `@a11ign/evidence`, nested under this package: `a11ign@0.10.20` installed evidence 0.5.0 and 0.3.2 (registry-consumer-gate run 47532079446). A judge outside `^0.5.12` is now an `ERESOLVE` at install time, not a silent second copy. A standalone install still gets judge, since npm 7+ and pnpm 8+ install required peers. `devDependencies` pins judge `0.5.12` for the tests, and `src/contract-packages-are-peers.test.ts` refuses any contract package (`@a11ign/evidence`, `@a11ign/judge`, `@a11ign/scorer`) in `dependencies`.
