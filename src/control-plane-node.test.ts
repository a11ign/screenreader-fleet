/**
 * The control-plane bootstrap leaves a host with a Node that has `corepack` (A11-898): control's plays call it on a
 * control host and the lab installs its dependencies through it. NodeSource's `setup_lts.x` moved to Node 26, whose
 * package ships none.
 *
 * These RUN step 2 of `bootstrap-control-plane.sh` with stand-ins for everything that reaches the network or apt, and
 * `PATH` holds nothing else. The stand-in `apt-get` installs the major that the fetched NodeSource script configured.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "@rstest/core";

const BOOTSTRAP = readFileSync(new URL("./provisioning/bootstrap-control-plane.sh", import.meta.url), "utf8");

/** The tools the stand-ins themselves are written with. */
const REAL_TOOLS = ["cat", "chmod", "cp"];

/** What `setup_lts.x` installed when this was written. */
const LTS_MAJOR = 26;
const LAST_MAJOR_WITH_COREPACK = 24;

type Node = { major: number; corepack: boolean };
type Host = { node?: Node; role?: "control" | "lab" | "both"; nodeIn?: "bin" | "ahead" | "behind" };
type Run = { status: number | null; output: string; apt: string; major: string; corepack: boolean };

function between(start: string, end: string): string {
  const from = BOOTSTRAP.indexOf(start);
  const to = BOOTSTRAP.indexOf(end);
  assert.ok(from >= 0 && to > from, `the script no longer has "${start}" before "${end}"`);
  return BOOTSTRAP.slice(from, to);
}

function standIn(path: string, body: string): void {
  writeFileSync(path, `#!/bin/bash\n${body}\n`, { mode: 0o755 });
}

function realTool(name: string): string {
  const found = (process.env.PATH ?? "").split(delimiter).map((dir) => join(dir, name)).find((path) => existsSync(path));
  assert.ok(found, `${name} is not on PATH`);
  return found;
}

/** A `node` of one major. The script asks it for its version, and whether that is at least 20. */
function layNode(dir: string, { major, corepack }: Node): void {
  standIn(join(dir, "node"), `[ "$1" = --version ] && { echo "v${major}.0.0"; exit 0; }; exit ${major >= 20 ? 0 : 1}`);
  if (corepack) standIn(join(dir, "corepack"), "exit 0");
}

/** `curl` passes the URL it was asked for on to `bash`, which records the major that URL configures. */
function layNetwork(bin: string, configured: string): void {
  standIn(join(bin, "curl"), 'echo "${@: -1}"');
  standIn(join(bin, "bash"), [
    "read -r url",
    'major="${url##*/setup_}"; major="${major%.x}"',
    `[ "$major" = lts ] && major=${LTS_MAJOR}`,
    `echo "$major" > "${configured}"`,
  ].join("\n"));
}

/** `apt-get install nodejs` lays the node of the configured major from `packages`, as the package of that major would. */
function layApt({ bin, root, aptLog }: { bin: string; root: string; aptLog: string }): string {
  const configured = join(root, "configured-major");
  for (const major of [LAST_MAJOR_WITH_COREPACK, LTS_MAJOR]) {
    const packaged = join(root, "packages", String(major));
    mkdirSync(packaged, { recursive: true });
    layNode(packaged, { major, corepack: major <= LAST_MAJOR_WITH_COREPACK });
  }
  standIn(join(bin, "apt-get"), [
    `echo "$*" >> "${aptLog}"`,
    `case "$*" in *nodejs*) cp "${join(root, "packages")}/$(cat "${configured}")"/* "${bin}/" ;; esac`,
  ].join("\n"));
  return configured;
}

type Layout = { path: string[]; aptLog: string };

/** A host with `git`, and `node` where apt installs (`bin`), or in a directory ahead of or behind that on PATH. */
function layHost(root: string, { node, nodeIn = "bin" }: Host): Layout {
  const bin = join(root, "bin");
  // apt writes to neither: a Node unpacked into /usr/local is ahead of /usr/bin, and a snap's is behind it.
  const ahead = join(root, "ahead");
  const behind = join(root, "behind");
  const aptLog = join(root, "apt.log");
  mkdirSync(bin);
  mkdirSync(ahead);
  mkdirSync(behind);
  writeFileSync(aptLog, "");
  for (const name of REAL_TOOLS) symlinkSync(realTool(name), join(bin, name));
  standIn(join(bin, "git"), 'echo "git version 2.0.0"');
  standIn(join(bin, "awk"), "echo 2.0.0");
  if (node) layNode({ bin, ahead, behind }[nodeIn], node);
  layNetwork(bin, layApt({ bin, root, aptLog }));
  return { path: [ahead, bin, behind], aptLog };
}

/** Runs step 2 as root, then asks the `node` left on PATH for its version. */
function runStepTwo(host: Host): Run {
  const root = mkdtempSync(join(tmpdir(), "bootstrap-step-2-"));
  try {
    const { path, aptLog } = layHost(root, host);
    const script = [
      "set -euo pipefail",
      `ROLE=${host.role ?? "control"}; SUDO=""; SUDO_E=""`,
      between("is_control() {", "step 1 "),
      between("step 2 ", "step 3 "),
      'echo "left with $(node --version)"',
    ].join("\n");
    const run = spawnSync(realTool("bash"), ["-c", script], { encoding: "utf8", env: { PATH: path.join(delimiter) } });
    const output = run.stdout + run.stderr;
    return {
      status: run.status,
      output,
      apt: readFileSync(aptLog, "utf8"),
      major: /left with v(\d+)/.exec(output)?.[1] ?? "",
      corepack: path.some((dir) => existsSync(join(dir, "corepack"))),
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const INSTALLS_NODE = /^install .*\bnodejs$/m;

for (const role of ["control", "lab", "both"] as const) {
  test(`a ${role} host with no Node gets Node 24, which has corepack`, () => {
    const run = runStepTwo({ role });
    assert.equal(run.status, 0, run.output);
    assert.equal(run.major, "24");
    assert.ok(run.corepack);
  });
}

test("a Node 24 already there is kept", () => {
  const run = runStepTwo({ node: { major: 24, corepack: true } });
  assert.equal(run.status, 0, run.output);
  assert.equal(run.major, "24");
  assert.doesNotMatch(run.apt, INSTALLS_NODE);
});

for (const role of ["control", "lab"] as const) {
  test(`a ${role} host whose Node has no corepack is refused with the version and a remedy, and keeps that Node`, () => {
    const run = runStepTwo({ role, node: { major: 26, corepack: false } });
    assert.notEqual(run.status, 0, run.output);
    assert.match(run.output, /v26\.0\.0/);
    assert.match(run.output, /apt-get remove nodejs/);
    assert.match(run.output, /run this script again, which installs Node 24/);
    assert.match(run.output, /install corepack from its own distribution/);
    assert.doesNotMatch(run.apt, INSTALLS_NODE);
  });
}

test("a Node 26 with corepack installed beside it is kept", () => {
  const run = runStepTwo({ node: { major: 26, corepack: true } });
  assert.equal(run.status, 0, run.output);
  assert.equal(run.major, "26");
  assert.doesNotMatch(run.apt, INSTALLS_NODE);
});

test("a Node older than 20 is replaced by 24", () => {
  const run = runStepTwo({ node: { major: 18, corepack: true } });
  assert.equal(run.status, 0, run.output);
  assert.equal(run.major, "24");
});

test("an old Node that still shadows the installed 24 is refused, not reported as installed", () => {
  const run = runStepTwo({ node: { major: 18, corepack: false }, nodeIn: "ahead" });
  assert.notEqual(run.status, 0, run.output);
  assert.doesNotMatch(run.output, /node installed/);
  assert.match(run.output, /v18\.0\.0 at .*\/ahead\/node/);
});

test("an old Node behind the installed 24 on PATH does not stop the run", () => {
  const run = runStepTwo({ node: { major: 18, corepack: false }, nodeIn: "behind" });
  assert.equal(run.status, 0, run.output);
  assert.equal(run.major, "24");
});
