/**
 * THE BOOTSTRAP MUST STOP THE EDGE UPDATER BEFORE IT INSTALLS, AND COMPLETE WHAT THE INSTALLER LEAVES UNDONE.
 *
 * `bootstrap-windows-worker.ps1` carries a port of the Ansible role's Edge pin, because a pin that arrives
 * after the box has updated itself is not a pin -- which is what happened to a11y-worker-7 on 2026-09-04.
 * Nothing in first boot mentioned Edge; the box came up with a network, Edge updated itself to 152 while
 * `npm install` was still running, and the role then refused correctly: Chromium will not install over a
 * newer build. One box reimaged.
 *
 * These tests read only the bootstrap, so they live with it. It holds NO version of its own (A11-205): Edge and
 * Node come from control's pins manifest, `deploy-pins.json`, which `serve-bootstrap.sh` serves beside it, so there
 * is nothing here for the role's `defaults/main.yml` to be held equal to.
 *
 * They assert on the SCRIPT'S TEXT because there is no Windows host here to run a first boot on.
 *
 * Why the script is held to each of these:
 * - The updater: order, because a live updater finishes the update it had started, in the window between installing and believing
 *   it; prefix, because a fresh guest carried a third task, `MicrosoftEdgeUpdateBrowserReplacementTask`, that an enumerated list
 *   could not see. The order is anchored on the Edge install, not on `msiexec`: Node is installed with msiexec too, and the first
 *   version measured that one and reported the order backwards.
 * - The rename: a Chromium install stages `new_msedge.exe` and leaves the running `msedge.exe` alone; the updater renames later,
 *   and it has just been disabled. Measured on a11y-worker-3: the install reported success and a reboot did not finish it.
 * - The rollback: this once asserted the opposite, on the refuted claim that Edge cannot be uninstalled. `ALLOWDOWNGRADE=1` is
 *   Microsoft's supported enterprise rollback. `browserVersion` is first in `fleet-consistency`'s MUST_MATCH, so a box that loses
 *   the first-boot race (consumer Edge self-updates during `npm install`) could never join the fleet, and the pin cannot always be
 *   followed forward: one box came up at 152.0.4191.66, which the enterprise channel does not publish. A bare
 *   /ALLOWDOWNGRADE=1/ assertion was mutation-checked and still passed, matching the comment, so the code construct is matched.
 *   The flag must be conditional, or a first install and a rollback are the same command and nothing can report which happened.
 *   The refuted claim must not come back: it sent an operator to reimage a machine that one flag fixes.
 * - No versions of its own: the literals are matched on CODE LINES only, because a comment may name the history and is not a pin.
 *   The hash is per architecture and only the running one's is asked for.
 * - `Get-Pin`: with no manifest the overrides alone are enough, which is how a box with no control repo is bootstrapped; with
 *   neither it must stop, never fall back to a version of its own.
 * - Asked before installing: Edge's pins used to be read at Step 5, so a missing Edge override failed an hour in.
 * - The served manifest: an upgrade run edits it, and a snapshot taken at start would hand the next box the version the fleet
 *   just left. The old call, `<key> <port>`, is told the port moved, not that the port is "not a manifest".
 */
import assert from "node:assert/strict";
import { type ChildProcessByStdio, spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import type { WithPort } from "./edge-pin-parity.test.types.ts";

const BOOTSTRAP_URL = new URL("provisioning/bootstrap-windows-worker.ps1", import.meta.url);
const BOOTSTRAP = readFileSync(BOOTSTRAP_URL, "utf8");
const SERVE = fileURLToPath(new URL("provisioning/bare-metal/serve-bootstrap.sh", import.meta.url));
const UNATTEND = readFileSync(new URL("provisioning/bare-metal/autounattend.xml", import.meta.url), "utf8");

test("the bootstrap stops the updater BEFORE installing, and by PREFIX", () => {
  assert.match(BOOTSTRAP, /MicrosoftEdgeUpdate\*/,
    "the bootstrap enumerates updater tasks by NAME; it must match the prefix, or it cannot see a task "
    + "nobody listed — which is the one that replaced the browser");
  const disableAt = BOOTSTRAP.search(/Disable-ScheduledTask/);
  const installAt = BOOTSTRAP.search(/'install pinned Edge'/);
  assert.ok(disableAt > 0 && installAt > 0, "the bootstrap no longer disables the updater or installs Edge");
  assert.ok(disableAt < installAt,
    "the bootstrap installs Edge BEFORE disabling the updater. That leaves a live updater to finish the "
    + "update it had already begun — the drift the pin exists to prevent, arriving in the gap.");
  assert.match(BOOTSTRAP, /Stop-ScheduledTask[\s\S]{0,400}Disable-ScheduledTask/,
    "`Disable-ScheduledTask` stops a task STARTING again; it does not terminate one already RUNNING. Stop "
    + "before disable, or a running updater is marked disabled and carries on.");
});

test("the bootstrap completes the RENAME, which the installer does not", () => {
  assert.match(BOOTSTRAP, /--rename-chrome-exe/,
    "without the rename the install reports success and leaves the OLD build in place, which is the "
    + "failure that looks most like the pin working");
});

test("it ROLLS BACK a box already newer than the pin, rather than stranding it", () => {
  assert.match(BOOTSTRAP, /\$rollingBack\s*=\s*\$have -ne '\(absent\)' -and \[version\]\$have -gt \[version\]\$EdgeVersion/,
    "the bootstrap no longer detects an Edge newer than the pin by comparing VERSIONS. A string compare "
    + "would read 152.0.4191.9 as newer than 152.0.4191.62.");

  assert.match(BOOTSTRAP, /if \(\$rollingBack\) \{ \$msiArgs \+= 'ALLOWDOWNGRADE=1' \}/,
    "ALLOWDOWNGRADE is not gated on actually rolling back, so a first install and a rollback are "
    + "indistinguishable in the log.");

  assert.doesNotMatch(BOOTSTRAP, /will not let Edge be uninstalled/,
    "the bootstrap has regained the claim that a newer Edge cannot be brought back. It can: "
    + "ALLOWDOWNGRADE=1, which this script now uses.");
  assert.doesNotMatch(BOOTSTRAP, /REIMAGE this box/,
    "the bootstrap tells the operator to reimage a box that a supported rollback repairs in place.");
});

const MANIFEST = {
  edge: { version: "156.0.4314.42", msiUrl: "https://example.test/MicrosoftEdgeEnterpriseX64.msi", msiSha256: "a".repeat(64) },
  node: { version: "v24.20.0", sha256: { x64: "b".repeat(64), arm64: "c".repeat(64) } },
};

test("the bootstrap holds no Edge or Node version, URL or hash: it reads every one from the manifest", () => {
  const code = BOOTSTRAP.split("\n").filter((line) => !/^\s*#/.test(line)).join("\n");
  assert.doesNotMatch(code, /\b\d{3}\.0\.\d{4}\.\d+\b/, "an Edge build literal is back in the bootstrap");
  assert.doesNotMatch(code, /\bv\d+\.\d+\.\d+\b/, "a Node version literal is back in the bootstrap");
  assert.doesNotMatch(code, /\b[0-9a-f]{64}\b/i, "a SHA-256 literal is back in the bootstrap");
  assert.doesNotMatch(code, /delivery\.mp\.microsoft\.com/, "the Edge MSI URL literal is back in the bootstrap");
  for (const [variable, override, key] of [
    ["EdgeVersion", "A11Y_EDGE_VERSION", "edge.version"], ["EdgeMsiUrl", "A11Y_EDGE_MSI_URL", "edge.msiUrl"],
    ["EdgeMsiSha", "A11Y_EDGE_MSI_SHA256", "edge.msiSha256"], ["NodeVersion", "A11Y_NODE_VERSION", "node.version"],
  ]) {
    assert.match(BOOTSTRAP, new RegExp(String.raw`^\$${variable}\s*=\s*Get-Pin '${override}' \$pins\.${key.replace(".", "\\.")}\b`, "m"), `${variable} is not read from ${key}`);
  }
  assert.match(BOOTSTRAP, /\$NodeSha = @\{ \$nodeArch = Get-Pin "A11Y_NODE_SHA256_\$\(\$nodeArch\.ToUpper\(\)\)" \$pins\.node\.sha256\.\$nodeArch /);
  assert.match(BOOTSTRAP, /\$PinsFile = if \(\$env:A11Y_PINS_FILE\) \{ \$env:A11Y_PINS_FILE \} else \{ 'C:\\a11y\\deploy-pins\.json' \}/,
    "the manifest is read from C:\\a11y\\deploy-pins.json, where autounattend.xml puts it");
});

const HAVE_PWSH = spawnSync("pwsh", ["-NoProfile", "-Command", "1"]).status === 0;

test("Get-Pin: the manifest's value, an A11Y_* override wins, and neither is a refusal that names what to give it", { skip: !HAVE_PWSH && "no pwsh on this host" }, () => {
  const fromManifest = readPins(MANIFEST, {});
  assert.equal(fromManifest.status, 0, fromManifest.out);
  assert.equal(fromManifest.out.trim(), `156.0.4314.42 ${"b".repeat(64)}`);
  assert.equal(readPins(MANIFEST, { A11Y_EDGE_VERSION: "157.0.1.1" }).out.trim(), `157.0.1.1 ${"b".repeat(64)}`);
  const overrides = { A11Y_NODE_VERSION: "v24.20.0", A11Y_EDGE_VERSION: "156.0.4314.42", A11Y_EDGE_MSI_URL: "https://example.test/e.msi", A11Y_EDGE_MSI_SHA256: "a".repeat(64), A11Y_NODE_SHA256_X64: "b".repeat(64) };
  assert.equal(readPins(null, overrides).out.trim(), `156.0.4314.42 ${"b".repeat(64)}`);
  for (const manifest of [null, { edge: {}, node: {} }]) assertRefusesWithoutPins(manifest);
});

/** A bootstrap reading `manifest`, which pins nothing, must stop and name what to give it. */
function assertRefusesWithoutPins(manifest: unknown) {
  const refused = readPins(manifest, {});
  assert.notEqual(refused.status, 0, "a bootstrap with no pin for Edge carried on");
  assert.match(refused.out, /no pinned Node version: set A11Y_NODE_VERSION, or put the fleet's pins manifest at /);
}

/**
 * Run the bootstrap's own pin-reading lines (from `$PinsFile =` to the Node comment) against a manifest and `environment`, then the Node hash line for the
 * architecture `nodeArch`, and print the values. `manifest` is an object (written as JSON), raw text (written as is) or null (no file).
 */
function readPins(manifest: unknown | null, environment: Record<string, string>, nodeArch = "x64") {
  const scratch = mkdtempSync(join(tmpdir(), "bootstrap-pins-"));
  try {
    return runPinLines(writePins(scratch, manifest), environment, nodeArch);
  } finally { rmSync(scratch, { recursive: true, force: true }); }
}

/** Run the pin-reading lines under `pwsh` against `pinsFile`, with `environment` added, for the architecture `nodeArch`. */
function runPinLines(pinsFile: string, environment: Record<string, string>, nodeArch: string) {
  const run = spawnSync("pwsh", ["-NoProfile", "-Command", pinLines(nodeArch)], {
    encoding: "utf8", env: { ...process.env, A11Y_PINS_FILE: pinsFile, BOOTSTRAP: fileURLToPath(BOOTSTRAP_URL), NO_COLOR: "1", ...environment },
  });
  return { status: run.status, out: `${run.stdout}${run.stderr}` };
}

/** The PowerShell that lifts the pin-reading lines out of the bootstrap for `nodeArch` and prints what they read. */
function pinLines(nodeArch: string) {
  return `$text = Get-Content -Raw -LiteralPath $env:BOOTSTRAP
$start = $text.IndexOf('$PinsFile = ')
$end = $text.IndexOf('# THE NODE BUILD THIS FLEET RUNS')
Invoke-Expression $text.Substring($start, $end - $start)
$nodeArch = '${nodeArch}'
$hashStart = $text.IndexOf('$NodeSha = @{')
Invoke-Expression $text.Substring($hashStart, $text.IndexOf([Environment]::NewLine, $hashStart) - $hashStart)
"$EdgeVersion $($NodeSha[$nodeArch])"`;
}

/** The path of the pins file in `directory`, written unless `manifest` is null. */
function writePins(directory: string, manifest: unknown) {
  const pinsFile = join(directory, "deploy-pins.json");
  if (manifest !== null) writeFileSync(pinsFile, typeof manifest === "string" ? manifest : JSON.stringify(manifest));
  return pinsFile;
}

test("every pin but the Node hash is asked for before anything is installed, and an x64 box asks for no arm64 hash", { skip: !HAVE_PWSH && "no pwsh on this host" }, () => {
  const noEdge = readPins({ node: MANIFEST.node }, {});
  assert.notEqual(noEdge.status, 0);
  assert.match(noEdge.out, /no pinned Edge version: set A11Y_EDGE_VERSION/);
  const noArm64 = { ...MANIFEST, node: { ...MANIFEST.node, sha256: { x64: MANIFEST.node.sha256.x64 } } };
  assert.equal(readPins(noArm64, {}, "x64").status, 0, "an x64 box needs no arm64 hash");
  const noX64 = readPins({ ...MANIFEST, node: { ...MANIFEST.node, sha256: { arm64: "c".repeat(64) } } }, {}, "x64");
  assert.notEqual(noX64.status, 0);
  assert.match(noX64.out, /no pinned Node x64 SHA-256: set A11Y_NODE_SHA256_X64/);
  assert.equal(readPins(MANIFEST, {}, "arm64").out.trim(), `156.0.4314.42 ${"c".repeat(64)}`);
});

/** A bootstrap reading the broken manifest text `partial` must stop and say why. */
function assertStopsOnPartialManifest(partial: string) {
  const run = readPins(partial, {});
  assert.notEqual(run.status, 0, JSON.stringify(partial));
  assert.match(run.out, /the pins manifest at .*deploy-pins\.json.* is not valid JSON|no pinned Node version/, JSON.stringify(partial));
}

test("a manifest that is there and is not JSON stops the bootstrap naming the file, not with the parser's own words alone", { skip: !HAVE_PWSH && "no pwsh on this host" }, () => {
  for (const partial of ['{"edge": {"version": "156.0', "", "not json"]) assertStopsOnPartialManifest(partial);
  assert.match(readPins('{"edge": {"version": "156.0', {}).out, /is not valid JSON/);
});

test("the bootstrap still parses as PowerShell", { skip: !HAVE_PWSH && "no pwsh on this host" }, () => {
  const run = spawnSync("pwsh", ["-NoProfile", "-Command",
    "$e=$null; $t=$null; [void][System.Management.Automation.Language.Parser]::ParseFile($env:BOOTSTRAP,[ref]$t,[ref]$e); if ($e.Count) { $e | ForEach-Object { $_.Message }; exit 1 }"],
  { encoding: "utf8", env: { ...process.env, BOOTSTRAP: fileURLToPath(BOOTSTRAP_URL) } });
  assert.equal(run.status, 0, run.stdout + run.stderr);
});

test("the media fetches the manifest with the other files, into C:\\a11y where the bootstrap looks for it", () => {
  const fetched = /foreach\(\$f in ([^)]*)\)/.exec(UNATTEND)?.[1];
  assert.ok(fetched, "autounattend.xml no longer fetches a list of files");
  assert.deepEqual(fetched.split(",").map((name) => name.trim().replaceAll('\'', "")),
    ["first-boot.cmd", "bootstrap-windows-worker.ps1", "deploy-pins.json", "operator-key.pub"]);
  assert.match(UNATTEND, /\$d='C:\\a11y'/);
});

/** A throwaway public key and a file holding `manifest`, for the server script. */
function servedFiles(manifest: unknown) {
  const scratch = mkdtempSync(join(tmpdir(), "serve-bootstrap-"));
  const key = join(scratch, "fleet.pub");
  const pins = join(scratch, "deploy-pins.json");
  writeFileSync(key, "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFakeKeyForTestsOnly test@example\n");
  writeFileSync(pins, JSON.stringify(manifest));
  return { scratch, key, pins };
}

const freePort = () => new Promise<number>((resolve, reject) => {
  const probe = createServer();
  probe.once("error", reject);
  probe.listen(0, "127.0.0.1", () => { const { port } = probe.address() as WithPort; probe.close(() => resolve(port)); });
});

test("serve-bootstrap.sh refuses to start without the manifest, or with a file that is not the fleet's", () => {
  const { scratch, key, pins } = servedFiles({ edge: { version: "156.0.4314.42" } });
  try {
    assertRefusesMissingAndForeignManifest(key, pins);
    assertTellsOldCallThePortMoved(key);
  } finally { rmSync(scratch, { recursive: true, force: true }); }
});

/** With `key` alone it must print usage; with `pins`, which is not the fleet's, it must say so. */
function assertRefusesMissingAndForeignManifest(key: string, pins: string) {
  const noManifest = spawnSync("bash", [SERVE, key], { encoding: "utf8" });
  assert.equal(noManifest.status, 2);
  assert.match(noManifest.stderr, /usage: .* <path-to-public-key> <path-to-deploy-pins\.json>/);
  const notFleets = spawnSync("bash", [SERVE, key, pins], { encoding: "utf8" });
  assert.equal(notFleets.status, 1);
  assert.match(notFleets.stderr, /is not the fleet's pins manifest/);
}

/** The call `<key> <port>`, made with `key`. */
function assertTellsOldCallThePortMoved(key: string) {
  const oldCall = spawnSync("bash", [SERVE, key, "8099"], { encoding: "utf8" });
  assert.equal(oldCall.status, 2);
  assert.match(oldCall.stderr, /'8099' is a port\. The pins manifest is now the second argument/);
}

test("serve-bootstrap.sh serves the manifest as deploy-pins.json, and serves an edit made after it started", async () => {
  const { scratch, key, pins } = servedFiles(MANIFEST);
  const port = await freePort();
  const server = spawn("bash", [SERVE, key, pins, String(port)], { stdio: ["ignore", "pipe", "pipe"] });
  try {
    await serving(server);
    await assertServesEdits(port, pins);
  } finally {
    server.kill();
    rmSync(scratch, { recursive: true, force: true });
  }
});

/** Resolves once `server` says it is serving; rejects if it exits first or says nothing for 15 s. */
function serving(server: ChildProcessByStdio<null, Readable, Readable>) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("serve-bootstrap.sh never said it was serving")), 15_000);
    server.stdout.on("data", (chunk: Buffer) => {
      if (!chunk.toString().includes("Serving on port")) return;
      clearTimeout(timer);
      resolve();
    });
    server.once("exit", (code) => { clearTimeout(timer); reject(new Error(`serve-bootstrap.sh exited ${code}`)); });
  });
}

/** The server on `port` must serve the manifest, and then an edit written to the file `pins`. */
async function assertServesEdits(port: number, pins: string) {
  assert.deepEqual(JSON.parse(await fetchPins(port)), MANIFEST);
  writeFileSync(pins, JSON.stringify({ ...MANIFEST, edge: { ...MANIFEST.edge, version: "157.0.1.1" } }));
  const served = JSON.parse(await fetchPins(port));
  assert.equal(served.edge.version, "157.0.1.1");
}

/** The served manifest's text from `port`, tried for about five seconds. */
async function fetchPins(port: number) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/deploy-pins.json`);
      return await response.text();
    } catch { await sleep(100); }
  }
  throw new Error("the served manifest never answered");
}
