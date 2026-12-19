import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parse } from "yaml";

// THE ONE-OFF SBOM BACKFILL (A11-725) IS READ AS YAML. It holds `id-token: write` and `attestations: write` and is dispatched by hand, so what
// keeps it from signing the wrong thing or publishing is checked here: main only, the registry's latest only, the registry's integrity, the
// toolchain's own attest action at its pin, and no publish.

type Step = { uses?: string; run?: string; if?: string; with?: Record<string, string> };
type Workflow = {
  on?: Record<string, unknown>;
  permissions?: Record<string, string>;
  jobs?: Record<string, { if?: string; environment?: unknown; permissions?: Record<string, string>; steps?: Step[] }>;
};

const ATTEST_SBOM = "actions/attest-sbom@c604332985a26aa8cf1bdc465b92731239ec6b9e";

const PROPERTIES: { name: string; holds: (w: Workflow) => boolean }[] = [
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
    holds: (w) => !JSON.stringify(w).match(/npm publish|changeset publish|git push|gh release create/) && !w.jobs?.attest?.environment,
  },
];

export function refusals(text: string): string[] {
  const w = parse(text) as Workflow;
  return PROPERTIES.filter((p) => !p.holds(w)).map((p) => p.name);
}

const text = readFileSync(new URL("../.github/workflows/attest-latest-sbom.yml", import.meta.url), "utf8");

test("attest-latest-sbom.yml breaks none of the properties", () => {
  assert.deepEqual(refusals(text), []);
});

const mutate = (edit: (w: Workflow) => void): string[] => {
  const w = parse(text) as Workflow;
  edit(w);
  return refusals(JSON.stringify(w));
};

test("each property is live: a mutation that breaks one names it", () => {
  assert.deepEqual(mutate((w) => void (w.on = { push: {} })), ["runs only by workflow_dispatch"]);
  assert.deepEqual(mutate((w) => void delete w.jobs!.attest.if), ["the job refuses any ref but main"]);
  assert.deepEqual(mutate((w) => void delete w.jobs!.attest.permissions!.attestations), [
    "the job holds id-token and attestations: write, and the file's default is contents: read",
  ]);
  assert.deepEqual(mutate((w) => void (w.jobs!.attest.steps![3].uses = "actions/attest-sbom@v4")), ["attests with the toolchain's pinned attest-sbom action"]);
  assert.deepEqual(mutate((w) => void (w.jobs!.attest.steps![0].run = w.jobs!.attest.steps![0].run!.replace("dist-tags.latest", "version"))), [
    "refuses a version that is not the registry's latest",
  ]);
  assert.deepEqual(mutate((w) => void (w.jobs!.attest.steps![0].run = w.jobs!.attest.steps![0].run!.replace("sha512 mismatch", "ok"))), [
    "checks the downloaded sha512 against the registry's integrity",
  ]);
  assert.deepEqual(mutate((w) => void (w.jobs!.attest.environment = "npm-publish")), ["publishes nothing"]);
});
