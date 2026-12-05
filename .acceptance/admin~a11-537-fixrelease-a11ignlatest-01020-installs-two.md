A11-537 step 1 of 3. `@a11ign/judge` is a required peer dependency (`^0.5.12`), not an exact `dependencies` pin, and `devDependencies` pins `0.5.12` for the tests (a11ign/a11ign ADR 0048). A consumer such as `a11ign` installs one judge and one evidence, its own. `src/contract-packages-are-peers.test.ts` refuses any contract package (`@a11ign/evidence`, `@a11ign/judge`, `@a11ign/scorer`) in `dependencies`. The peer's range must admit the pinned version, so a Dependabot bump of the pin inside the range stays green. `src/engines-floor.test.ts` now counts required peers, which are installed at run time. When judge is missing (an install that skips peers), the doctor's judge check names judge, not the scorer.

Acceptance:
```bash
pnpm install --frozen-lockfile
pnpm exec rstest run src/contract-packages-are-peers.test.ts src/engines-floor.test.ts src/installed-layout.test.ts scripts/package-boundary.test.ts
# the packed manifest has judge only as a peer
d=$(mktemp -d)
pnpm pack --pack-destination "$d" >/dev/null
tar -xOzf "$d"/*.tgz package/package.json | node -e 'const p=JSON.parse(require("fs").readFileSync(0,"utf8")); if (p.dependencies?.["@a11ign/judge"] !== undefined || p.peerDependencies?.["@a11ign/judge"] !== "^0.5.12") process.exit(1)'
rm -rf "${d:?}"
```

Mutation: on `main`'s `package.json` (judge `0.5.11` in `dependencies`), `contract-packages-are-peers.test.ts` fails with `@a11ign/judge: in dependencies, so a consumer on another version installs a second copy`. On `main`'s `engines-floor.test.ts`, the new peer case fails (`[]` against `@a11ign/judge@0.5.12 needs >=24, package says >=22.15.0`), because the base counts `dependencies` only. The new `control: a Dependabot bump of the devDependencies pin inside the peer range is accepted` case fails against this branch's first draft, which required the peer to be exactly `^` of the pin (`peer range ^0.5.12 is not ^ of the version devDependencies pins (0.5.13)`). On `main`'s `doctor.ts`, `judge: a judge that cannot be resolved names the judge as this package's peer, not the scorer` fails: the check says `@a11ign/scorer could not be resolved from @a11ign/judge: Cannot find module '@a11ign/judge'`.
