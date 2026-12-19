Refs A11-725

Adds `.github/workflows/attest-latest-sbom.yml`, a one-off `workflow_dispatch` workflow that attests the SBOM of screenreader-fleet's latest published version (the owner's decision on A11-725, 2026-12-19: old attest jobs cannot be re-run). It refuses any ref but main and any version that is not the registry's latest, checks the downloaded tarball's sha512 against the registry's integrity, and signs with the toolchain's pinned attest-sbom action. It publishes nothing.

Acceptance:
```bash
set -e; pnpm exec rstest run scripts/attest-latest-sbom-workflow.test.ts; grep -qx "    if: github.ref == 'refs/heads/main'" .github/workflows/attest-latest-sbom.yml
```
