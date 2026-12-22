/**
 * The control-plane bootstrap reads control from `a11ign/control`, not from the core, which no longer holds it (A11-859).
 *
 * These RUN step 3 of `bootstrap-control-plane.sh` with real `git` against local repositories that stand in for GitHub,
 * and then ask what is on disk.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, test } from "@rstest/core";
import { sandboxGitEnv } from "./git-safe-env.ts";

const BOOTSTRAP = readFileSync(new URL("./provisioning/bootstrap-control-plane.sh", import.meta.url), "utf8");

const ORIGIN = "https://fixtures.test/";
const LAID = ["packages/nvda-worker", "packages/worker-fleet", "packages/lab", "packages/control"];

type Pins = {
  layers: Record<string, { version: string; path: string; remote: string }>;
  lab: { tag: string; path: string; remote: string; lays: string[] };
};
type World = { root: string; remotes: string; control: string; repo: string; volume: string; env: Record<string, string | undefined> };
type Run = { status: number; output: string };

const worlds: string[] = [];
afterEach(() => {
  for (const root of worlds.splice(0)) rmSync(root, { recursive: true, force: true });
});

function between(start: string, end: string): string {
  const from = BOOTSTRAP.indexOf(start);
  const to = BOOTSTRAP.indexOf(end, from);
  assert.ok(from >= 0 && to > from, `the script no longer has "${start}" before "${end}"`);
  return BOOTSTRAP.slice(from, to);
}

function write(root: string, files: Record<string, string>): void {
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), body);
  }
}

function git(world: World, cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", env: world.env }).trim();
}

/** Commits `files` to the repository standing in for `<name>.git`, making it first, and tags the commit when asked. */
function publish(world: World, name: string, files: Record<string, string>, tag?: string): void {
  const dir = join(world.remotes, `${name}.git`);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
    git(world, dir, "init", "--quiet", "--initial-branch=main");
  }
  write(dir, files);
  git(world, dir, "add", "-A");
  git(world, dir, "commit", "--quiet", "-m", "fixture");
  if (tag) git(world, dir, "tag", tag);
}

function pins(): Pins {
  const remote = (name: string) => `${ORIGIN}${name}.git`;
  return {
    layers: {
      "nvda-worker": { version: "1.0.0", path: "packages/nvda-worker", remote: remote("worker") },
      "screenreader-fleet": { version: "2.0.0", path: "packages/worker-fleet", remote: remote("fleet") },
    },
    lab: { tag: "v3.0.0", path: "packages/lab", remote: remote("lab"), lays: ["src", "scripts", "rule-ownership.json"] },
  };
}

function publishPins(world: World, declared: Pins): void {
  publish(world, "control", { "deploy-pins.json": JSON.stringify(declared) });
}

/** GitHub as the script sees it: the core, control and the three layers, each with a `package.json` as the real ones have. */
function makeWorld(): World {
  const root = mkdtempSync(join(tmpdir(), "bootstrap-step-3-"));
  worlds.push(root);
  const remotes = join(root, "remotes");
  const env = sandboxGitEnv({
    HOME: join(root, "home"),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid",
    GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid",
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: `url.file://${remotes}/.insteadOf`,
    GIT_CONFIG_VALUE_0: ORIGIN,
  });
  const world = { root, remotes, env, control: join(root, "home/control"), repo: join(root, "home/a11y-witness"), volume: join(root, "volume") };
  mkdirSync(join(root, "home"), { recursive: true });
  publish(world, "core", { "package.json": "{}", ".gitignore": "runs\n", "packages/cli/package.json": "{}" });
  publish(world, "control", {
    "package.json": "{}", "src/a.ts": "", "ansible/requirements.yml": "", "layers.json": "{}",
  });
  publishPins(world, pins());
  publish(world, "worker", { "package.json": "{}", "src/server.ts": "worker 1" }, "v1.0.0");
  publish(world, "fleet", { "package.json": "{}", "src/index.ts": "fleet 2" }, "v2.0.0");
  publish(world, "lab", { "package.json": "{}", "src/a.ts": "lab 3", "scripts/b.ts": "", "rule-ownership.json": "{}" }, "v3.0.0");
  return world;
}

/** Runs the script's own step 3 for a role. The corpus volume's fixed path is pointed into the throwaway root. */
function bootstrap(world: World, role: "control" | "lab" | "both", standIns = ""): Run {
  const script = [
    "set -euo pipefail",
    standIns,
    between('REPO_URL="${A11Y_REPO_URL', "\n\n"),
    between('ROLE="${A11Y_ROLE', "step() {"),
    between("step() {", "step 1 "),
    between("step 3 ", "if is_lab; then\n  # #2890").replaceAll("/srv/a11y-runs", world.volume),
  ].join("\n");
  const env = { ...world.env, A11Y_ROLE: role, A11Y_REPO_URL: `${ORIGIN}core.git`, A11Y_CONTROL_REPO_URL: `${ORIGIN}control.git` };
  try {
    return { status: 0, output: execFileSync("bash", ["-c", `{ ${script}\n} 2>&1`], { encoding: "utf8", env }) };
  } catch (error) {
    const failed = error as { status: number; stdout: string };
    return { status: failed.status, output: failed.stdout };
  }
}

function succeed(world: World, role: "control" | "lab" | "both" = "lab"): string {
  const run = bootstrap(world, role);
  assert.equal(run.status, 0, run.output);
  return run.output;
}

const read = (world: World, path: string) => readFileSync(join(world.repo, path), "utf8");

test("the control role clones control, and no core", () => {
  const world = makeWorld();
  succeed(world, "control");
  assert.ok(existsSync(join(world.control, ".git")));
  assert.ok(!existsSync(world.repo));
});

for (const role of ["lab", "both"] as const) {
  test(`the ${role} role lays the four packages at their refs, and leaves the core's checkout clean`, () => {
    const world = makeWorld();
    succeed(world, role);
    assert.ok(existsSync(join(world.control, ".git")));
    const refs = LAID.map((path) => read(world, `${path}/.layer-ref`).trim());
    assert.deepEqual(refs, ["v1.0.0", "v2.0.0", "v3.0.0", git(world, world.control, "rev-parse", "HEAD")]);
    for (const path of LAID) {
      for (const absent of [".git", "package.json"]) assert.ok(!existsSync(join(world.repo, path, absent)), `${path}/${absent}`);
    }
    assert.equal(read(world, "packages/nvda-worker/src/server.ts"), "worker 1");
    assert.equal(read(world, "packages/lab/rule-ownership.json"), "{}");
    assert.ok(existsSync(join(world.repo, "packages/control/ansible/requirements.yml")));
    assert.ok(existsSync(join(world.repo, "packages/control/layers.json")));
    assert.equal(git(world, world.repo, "status", "--porcelain", "--untracked-files=all"), "");
  });
}

test("a second run lays nothing again", () => {
  const world = makeWorld();
  succeed(world);
  const marker = join(world.repo, "packages/nvda-worker/src/untouched");
  writeFileSync(marker, "");
  const again = succeed(world);
  assert.doesNotMatch(again, /OK {4}laid /);
  assert.ok(existsSync(marker));
});

test("a re-run over a core checkout a lab job left detached leaves it where it is, and finishes", () => {
  const world = makeWorld();
  succeed(world);
  git(world, world.repo, "checkout", "--quiet", "--detach");
  const head = git(world, world.repo, "rev-parse", "HEAD");
  publish(world, "core", { "newer.txt": "" });
  assert.match(succeed(world), /left on its detached commit/);
  assert.equal(git(world, world.repo, "rev-parse", "HEAD"), head);
});

test("a second run restores a lost exclude entry, so the core's checkout stays clean", () => {
  const world = makeWorld();
  succeed(world);
  rmSync(join(world.repo, ".git/info/exclude"));
  succeed(world);
  assert.equal(git(world, world.repo, "status", "--porcelain", "--untracked-files=all"), "");
});

test("a moved pin replaces the laid tree", () => {
  const world = makeWorld();
  succeed(world);
  const marker = join(world.repo, "packages/nvda-worker/src/untouched");
  writeFileSync(marker, "");
  publish(world, "worker", { "src/server.ts": "worker 1.1" }, "v1.1.0");
  const moved = pins();
  moved.layers["nvda-worker"].version = "1.1.0";
  publishPins(world, moved);
  succeed(world);
  assert.equal(read(world, "packages/nvda-worker/.layer-ref").trim(), "v1.1.0");
  assert.equal(read(world, "packages/nvda-worker/src/server.ts"), "worker 1.1");
  assert.ok(!existsSync(marker));
});

test("a laid directory has the permissions of any other directory, so other users can read it", () => {
  const world = makeWorld();
  succeed(world);
  const mode = (path: string) => statSync(join(world.repo, path)).mode & 0o777;
  for (const path of LAID) assert.equal(mode(path), mode("packages"), path);
});

test("a removal cut short while a pin moves does not leave a tree the next run refuses", () => {
  const world = makeWorld();
  succeed(world);
  publish(world, "worker", { "src/server.ts": "worker 1.1" }, "v1.1.0");
  const moved = pins();
  moved.layers["nvda-worker"].version = "1.1.0";
  publishPins(world, moved);
  // An `rm` of a laid tree that gets as far as its marker and dies.
  bootstrap(world, "lab", 'rm() { case "${!#}" in */packages/*) command rm -f "${!#}/.layer-ref"; exit 130 ;; *) command rm "$@" ;; esac; }');
  succeed(world);
  assert.equal(read(world, "packages/nvda-worker/src/server.ts"), "worker 1.1");
});

test("a laid tree missing a part is laid again", () => {
  const world = makeWorld();
  succeed(world);
  rmSync(join(world.repo, "packages/lab/scripts"), { recursive: true });
  succeed(world);
  assert.ok(existsSync(join(world.repo, "packages/lab/scripts/b.ts")));
});

test("a release without a part the pins name is refused, and the laid tree stays", () => {
  const world = makeWorld();
  succeed(world);
  publish(world, "lab", { "src/a.ts": "lab 3.1" }, "v3.1.0");
  const moved = pins();
  moved.lab.tag = "v3.1.0";
  moved.lab.lays.push("baselines");
  publishPins(world, moved);
  const run = bootstrap(world, "lab");
  assert.notEqual(run.status, 0);
  assert.match(run.output, /has no baselines/);
  assert.equal(read(world, "packages/lab/src/a.ts"), "lab 3");
});

const REFUSALS = [
  { what: "a clone", path: "packages/nvda-worker", file: "packages/nvda-worker/.git/HEAD" },
  { what: "files this script did not lay", path: "packages/worker-fleet", file: "packages/worker-fleet/mine.txt" },
  { what: "an operator's inventory", path: "packages/control", file: "packages/control/ansible/inventory.yml", laid: true },
  { what: "an operator's local variables", path: "packages/control", file: "packages/control/ansible/hosts.local.yml", laid: true },
];
for (const { what, path, file, laid } of REFUSALS) {
  test(`a path holding ${what} is refused by name and left there`, () => {
    const world = makeWorld();
    succeed(world);
    if (!laid) rmSync(join(world.repo, path), { recursive: true });
    write(world.repo, { [file]: "mine" });
    const run = bootstrap(world, "lab");
    assert.notEqual(run.status, 0);
    assert.ok(run.output.includes(`${join(world.repo, path)} holds`), run.output);
    assert.equal(read(world, file), "mine");
  });
}

test("an inventory kept in control's own checkout is not copied into the laid tree", () => {
  const world = makeWorld();
  succeed(world, "control");
  write(world.control, { "ansible/inventory.yml": "mine" });
  succeed(world, "both");
  assert.ok(!existsSync(join(world.repo, "packages/control/ansible/inventory.yml")));
});

const BAD_PINS: { what: string; says: RegExp; corrupt: (declared: Pins) => void }[] = [
  { what: "a path out of the checkout", says: /not a plain relative path/, corrupt: (p) => { p.lab.path = "packages/../.."; } },
  { what: "an absolute path", says: /not a plain relative path/, corrupt: (p) => { p.lab.path = "/tmp/lab"; } },
  { what: "a remote that is not https", says: /not an https \.git URL/, corrupt: (p) => { p.lab.remote = "git@example.invalid:lab.git"; } },
  { what: "a branch for a version", says: /is not v<x\.y\.z>/, corrupt: (p) => { p.layers["nvda-worker"].version = "main"; } },
  { what: "a branch for the lab's tag", says: /is not v<x\.y\.z>/, corrupt: (p) => { p.lab.tag = "main"; } },
  { what: "a part that is a path", says: /are not plain names/, corrupt: (p) => { p.lab.lays = ["../src"]; } },
];
for (const bad of BAD_PINS) {
  test(`pins with ${bad.what} are refused before the core or a layer is cloned`, () => {
    const world = makeWorld();
    const declared = pins();
    bad.corrupt(declared);
    publishPins(world, declared);
    const run = bootstrap(world, "lab");
    assert.notEqual(run.status, 0);
    assert.match(run.output, bad.says);
    assert.ok(!existsSync(world.repo));
  });
}

test("runs is linked to the corpus volume when there is one", () => {
  const world = makeWorld();
  mkdirSync(world.volume);
  succeed(world);
  assert.equal(readlinkSync(join(world.repo, "runs")), world.volume);
  assert.equal(git(world, world.repo, "status", "--porcelain"), "");
});

test("no runs is made without a corpus volume", () => {
  const world = makeWorld();
  succeed(world);
  assert.ok(!existsSync(join(world.repo, "runs")));
});

test("a runs that is already there is left alone", () => {
  const world = makeWorld();
  succeed(world);
  write(world.repo, { "runs/kept": "mine" });
  mkdirSync(world.volume);
  succeed(world);
  assert.ok(!lstatSync(join(world.repo, "runs")).isSymbolicLink());
  assert.equal(read(world, "runs/kept"), "mine");
});

test("nothing the script runs reads control out of the core", () => {
  const code = BOOTSTRAP.split("\n").filter((line) => !line.trimStart().startsWith("#")).join("\n");
  assert.doesNotMatch(code, /packages\/control\/ansible/);
  assert.doesNotMatch(code, /\$REPO_PATH\/[^"']*layers\.json/);
});
