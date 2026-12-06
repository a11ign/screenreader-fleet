Closes A11-546

Step 4 of 4 (a11ign/screenreader-fleet): `.github/workflows/release.yml`'s `release` job calls a11ign/toolchain's step-1 merge commit `f9ee32011360acdc62160adf8bd12fef7f50489e` (the called workflow now builds, checks, attaches and attests a CycloneDX SBOM per published package) and is granted `attestations: write`, which a called workflow cannot gain for itself. `scripts/release-workflow.test.ts` gains a property that refuses a calling job without it.

What the command proves: the call is pinned to the new sha, the job grants `attestations: write`, and the guard that parses the real file passes. It fails on `main`, where the first two lines do not exist and the property is not met.

Acceptance:
```bash
pin=f9ee32011360acdc62160adf8bd12fef7f50489e; grep -qxF "    uses: a11ign/toolchain/.github/workflows/release-per-merge.yml@$pin" .github/workflows/release.yml && grep -qx '      attestations: write' .github/workflows/release.yml && pnpm exec rstest run scripts/release-workflow.test.ts
```
