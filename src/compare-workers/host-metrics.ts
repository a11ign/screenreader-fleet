// @ts-check
/**
 * What the HOST was doing while a measurement ran: CPU, disk, memory.
 *
 * ## Why this exists
 *
 * Every performance conclusion in this project has been drawn from wall-clock time and phase marks,
 * and the causes were misattributed three times in one day — first to memory, then to the guests
 * themselves, then to contention in the abstract. The actual bottleneck was **disk I/O from Chromium
 * cold-starting on three guests at once**, and it was invisible because nothing ever measured it.
 *
 * A timing number without the foundations underneath it does not identify a cause; it only says
 * something got slower. These are the four things that were being guessed at:
 *
 *   CPU     load average and the guests' own share. Ruled contention in or out.
 *   DISK    transfers/s and MB/s. The one that mattered, and the one never sampled.
 *   MEMORY  RESIDENT bytes, not `phys_footprint`.
 *   PAGING  pageouts and compressor size — the difference between "tight" and "thrashing".
 *
 * ## phys_footprint is a charge, not occupancy — this is the mistake it caused
 *
 * `MEMORY_PER_WORKER_MB` was set three times (7,600 then 8,100 then 5,600) from `top`'s memory column,
 * which on macOS is `phys_footprint`: it counts compressed and swapped-out pages as though they were
 * resident. Three guests showing 5.8 GB each — 17.4 GB "used" — held **3.8 GB of actual RAM** between
 * them, with 7.8 GB sitting in the compressor. The capacity model reserved roughly four times what a
 * worker occupies and concluded the Mac could only run two. Resident size is reported here for exactly
 * that reason.
 *
 * **FOOTPRINT IS NOT REPORTED, and this header claimed it was.** The sentence used to end "footprint is
 * reported alongside it so the gap between them stays visible", and `parseProcessMemory`'s own docstring
 * promised "Resident size AND footprint per process". Neither is true: the source is
 * `ps -o pid=,rss=,comm=`, which has no footprint column, and the returned records carry only `residentMb`.
 * A documented remedy that was never implemented, vouched for by two comments.
 *
 * That matters because RSS is the reading that lies in the one state worth detecting: a starved guest
 * showed `rss=0.4 GB` while its `phys_footprint` was 8.1 GB, its pages being in swap. So `residentMbTotal`
 * FALLS as a host gets sicker — the same self-defeating shape as reading `vm_stat` for available memory.
 *
 * Do not read it alone. `compressorMb` and the pageout DELTA come from `vm_stat` in the same snapshot and
 * are not distorted that way: low resident WITH a large compressor is a host absorbing pressure, and a
 * non-zero pageout delta is one that is swapping. `compare-workers.mjs` prints all three together and
 * labels the RSS column "<- RSS, not phys_footprint", which is why the missing field never misled anyone.
 *
 * Adding footprint means `top -l 1 -o mem -stats mem`, which costs a second and a fragile parse; the
 * pairing above answers the same question from a snapshot already being taken. Recorded rather than done,
 * so the next reader is not told a field exists that does not.
 */
import { execFileSync } from "node:child_process";

import type { PageReading, ParseIostatResult, ReadableSnapshot, SampleHostOptions } from "./host-metrics.types.ts";

const BYTES_PER_MB = 1024 * 1024;

/** What `command`, run with `arguments_`, printed, or "": a missing tool must never break a measurement; the field just reads null. */
const run = (command: string, arguments_: string[]) => {
  try {
    return execFileSync(command, arguments_, { encoding: "utf8", timeout: 15_000 });
  } catch {
    return "";
  }
};

/**
 * One snapshot of the foundations.
 *
 * `iostat -c 2 -w 1` deliberately takes two samples a second apart and uses the second, because the
 * first is a since-boot average. That makes this call cost ~1 s, which is why it is a snapshot taken
 * around a measurement rather than something polled continuously.
 *
 * @param [options] which processes to report
 * @param [options.processMatch] substring of their command
 */
export function sampleHost({ processMatch = "QEMU" }: SampleHostOptions = {}) {
  const memory = parseVmStat(run("vm_stat", []));
  return {
    at: new Date().toISOString(),
    memory,
    disk: parseIostat(run("iostat", ["-d", "-c", "2", "-w", "1"])),
    load: parseLoadAverage(run("sysctl", ["-n", "vm.loadavg"])),
    processes: parseProcessMemory(run("ps", ["-Ao", "pid=,rss=,comm="]), processMatch),
  };
}

/**
 * RESIDENT size per process. Not footprint — `ps` has no such column; see this module's header for why
 * that is a deliberate limit rather than an oversight, and what to read beside it.
 *
 * `flatMap`, so the match and the decision to keep a line are in one place and no field reads as possibly
 * null after a filter.
 *
 * @param psOutput output of `ps -o pid=,rss=,comm=`
 * @param match substring of the command to keep
 */
export function parseProcessMemory(psOutput: string, match: string) {
  return psOutput.trim().split(/\r?\n/).flatMap((line) => {
    const fields = /^(\d+)\s+(\d+)\s+(.*)$/.exec(line.trim());
    if (!fields || !fields[3].includes(match)) return [];
    return { pid: Number(fields[1]), residentMb: Math.round(Number(fields[2]) / 1024), command: fields[3] };
  });
}

/**
 * Load averages, or null.
 *
 * @param output what `sysctl -n vm.loadavg` printed
 */
export function parseLoadAverage(output: string) {
  const loads = /([\d.]+)\s+([\d.]+)\s+([\d.]+)/.exec(output);
  return loads ? { one: Number(loads[1]), five: Number(loads[2]), fifteen: Number(loads[3]) } : null;
}

/**
 * Parse `iostat -d -c 2` — the disk columns for each device.
 *
 * The FIRST sample from iostat is an average since boot and is meaningless for a measurement window;
 * callers must use the second. Getting that wrong reports a busy disk as idle and vice versa.
 *
 * @param output what `iostat` printed
 * @returns
 */
export function parseIostat(output: string): Array<ParseIostatResult> {
  const lines = output.trim().split(/\r?\n/);
  const header = lines.findIndex((line) => /^\s*disk/.test(line));
  if (header === -1) return [];
  const last = lines.slice(header + 2).findLast((line) => /\d/.test(line));
  if (!last) return [];
  return deviceColumns(lines[header].trim().split(/\s+/), last.trim().split(/\s+/).map(Number));
}

/** Each device has three columns of `numbers`, in the order the header names the `devices`. */
function deviceColumns(devices: string[], numbers: number[]) {
  return devices.map((device, index) => ({
    device,
    kbPerTransfer: numbers[index * 3] ?? 0,
    transfersPerSecond: numbers[index * 3 + 1] ?? 0,
    mbPerSecond: numbers[index * 3 + 2] ?? 0,
  })).filter((disk) => Number.isFinite(disk.mbPerSecond));
}

/**
 * Parse `vm_stat`. Pure — the arithmetic is where this goes wrong, not the shelling out.
 *
 * The page size is read from the output rather than assumed: it is 16 KB on Apple Silicon and 4 KB on
 * Intel, and hardcoding 4096 would understate every figure on this machine by a factor of four.
 *
 * @param output what `vm_stat` printed
 */
export function parseVmStat(output: string) {
  const pageSize = Number(/page size of (\d+) bytes/.exec(output)?.[1]);
  if (!Number.isFinite(pageSize)) return null;
  const pages = (label: string) => Number(new RegExp(String.raw`${label}:\s+(\d+)`).exec(output)?.[1] ?? 0);
  const megabytes = (label: string) => Math.round((pages(label) * pageSize) / BYTES_PER_MB);
  return memoryFigures(pages, megabytes);
}

/**
 * Compressed pages live in RAM. A large compressor with low `free` is a host absorbing pressure, which is a
 * different state from one that is swapping, and they need different responses.
 *
 * @param pages the count `vm_stat` gives under a label
 * @param megabytes that count as MB
 */
function memoryFigures(pages: PageReading, megabytes: PageReading) {
  return {
    freeMb: megabytes("Pages free"),
    activeMb: megabytes("Pages active"),
    inactiveMb: megabytes("Pages inactive"),
    wiredMb: megabytes("Pages wired down"),
    compressorMb: megabytes("Pages occupied by compressor"),
    pageins: pages("Pageins"),
    pageouts: pages("Pageouts"),
  };
}

/**
 * One figure of a snapshot's memory, or `fallback` where the snapshot has none.
 *
 * @param snapshot what `sampleHost` returned
 * @param field the figure wanted
 * @param fallback what to say when it is absent
 * @returns
 */
const reading = (snapshot: ReadableSnapshot, field: string, fallback: number | null): number | null => snapshot?.memory?.[field] ?? fallback;

/**
 * What changed between two snapshots.
 *
 * The page counts fall back to 0, so a delta of two absent readings is 0, which is what "the host did not
 * swap" has always meant here. `compressorMb` and `freeMb` keep null, because an ABSENT reading and a
 * reading of zero are different facts about the host and this file's whole purpose is that a number carries
 * what it was computed from. Non-zero pageouts during a measurement is the honest headline: the host was
 * swapping and the timing describes a constrained machine, not the software under test.
 *
 * @param before the snapshot taken first
 * @param after the snapshot taken last
 */
export function diffHost(before: ReadableSnapshot, after: ReadableSnapshot) {
  const pageouts = (reading(after, "pageouts", 0) ?? 0) - (reading(before, "pageouts", 0) ?? 0);
  const pageins = (reading(after, "pageins", 0) ?? 0) - (reading(before, "pageins", 0) ?? 0);
  return {
    pageoutsDelta: pageouts,
    pageinsDelta: pageins,
    swappingDuringRun: pageouts > 0,
    compressorMb: reading(after, "compressorMb", null),
    freeMb: reading(after, "freeMb", null),
    residentMbTotal: (after?.processes ?? []).reduce((sum, p) => sum + p.residentMb, 0),
  };
}
