Refs A11-545

Step 1 of 2 (a11ign/screenreader-fleet): `.github/workflows/scorecard.yml` runs OpenSSF Scorecard weekly (Monday 05:27 UTC) and on `workflow_dispatch`, publishes the score to the public OpenSSF API (`publish_results: true`, the chairman's decision of 2026-12-05 on A11-545) and uploads the SARIF to code scanning. It uses the default workflow token, so Branch-Protection reads as partial. Every action is pinned to a commit SHA; there is no `push` trigger, no `pull_request_target`, no top-level `env`/`defaults` and no `run:` step, which are Scorecard's rules for a result its API accepts. The same file lands in all 12 public a11ign repositories. Step 2 reads the first published scores and triages them.

Acceptance:

```bash
# GitHub's workflow schema accepts the file (the validator a11ign/.github's gate.yml uses)
npx --yes @action-validator/cli@0.6.0 .github/workflows/scorecard.yml
# exactly four actions, every one pinned to a 40-character commit SHA
bash -c 'u=$(grep -vE "^[[:space:]]*#" .github/workflows/scorecard.yml | grep -E "^[[:space:]]*(- )?uses:"); [ "$(printf "%s\n" "$u" | grep -c uses:)" -eq 4 ] && ! printf "%s\n" "$u" | grep -vqE "uses: [^@ ]+@[0-9a-f]{40}( #.*)?$"'
# the score is published, and a refused publish turns the run red
grep -qE '^[[:space:]]+publish_results: true$' .github/workflows/scorecard.yml
grep -qE '^[[:space:]]+fail_on_publish_error: true$' .github/workflows/scorecard.yml
# no write scope at the top
grep -qx 'permissions: read-all' .github/workflows/scorecard.yml
# no push trigger, no pull_request_target, no top-level env/defaults, no run step (comments left out)
bash -c 'test -f .github/workflows/scorecard.yml && ! grep -vE "^[[:space:]]*#" .github/workflows/scorecard.yml | grep -qE "^[[:space:]]+push:|pull_request_target|^env:|^defaults:|^[[:space:]]+(- )?run:"'
# the steps use only the four approved actions
bash -c '[ "$(grep -vE "^[[:space:]]*#" .github/workflows/scorecard.yml | grep -oE "uses: [^@]+" | sort | tr "\n" " ")" = "uses: actions/checkout uses: actions/upload-artifact uses: github/codeql-action/upload-sarif uses: ossf/scorecard-action " ]'
```

Each line is self-contained, because the acceptance runner reads one command per line. Mutation: on scratch copies, each of these makes at least one line exit non-zero: `actions/checkout` pinned by tag, `ossf/scorecard-action` pinned by tag, `publish_results: false`, `fail_on_publish_error` removed, a `push` trigger, a `pull_request_target` trigger, a top-level `env`, a top-level `defaults`, `permissions: write-all`, a `run:` step, `actions/upload-artifact` swapped for another action, a fifth action added, and `runs-on` misspelt (the validator). The unmutated file passes every line. On the base the file is absent, and every line fails.
