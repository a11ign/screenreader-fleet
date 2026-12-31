import type { Comparison, Foundations } from "../compare-workers.types.ts";
import { diffHost, sampleHost } from "./host-metrics.ts";

/**
 * The foundations. Timings alone say something got slower; they never say which resource ran out --
 * which is why three guests contending on one SSD was misdiagnosed as memory, then as the guests.
 *
 * These describe THE MACHINE THIS COMMAND RAN ON, which is the workers' machine only while the workers
 * are local UTM guests. A bare-metal fleet is four separate computers, and this host's swap state then
 * says nothing whatever about their capture times.
 *
 * It printed `352 pageouts <-- THE HOST WAS SWAPPING; these timings describe a constrained machine`
 * during a four-box bare-metal run, next to `guest resident 0 MB across 0 process(es)` — the second line
 * already saying there were no guests here to constrain. Attributing worker timings to the wrong
 * computer is the exact failure this tool was written to stop; it should not commit it itself.
 *
 * @param hostBefore the host as sampled before the rounds
 */
export function reportFoundations(hostBefore: Comparison["hostBefore"]): Foundations {
  const hostAfter = sampleHost();
  const run = { foundations: diffHost(hostBefore, hostAfter), hostAfter };
  writeLoadAndDisk(run);
  writeMemory(run);
  writePaging(run);
  if (hostAfter.processes.length === 0) writeRemoteWorkersNote();
  return run;
}

function writeLoadAndDisk({ hostAfter }: Foundations) {
  process.stdout.write(hostAfter.processes.length > 0
    ? "\nFOUNDATIONS (the host, during this run)\n"
    : "\nFOUNDATIONS (this CONTROL host only — no local guests, so none of this describes the workers)\n");
  process.stdout.write(`  load             ${hostAfter.load?.one ?? "?"} (1m), ` +
    `${hostAfter.load?.five ?? "?"} (5m)\n`);
  const busiest = [...(hostAfter.disk ?? [])].toSorted((a, b) => b.mbPerSecond - a.mbPerSecond)[0];
  process.stdout.write(`  disk             ${busiest ? `${busiest.device} ${busiest.mbPerSecond} MB/s, ` +
    `${busiest.transfersPerSecond} tps` : "unavailable"}\n`);
}

function writeMemory({ foundations, hostAfter }: Foundations) {
  process.stdout.write(`  guest resident   ${foundations.residentMbTotal} MB across ` +
    `${hostAfter.processes.length} process(es)   <- RSS, not phys_footprint\n`);
  process.stdout.write(`  free / compressed ${foundations.freeMb} MB free, ` +
    `${foundations.compressorMb} MB compressed\n`);
}

/**
 * The pageout DELTA is still worth printing either way — it is true about this machine. What is gated is
 * the INFERENCE, because "these timings describe a constrained machine" is only true when the timings
 * were produced here.
 *
 * @param run what `reportFoundations` sampled
 */
function writePaging(run: Foundations) {
  const { foundations, hostAfter } = run;
  process.stdout.write(`  paging           ${foundations.pageoutsDelta} pageouts during the run` +
    `${foundations.swappingDuringRun
      ? (hostAfter.processes.length > 0
        ? "  <-- THE HOST WAS SWAPPING; these timings describe a constrained machine"
        : "  (on this control host; the workers are elsewhere, so this did not affect them)")
      : " (none)"}\n`);
}

function writeRemoteWorkersNote() {
  process.stdout.write("\n  No local guest processes were found, so these workers are REMOTE machines and nothing\n");
  process.stdout.write("  above describes them. For a bare-metal fleet, each worker's own /diagnostics is the\n");
  process.stdout.write("  equivalent: curl http://<worker>:8765/diagnostics | jq .\n");
}
