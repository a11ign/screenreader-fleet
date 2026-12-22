/**
 * The control plane keeps no GitHub credential (A11-831): control's fleet-hold check reads the public rows without one.
 * A bootstrap that still asked for one would have a rebuilt control plane mint it again, to expire unnoticed.
 *
 * These RUN step 4 of `bootstrap-control-plane.sh` on a host with no credential, so a request for one is seen however
 * it is worded. Every command that would change the machine is a stand-in, and `PATH` holds nothing else.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "@rstest/core";

const BOOTSTRAP = readFileSync(new URL("./provisioning/bootstrap-control-plane.sh", import.meta.url), "utf8");

/** The tools step 4 only reads or writes the throwaway home with. */
const REAL_TOOLS = ["awk", "cat", "chmod", "grep", "head", "mkdir", "sort"];

// A `gh` that is installed and was never logged in: every command but `--version` exits 4, as the real one does.
const GH = '[ "$1" = --version ] && { echo "gh version 2.0.0"; exit 0; }; exit 4';

type Host = { ghInstalled: boolean; requirements?: boolean };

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

/** Control's checkout and the fleet key step 4 looks for, so it has nothing of its own to warn about. */
function layFiles({ home, control, requirements = true }: { home: string; control: string; requirements?: boolean }): void {
  mkdirSync(join(control, "ansible"), { recursive: true });
  if (requirements) writeFileSync(join(control, "ansible/requirements.yml"), "");
  mkdirSync(join(home, ".ssh"), { recursive: true });
  writeFileSync(join(home, ".ssh/a11y-witness_ed25519"), "");
  writeFileSync(join(home, ".ssh/a11y-witness_ed25519.pub"), "ssh-ed25519 STAND-IN\n");
}

/** Every command step 4 runs. `SUDO` changes nothing: it records the command, and "installs" gh by laying the stand-in. */
function layCommands(root: string, { ghInstalled }: Host): { bin: string; sudoLog: string } {
  const bin = join(root, "bin");
  const sudoLog = join(root, "sudo.log");
  const packagedGh = join(root, "gh");
  mkdirSync(bin);
  writeFileSync(sudoLog, "");
  for (const name of REAL_TOOLS) symlinkSync(realTool(name), join(bin, name));
  standIn(join(bin, "ansible-playbook"), "exit 0");
  standIn(join(bin, "ansible"), 'echo "ansible [core 2.19.0]"');
  standIn(join(bin, "ansible-galaxy"), "exit 0");
  standIn(join(bin, "ssh-keygen"), 'echo "256 SHA256:stand-in comment (ED25519)"');
  standIn(join(bin, "curl"), "exit 0");
  standIn(join(bin, "dpkg"), "echo amd64");
  standIn(ghInstalled ? join(bin, "gh") : packagedGh, GH);
  standIn(join(bin, "record-only"), `echo "$*" >> "${sudoLog}"\ncase "$*" in\n  tee*) cat >/dev/null ;;\n  *"install -y -qq gh") ${realTool("cp")} "${packagedGh}" "${join(bin, "gh")}" ;;\nesac`);
  return { bin, sudoLog };
}

/** Runs step 4 as a control host with Ansible, a complete checkout and a fleet key, and no GitHub credential. */
function runStepFour(host: Host): { output: string; sudo: string } {
  const root = mkdtempSync(join(tmpdir(), "bootstrap-step-4-"));
  try {
    const home = join(root, "home");
    const control = join(root, "control");
    layFiles({ home, control, requirements: host.requirements });
    const { bin, sudoLog } = layCommands(root, host);
    const script = [
      "set -euo pipefail",
      between("step() {", "step 1 "),
      "is_control() { true; }",
      between("step 4 ", "step 5 "),
    ].join("\n");
    const env = { PATH: bin, HOME: home, CONTROL_PATH: control, SUDO: "record-only" };
    const output = execFileSync(realTool("bash"), ["-c", script], { encoding: "utf8", env });
    return { output, sudo: readFileSync(sudoLog, "utf8") };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("with no GitHub credential, the control-plane bootstrap warns of nothing", () => {
  const { output } = runStepFour({ ghInstalled: true });
  assert.match(output, /gh already present/);
  assert.doesNotMatch(output, /WARN/);
});

test("the control-plane bootstrap installs gh where it is missing, and asks for no credential after it", () => {
  const { output, sudo } = runStepFour({ ghInstalled: false });
  assert.match(sudo, /apt-get install -y -qq gh$/m);
  assert.match(output, /gh installed/);
  assert.doesNotMatch(output, /WARN/);
});

test("a control checkout with no requirements.yml stops the bootstrap, rather than finishing without collections", () => {
  assert.throws(() => runStepFour({ ghInstalled: true, requirements: false }), (error: { status: number; stderr: string }) => {
    assert.equal(error.status, 1);
    assert.match(String(error.stderr), /control\/ansible\/requirements\.yml is missing/);
    return true;
  });
});
