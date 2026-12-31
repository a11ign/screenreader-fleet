import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import type { RunProgress } from "../doctor.types.ts";
import { addCheck as add } from "./recorder.ts";

const PAGES_PORT = Number(process.env.DATASET_PAGES_PORT || 5050);
const PROBE_TIMEOUT_MS = 8000;

/**
 * Dataset capture needs the pages served, and the guest must be able to reach them — the
 * host's localhost is not reachable from inside the VM. The capture command leases the page
 * server for the run, so an idle host with no listener on this port is ready, not broken.
 *
 * It asks for a REAL page, not `/`. "Something answers on :5050" is not the same as "our pages are being
 * served", and the difference has already cost a dataset: a stray server on that port reported "Capture
 * complete: 3/3 cases" while every transcript read "Error code: 404". A leftover `npx serve` from another
 * directory answers the root happily and 404s every case. Four of them were running on this host today,
 * which is how likely that is.
 *
 * @param datasetDirectory where the generated dataset is
 */
export async function checkDatasetPages(datasetDirectory: string) {
  const manifestPath = resolve(datasetDirectory, "manifest.json");
  if (!existsSync(manifestPath)) {
    return add("dataset", false, "no manifest — the dataset has not been generated",
      "pnpm run training:generate");
  }
  const sample = JSON.parse(readFileSync(manifestPath, "utf8")).cases?.[0]?.id;
  await checkPageServer(sample ? `${sample}/good.html` : "");
}

async function checkPageServer(probe: string) {
  try {
    await reportServedPage(probe);
  } catch {
    add("pages", true, `nothing serving on :${PAGES_PORT} — training:capture leases it automatically`);
  }
}

async function reportServedPage(probe: string) {
  const response = await fetch(`http://localhost:${PAGES_PORT}/${probe}`,
    { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
  if (!response.ok) {
    return add("pages", false, `:${PAGES_PORT} answers but returns HTTP ${response.status} for ${probe} — wrong directory`,
      `something else holds the port. Stop it; training:capture will lease the dataset server automatically`);
  }
  add("pages", true, `serving the dataset on :${PAGES_PORT} (verified ${probe || "/"})`);
}

/**
 * A run left mid-flight is the difference between "start" and "--resume", and getting it
 * wrong either re-captures for hours or silently skips work.
 *
 * @param datasetDirectory where the generated dataset is
 */
export function checkRunState(datasetDirectory: string) {
  const path = resolve(datasetDirectory, "capture-progress.json");
  if (!existsSync(path)) return add("run", true, "no capture run recorded");
  const progress = JSON.parse(readFileSync(path, "utf8")) as RunProgress;
  if (!progress.startedAt) return add("run", true, "no capture run recorded");
  if (!progress.finishedAt) {
    return add("run", false, `a run is UNFINISHED (started ${progress.startedAt})`,
      "pnpm run training:wait, or pnpm run training:capture -- --resume --no-cache");
  }
  reportFinishedRun(progress);
}

function reportFinishedRun({ cases, outcome }: RunProgress) {
  const failed = Object.values(cases ?? {}).filter((captured) => captured.status === "failed").length;
  add("run", failed === 0, `last run ${outcome ?? "finished"}`,
    failed ? "pnpm run training:capture -- --resume --no-cache" : null);
}
