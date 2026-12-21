A11-776. `@a11ign/judge` is an optional peer of `@a11ign/screenreader-fleet` (`peerDependenciesMeta`), so `control` installs the package without judge. `src/contract-packages-are-peers.test.ts` now refuses a contract peer that is required, and `src/installed-layout.test.ts` checks the doctor's new fix text.

Acceptance:
```bash
pnpm install --frozen-lockfile
pnpm exec rstest run src/contract-packages-are-peers.test.ts src/installed-layout.test.ts src/engines-floor.test.ts
d=$(mktemp -d)
pnpm pack --pack-destination "$d" >/dev/null
tar -xOzf "$d"/*.tgz package/package.json | node -e 'const p=JSON.parse(require("fs").readFileSync(0,"utf8")); if (p.peerDependencies?.["@a11ign/judge"] !== "^0.5.12" || p.peerDependenciesMeta?.["@a11ign/judge"]?.optional !== true) process.exit(1)'
rm -rf "${d:?}"
```
