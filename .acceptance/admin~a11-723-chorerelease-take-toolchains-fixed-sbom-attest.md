`.github/workflows/release.yml` now calls `release-per-merge.yml` at hey-proxie/toolchain `7b8fe584676232fecce1c3c1e626105b04874b4e` (toolchain #92), where the `attest` job waits for the registry (`registry-tarball`, up to 15 minutes) instead of giving up after 150 s. Only the sha on the `uses:` line changes (A11-723, step 2 of 3).

Acceptance:

```bash
bash -c 'set -euo pipefail; pin=7b8fe584676232fecce1c3c1e626105b04874b4e; old=f9ee32011360acdc62160adf8bd12fef7f50489e; grep -qxF "    uses: hey-proxie/toolchain/.github/workflows/release-per-merge.yml@$pin" .github/workflows/release.yml; ! grep -q "$old" .github/workflows/release.yml; pnpm exec rstest run scripts/release-workflow.test.ts'
```
