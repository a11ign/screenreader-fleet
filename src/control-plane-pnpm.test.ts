/**
 * Every role gets the `pnpm` command (A11-899): control's plays install its layers with it over SSH before the playbook
 * that would enable it can start.
 *
 * These RUN step 2 of `bootstrap-control-plane.sh`. Every command it runs is a stand-in, and `PATH` holds nothing else.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

import { test } from "@rstest/core";

import type { Host, LayCommandsOptions,Run } from "./control-plane-pnpm.test.types.ts";

const BOOTSTRAP = readFileSync(new URL("provisioning/bootstrap-control-plane.sh", import.meta.url), "utf8");

function runStepTwo(host: Host): Run {
  const root = mkdtempSync(join(tmpdir(), "bootstrap-step-2-"));
  try {
    return runStepTwoIn(root, host);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function runStepTwoIn(root: string, { role, prefix = "record-prefix", hasCorepack = true }: Host): Run {
  const bin = layCommands(root, { hasCorepack });
  const logs = { elevated: join(root, "elevated.log"), corepack: join(root, "corepack.log") };
  for (const log of Object.values(logs)) writeFileSync(log, "");
  const script = ["set -euo pipefail", between("is_control() {", "step 1 "), between("step 2 ", "step 3 ")].join("\n");
  const environment = { PATH: bin, HOME: root, ROLE: role, SUDO: prefix, SUDO_E: "" };
  const { status, stderr } = spawnSync(realTool("bash"), ["-c", script], { encoding: "utf8", env: environment });
  return { status, stderr, elevated: lines(logs.elevated), corepackRuns: lines(logs.corepack) };
}

function realTool(name: string): string {
  const found = (process.env.PATH ?? "").split(delimiter).map((directory) => join(directory, name)).find((path) => existsSync(path));
  assert.ok(found, `${name} is not on PATH`);
  return found;
}

/**
 * Node 24 and git are already there, so step 2 installs neither. `record-prefix` stands in for the `SUDO` command.
 *
 * @param root the throwaway directory
 * @param options what the host has
 * @param options.hasCorepack whether `corepack` is on it
 */
function layCommands(root: string, { hasCorepack }: LayCommandsOptions): string {
  const bin = join(root, "bin");
  mkdirSync(bin);
  symlinkSync(realTool("awk"), join(bin, "awk"));
  standIn(join(bin, "node"), '[ "$1" = --version ] && echo v24.0.0; exit 0');
  standIn(join(bin, "git"), 'echo "git version 2.39.0"');
  if (hasCorepack) standIn(join(bin, "corepack"), `echo "$*" >> "${join(root, "corepack.log")}"`);
  standIn(join(bin, "record-prefix"), `echo "$*" >> "${join(root, "elevated.log")}"\n"$@"`);
  return bin;
}

function standIn(path: string, body: string): void {
  writeFileSync(path, `#!${realTool("bash")}\n${body}\n`, { mode: 0o755 });
}

function lines(path: string): string[] {
  return readFileSync(path, "utf8").split("\n").filter(Boolean);
}

function between(start: string, end: string): string {
  const from = BOOTSTRAP.indexOf(start);
  const to = BOOTSTRAP.indexOf(end);
  assert.ok(from !== -1 && to > from, `the script no longer has "${start}" before "${end}"`);
  return BOOTSTRAP.slice(from, to);
}

for (const role of ["control", "lab", "both"] as const) {
  test(`the ${role} role gets the pnpm command, enabled once with the script's root prefix`, () => {
    const run = runStepTwo({ role });
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(run.elevated, ["corepack enable pnpm"]);
    assert.deepEqual(run.corepackRuns, ["enable pnpm"]);
  });
}

test("as root, with no prefix, the pnpm command is enabled too", () => {
  const run = runStepTwo({ role: "control", prefix: "" });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(run.elevated, []);
  assert.deepEqual(run.corepackRuns, ["enable pnpm"]);
});

test("a control host with no corepack is refused, told why, and nothing is enabled", () => {
  const run = runStepTwo({ role: "control", hasCorepack: false });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /has no corepack on PATH/);
  assert.match(run.stderr, /installs Node 24/);
  assert.deepEqual(run.elevated, []);
});

test("the script enables corepack in one place only", () => {
  const enabling = BOOTSTRAP.split("\n").filter((line) => !line.trimStart().startsWith("#") && line.includes("corepack enable"));
  assert.equal(enabling.length, 1, enabling.join("\n"));
});
