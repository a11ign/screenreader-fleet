Refs A11-536 (step 7 of 12: screenreader-fleet's `auto-arm.yml`)

`.github/workflows/auto-arm.yml` no longer triggers on `pull_request_target`, which GitHub refuses to start on a public repository by default. A non-minting `relay` job on `pull_request` and `pull_request_review` dispatches `main`'s copy with `workflow_dispatch`, and only `main`'s copy mints (agent-org #2162's pattern, as toolchain #76, documents #48, screenreader-worker #106 and control #163 ported it). The sweep `arm` keeps its job and its `.github/auto-arm.jq` checkout and runs only on a `push` to `main` and on a dispatch that names no pull request. `.github/chainguard/auto-arm.sts.yaml` admits only the subject `ref:refs/heads/main` and the events `push` and `workflow_dispatch`. The test also refuses any workflow in this repository that declares `pull_request_target`, except the generated `dependabot-auto.yml` (A11-534's, until it regenerates).

Acceptance:

```bash
pnpm install --frozen-lockfile
# the policy, the workflow's `if:` expressions evaluated event by event, the sweep's filter and the guard that refuses the trigger
pnpm exec rstest run scripts/auto-arm-octo-sts.test.ts scripts/auto-arm-filter.test.ts
# the repository's own checks
pnpm run typecheck
pnpm test
# no workflow declares the trigger except the generated dependabot-auto.yml (this prints only that file)
bash -c 'for f in .github/workflows/*.y*ml; do grep -qE "^[[:space:]]*pull_request_target:" "$f" && echo "$f"; done; true'
```
