/**
 * THE ONE-OFF SBOM BACKFILL (A11-725) IS READ AS YAML. It holds `id-token: write` and `attestations: write` and is dispatched by hand, so what
 * keeps it from signing the wrong thing or publishing is checked here: main only, the registry's latest only, the registry's integrity, the
 * toolchain's own attest action at its pin, and no publish.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { parse } from "yaml";

import type { Job, MutateEdit, Properties, RunGuardStepOptions, Step, Workflow } from "./attest-latest-sbom-workflow.types.ts";

const ATTEST_SBOM = "actions/attest-sbom@c604332985a26aa8cf1bdc465b92731239ec6b9e";

const PROPERTIES: Properties[] = [
  { name: "runs only by workflow_dispatch", holds: (w) => JSON.stringify(Object.keys(w.on ?? {})) === '["workflow_dispatch"]' },
  { name: "the job refuses any ref but main", holds: (w) => w.jobs?.attest?.if === "github.ref == 'refs/heads/main'" },
  {
    name: "the job holds id-token and attestations: write, and the file's default is contents: read",
    holds: (w) => w.jobs?.attest?.permissions?.["id-token"] === "write" && w.jobs.attest.permissions.attestations === "write" && w.permissions?.contents === "read",
  },
  {
    name: "attests with the toolchain's pinned attest-sbom action",
    holds: (w) => (w.jobs?.attest?.steps ?? []).some((s) => s.uses?.startsWith(ATTEST_SBOM)),
  },
  {
    name: "refuses a version that is not the registry's latest",
    holds: (w) => (w.jobs?.attest?.steps ?? []).some((s) => /dist-tags\.latest/.test(s.run ?? "") && /not the registry's latest/.test(s.run ?? "")),
  },
  {
    name: "checks the downloaded sha512 against the registry's integrity",
    holds: (w) => (w.jobs?.attest?.steps ?? []).some((s) => /dist\.integrity/.test(s.run ?? "") && /openssl dgst -sha512/.test(s.run ?? "") && /sha512 mismatch/.test(s.run ?? "")),
  },
  {
    name: "publishes nothing",
    holds: (w) => !/npm publish|changeset publish|git push|gh release create/.test(JSON.stringify(w)) && !w.jobs?.attest?.environment,
  },
];

const text = readFileSync(new URL("../.github/workflows/attest-latest-sbom.yml", import.meta.url), "utf8");

test("attest-latest-sbom.yml breaks none of the properties", () => {
  assert.deepEqual(refusals(text), []);
});

const mutate = (edit: MutateEdit): string[] => {
  const workflow = parse(text) as Workflow;
  edit(workflow);
  return refusals(JSON.stringify(workflow));
};

export function refusals(text: string): string[] {
  const workflow = parse(text) as Workflow;
  return PROPERTIES.filter((p) => !p.holds(workflow)).map((p) => p.name);
}

function attestPermissions(workflow: Workflow): Record<string, string> {
  const { permissions } = attestJob(workflow);
  assert.ok(permissions, "the `attest` job declares no permissions");
  return permissions;
}

function attestJob(workflow: Workflow): Job {
  const job = workflow.jobs?.attest;
  assert.ok(job, "the workflow has no `attest` job");
  return job;
}

/** Rewrites the first step's script in `workflow`, where the registry checks are, replacing `from` with `to`. */
function rewriteGuardStep(workflow: Workflow, from: string, to: string): void {
  const step = attestStep(workflow, 0);
  assert.ok(step.run, "the first step has no script");
  step.run = step.run.replace(from, () => to);
}

function attestStep(workflow: Workflow, index: number): Step {
  const step = attestJob(workflow).steps?.[index];
  assert.ok(step, `the \`attest\` job has no step ${index}`);
  return step;
}

test("each property is live: a mutation that breaks one names it", () => {
  assert.deepEqual(mutate((w) => void Object.assign(w, { on: { push: {} } })), ["runs only by workflow_dispatch"]);
  assert.deepEqual(mutate((w) => void Reflect.deleteProperty(attestJob(w), "if")), ["the job refuses any ref but main"]);
  assert.deepEqual(mutate((w) => void Reflect.deleteProperty(attestPermissions(w), "attestations")), [
    "the job holds id-token and attestations: write, and the file's default is contents: read",
  ]);
  assert.deepEqual(mutate((w) => void Object.assign(attestStep(w, 3), { uses: "actions/attest-sbom@v4" })), ["attests with the toolchain's pinned attest-sbom action"]);
  assert.deepEqual(mutate((w) => rewriteGuardStep(w, "dist-tags.latest", "version")), [
    "refuses a version that is not the registry's latest",
  ]);
  assert.deepEqual(mutate((w) => rewriteGuardStep(w, "sha512 mismatch", "ok")), [
    "checks the downloaded sha512 against the registry's integrity",
  ]);
  assert.deepEqual(mutate((w) => void Object.assign(attestJob(w), { environment: "npm-publish" })), ["publishes nothing"]);
});

/**
 * THE GUARD STEP IS RUN, not only read: its `run` script is lifted from the YAML and executed with `npm` and `curl` stubbed on PATH, so a step that
 * keeps the right words and skips the comparison is caught. `openssl` and `base64` are the real ones.
 */
const TARBALL = "the bytes the registry serves";
const integrityOf = (bytes: string) => `sha512-${createHash("sha512").update(bytes).digest("base64")}`;

function runGuardStep(options: RunGuardStepOptions) {
  const script = guardScript();
  const directory = mkdtempSync(join(tmpdir(), "attest-guard-"));
  const stub = (name: string, body: string) => {
    writeFileSync(join(directory, name), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(join(directory, name), 0o755);
  };
  stub("npm", 'case "$3" in\n  dist-tags.latest) echo "$STUB_LATEST";;\n  dist.integrity) echo "$STUB_INTEGRITY";;\n  dist.tarball) echo "https://registry.example/x.tgz";;\nesac');
  stub("curl", 'while [ $# -gt 0 ]; do [ "$1" = -o ] && out="$2"; shift; done; printf %s "$STUB_BYTES" > "$out"');
  writeFileSync(join(directory, "step.sh"), script);
  const result = spawnSync("bash", [join(directory, "step.sh")], {
    encoding: "utf8",
    env: {
      PATH: `${directory}:${process.env.PATH}`,
      NAME: "@a11ign/example",
      SLUG: "a11ign-example",
      VERSION: options.version,
      RUNNER_TEMP: directory,
      GITHUB_OUTPUT: join(directory, "out"),
      STUB_LATEST: options.latest,
      STUB_INTEGRITY: options.registryIntegrity,
      STUB_BYTES: TARBALL,
    },
  });
  return { status: result.status, output: result.stdout + result.stderr, outputs: existsSync(join(directory, "out")) ? readFileSync(join(directory, "out"), "utf8") : "" };
}

/** The `run` text of the step that asks the registry for its latest version. */
function guardScript(): string {
  const step = (attestJob(parse(text) as Workflow).steps ?? []).find((each) => /dist-tags\.latest/.test(each.run ?? ""));
  assert.ok(step?.run, "no step reads `dist-tags.latest`");
  return step.run;
}

test("the guard step passes a version that is the registry's latest and whose bytes match its integrity", () => {
  const run = runGuardStep({ version: "1.2.3", latest: "1.2.3", registryIntegrity: integrityOf(TARBALL) });
  assert.equal(run.status, 0, run.output);
  assert.match(run.outputs, /sbom-file=a11ign-example-1\.2\.3\.cdx\.json/);
});

test("the guard step refuses a version that is not the registry's latest", () => {
  const run = runGuardStep({ version: "1.2.2", latest: "1.2.3", registryIntegrity: integrityOf(TARBALL) });
  assert.notEqual(run.status, 0);
  assert.match(run.output, /not the registry's latest/);
});

test("the guard step refuses bytes whose sha512 is not the registry's integrity", () => {
  const run = runGuardStep({ version: "1.2.3", latest: "1.2.3", registryIntegrity: integrityOf("other bytes") });
  assert.notEqual(run.status, 0);
  assert.match(run.output, /sha512 mismatch/);
});

test("the guard step refuses a value that is not a version", () => {
  const run = runGuardStep({ version: "1.2.3; rm -rf x", latest: "1.2.3", registryIntegrity: integrityOf(TARBALL) });
  assert.notEqual(run.status, 0);
  assert.match(run.output, /not a version/);
});
