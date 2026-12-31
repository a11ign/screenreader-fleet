// @ts-check
/**
 * Run a script on a guest, elevated, and get its output back.
 *
 *   node src/guest-run.ts <vm-name> <local-script.cmd> [--timeout=600]
 *
 * This exists because there was no reliable way to do it, and the workarounds each failed differently:
 *
 *   utmctl exec        runs as NT AUTHORITY\SYSTEM -- fully elevated -- but returns NO OUTPUT and exit
 *                      code 0 whether or not the command ran. Fine for firing something, useless for
 *                      knowing what happened.
 *   the worker's HTTP  unelevated. The worker task is RunLevel Limited on purpose (NVDA does not need
 *                      elevation), so DISM, sc.exe and Defender's registry keys are all closed to it.
 *   Register-ScheduledTask from the worker  "Access is denied" -- registering an elevated task itself
 *                      needs elevation.
 *   ssh / WinRM / RDP  not installed; ports 22, 5985, 5986, 3389 and 445 are all closed.
 *
 * The combination that works: `utmctl exec` (SYSTEM) registers a scheduled task at RunLevel HIGHEST,
 * starts it, and the task writes its output to a file we pull back. Elevation from the exec channel,
 * results through the file channel, neither depending on the other.
 *
 * TWO TRAPS, both of which produced wrong answers today and are handled here:
 *
 *   1. `utmctl exec ... -- a b c` passes a, b and c as SEPARATE argv entries. A cmd line containing
 *      parentheses, `&` or quotes gets split across them and cmd receives fragments. A `reg query`
 *      written that way reported "key not found" for a key that certainly existed, and nearly led to
 *      the conclusion that a real configuration drift was a false alarm. The command is passed as ONE
 *      argument here, always.
 *   2. A detached child dies with the exec that spawned it. `start /b` looked like it worked -- exit 0,
 *      no output -- and the child never ran. A scheduled task survives because the Task Scheduler
 *      service owns it.
 *
 * It takes a VM name and a script POSITIONALLY, which the flag guard does not touch, plus `--timeout=`: a
 * mistyped timeout silently falls back to 600s on an operation that may legitimately need longer, and an
 * unrecognised flag is otherwise IGNORED, so it runs the default and reports success.
 *
 * The entry guard at the end compares exactly, not with `endsWith("guest-run.mjs")`, which matched any entry
 * point whose path happened to end that way. It is REALPATH'D, as `check-worker-code.ts`'s is:
 * `process.argv[1]` is not resolved through symlinks and `import.meta.url` is, and npm installs the
 * `a11ign-guest-run` bin as a `.bin` symlink, so without `realpathSync` the command did nothing and exited 0.
 */
import { execFile } from "node:child_process";
import { createReadStream, existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

import { refuseUnknownFlags } from "./cli-flags.ts";
import type { Delivery, GuestRun, ScheduleCommandOptions } from "./guest-run.types.ts";
import { warnUtmDeprecated } from "./local-vm/utm-deprecated.ts";

refuseUnknownFlags(["--timeout="], { entry: import.meta.url, command: "npm run guest:run" });

const run = promisify(execFile);

const UTMCTL = "/Applications/UTM.app/Contents/MacOS/utmctl";
const GUEST_DIR = "C:\\Users\\witness\\a11y-witness";
const TASK_NAME = "a11yguestrun";
/** Written by the wrapper as its last act. Absent means still running, or it died. */
export const DONE_SENTINEL = "---GUEST-RUN-DONE---";
const POLL_MS = 5000;

async function main() {
  warnUtmDeprecated("node src/guest-run.ts");
  const arguments_ = process.argv.slice(2);
  const [vmName, scriptFile] = arguments_.filter((a) => !a.startsWith("--"));
  if (!vmName || !scriptFile) return refuseUsage();
  const timeoutS = Number(arguments_.find((a) => a.startsWith("--timeout="))?.split("=", 2)[1] ?? 600);
  await runOnGuest({ vmName, scriptFile, timeoutS });
}

function refuseUsage() {
  process.stderr.write("usage: node src/guest-run.ts <vm-name> <script.cmd> [--timeout=600]\n");
  process.exitCode = 2;
}

/**
 * Puts the script on the guest, starts it elevated, and waits for its output.
 *
 * @param options what was asked for
 * @param options.vmName the guest
 * @param options.scriptFile the script on this host
 * @param options.timeoutS how long to wait for it to finish
 */
async function runOnGuest({ vmName, scriptFile, timeoutS }: GuestRun) {
  const local = resolve(scriptFile);
  if (!existsSync(local)) throw new Error(`no such script: ${local}`);

  const name = basename(scriptFile).replace(/\.[^.]+$/, "");
  const guestScript = `${GUEST_DIR}\\${name}.cmd`;
  const guestOutput = String.raw`${GUEST_DIR}\.${name}.out`;
  const wrapped = writeWrapped(local, name, guestOutput);

  const uuid = await deliver({ vmName, name, wrapped, guestScript });
  await startElevated(uuid, guestScript);
  await awaitOutput(uuid, guestOutput, timeoutS);
}

/**
 * The wrapped copy of the script, written to a temporary file on this host.
 *
 * @param local the script's full path
 * @param name its name without the extension
 * @param guestOutput the guest file its output goes to
 */
function writeWrapped(local: string, name: string, guestOutput: string) {
  const wrapped = resolve(process.env.TMPDIR ?? "/tmp", `${name}.wrapped.cmd`);
  writeFileSync(wrapped, wrapScript(readFileSync(local, "utf8"), guestOutput), "utf8");
  return wrapped;
}

/**
 * Pushes the wrapped script to the named VM and returns that VM's UUID.
 *
 * @param options what to deliver
 * @param options.vmName the guest
 * @param options.name the script's name without the extension
 * @param options.wrapped the file on this host
 * @param options.guestScript where it goes on the guest
 */
async function deliver({ vmName, name, wrapped, guestScript }: Delivery) {
  const uuid = await uuidFor(vmName);
  process.stdout.write(`==> ${vmName} (${uuid})\n`);
  await push(uuid, guestScript, wrapped);
  process.stdout.write(`    pushed ${name}.cmd\n`);
  return uuid;
}

/**
 * The whole command line goes as ONE argument: see trap 1 in the header.
 *
 * @param uuid the VM
 * @param guestScript the script on the guest
 */
async function startElevated(uuid: string, guestScript: string) {
  await run(UTMCTL, ["exec", uuid, "--cmd", "cmd.exe", "--", "/c",
    scheduleCommand({ scriptPath: guestScript })]);
  process.stdout.write("    running as SYSTEM at RunLevel HIGHEST\n");
}

async function awaitOutput(uuid: string, guestOutput: string, timeoutS: number) {
  const deadline = Date.now() + timeoutS * 1000;
  while (Date.now() < deadline) {
    const output = await pullAfterPause(uuid, guestOutput);
    if (isComplete(output)) return writeOutput(output);
  }
  throw new Error(`no ${DONE_SENTINEL} within ${timeoutS}s — the script may still be running; ` +
    `pull ${guestOutput} to see how far it got`);
}

async function pullAfterPause(uuid: string, guestOutput: string) {
  await new Promise((r) => setTimeout(r, POLL_MS));
  return pull(uuid, guestOutput);
}

function writeOutput(output: string | null) {
  process.stdout.write((output ?? "").replace(DONE_SENTINEL, "").trimEnd() + "\n");
  process.stdout.write("    done\n");
}

/**
 * The guest file's text, or null while it has not been written yet.
 *
 * @param uuid the VM
 * @param guestPath the file on the guest
 */
async function pull(uuid: string, guestPath: string) {
  try {
    const { stdout } = await run(UTMCTL, ["file", "pull", uuid, guestPath], { maxBuffer: 1 << 24 });
    return stdout;
  } catch {
    return null;
  }
}

/**
 * Copies a file of this host onto the guest.
 *
 * @param uuid the VM
 * @param guestPath where it goes on the guest
 * @param localPath the file to send
 */
function push(uuid: string, guestPath: string, localPath: string): Promise<void> {
  return new Promise((done, fail) => {
    const child = execFile(UTMCTL, ["file", "push", uuid, guestPath], (error) =>
      error ? fail(new Error(`push failed: ${(error as Error).message}`)) : done());
    if (child.stdin) createReadStream(localPath).pipe(child.stdin);
  });
}

async function uuidFor(vmName: string) {
  const { stdout } = await run(UTMCTL, ["list"]);
  const entry = stdout.split("\n").find((line) => line.trim().endsWith(` ${vmName}`) || line.trim().endsWith(`\t${vmName}`));
  const uuid = entry?.trim().split(/\s+/, 1)[0];
  if (!uuid) throw new Error(`no VM named '${vmName}'`);
  return uuid;
}

/**
 * Did the run finish? Exported because "no sentinel" and "no file" are different failures.
 *
 * @param output the guest file's text, or null where there is none
 */
export function isComplete(output: string | null) {
  return typeof output === "string" && output.includes(DONE_SENTINEL);
}

/**
 * Wrap a caller's script so it always terminates with the sentinel.
 *
 * Without this there is no way to distinguish "still running" from "died on line one" -- which is
 * exactly how a trim that crashed immediately looked identical to a trim in progress, for three boots.
 *
 * @param body the caller's script
 * @param outputFile the guest file its output goes to
 */
export function wrapScript(body: string, outputFile: string) {
  const lines = [
    "@echo off",
    `cd /d ${GUEST_DIR}`,
    `set OUT=${outputFile}`,
    `> ${outputFile} echo === guest-run ===`,
    ...body.split(/\r?\n/).filter((line: string) => !/^@echo off\s*$/i.test(line)).map((line: string) => line.trimEnd()),
    `>> ${outputFile} echo ${DONE_SENTINEL}`,
  ];
  return lines.join("\r\n") + "\r\n";
}

/**
 * The cmd line that registers and starts the elevated task.
 *
 * Built as a single string on purpose -- see trap 1 above. Exported so the quoting is testable without
 * a guest, because it is the part that silently produces wrong answers rather than errors.
 *
 * @param options what the task runs, and under which name
 * @param options.scriptPath the script on the guest
 * @param [options.taskName] the scheduled task's name
 */
export function scheduleCommand({ scriptPath, taskName = TASK_NAME }: ScheduleCommandOptions) {
  return `schtasks /create /tn ${taskName} /tr "${scriptPath}" /sc once /st 00:00 ` +
    `/ru SYSTEM /rl HIGHEST /f >nul 2>&1 & schtasks /run /tn ${taskName} >nul 2>&1`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  try {
    await main();
  } catch (error) {
    process.stderr.write(`guest-run failed: ${(error as Error).message}\n`);
    process.exitCode = 1;
  }
}
