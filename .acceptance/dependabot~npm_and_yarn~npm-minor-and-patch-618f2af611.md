Closes A11-577

The `npm-minor-and-patch` group was red because `@a11ign/toolchain` 0.17.0 expects `dependabot-auto.yml` and both Dependabot trust policies to run on `workflow_run`. The workflow is regenerated with `dependabot-config --write`, the two policies name `event_name: workflow_run` and the `main` ref subject, and the `pull_request_target` guard has no exemption.

What the command proves: the committed files are what the installed toolchain writes, `--check` accepts the policies (the approval still bound to `dependabot[bot]`), and no workflow declares `pull_request_target`. With `main`'s workflow and policies under this toolchain, `--check` and the two named test files fail.

Acceptance:

```bash
pnpm install --frozen-lockfile
pnpm exec dependabot-config --write
git diff --exit-code -- .github
pnpm exec dependabot-config --check
pnpm exec rstest run scripts/auto-arm-octo-sts.test.ts scripts/dependabot-config.test.ts
grep -qxF '  actor_id: "49699333"' .github/chainguard/dependabot-approve.sts.yaml
grep -qxF '  actor: dependabot\[bot\]' .github/chainguard/dependabot-approve.sts.yaml
pnpm run lint
pnpm run typecheck
```

Mutation: `main`'s `dependabot-auto.yml` (with `pull_request_target`) put back turns 2 of the 17 tests red: the guard in `scripts/auto-arm-octo-sts.test.ts` names the file, and `scripts/dependabot-config.test.ts` reports the drift.
