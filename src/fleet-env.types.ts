export type LoadFromBareDirectoryOptions = { argv?: string[]; };

export type InBareDirectoryBody<T> = (bare: string) => T;

/**
 * One frame of the indentation stack: a key and the column it started at.
 */
export type Frame = { indent: number; key: string; };

/**
 * A host as the inventory declares it — the ADDRESS and the NAME together.
 *
 * They travel as one value because separating them is what sent `fleet:sleep` at the wrong machine: every
 * tool that ACTS on a worker takes the name, every tool that REPORTS on one printed the address, and
 * nothing mapped between them. `collectHost` explains the incident.
 *
 * `capture` is false for a host that declares `a11y_capture: false`: enrolled, served, deployed to, and not
 * handed corpus cases. `parked` is present only for a host that declares `a11y_parked`, which is not handed them either.
 */
export type Host = { name: string | undefined; host: string; capture: boolean; parked?: Parked; };

/** When and why a box was parked, as `a11y_parked` states it. */
export type Parked = { since: string; reason: string; };

export type WithInventoryPathGroupVariablesPath = { inventoryPath?: string; groupVarsPath?: string; };

export type WithNameUrl = { name: string; url: string; };

export type WorkersFromInventoryOptions = { port?: number; group?: string; scope?: "fleet" | "capture"; };

export type Declared = { capture: boolean; line: number; };

export type WithLine = { line: number; };

export type WithLineIndex = { line: string; index: number; stack: Frame[]; };

export type ApplyDeclarationsOptions = { declared: Map<string, { capture: boolean; line: number; }>; parked: Map<string, Parked & { line: number; }>; group: string; };

export type RefuseStrayOptions = { key: string; names: Set<string | undefined>; group: string; };

export type CollectHostOptions = { match: RegExpMatchArray; index: number; stack: Frame[]; group: string; };

export type WithPortGroup = { port?: number; group?: string; };

export type ResolveWorkerPoolOptions = { named?: () => { url: string; }[]; inventory?: () => string[]; local?: () => string[]; };

export type ResolveWorkerPoolResult = { urls: string[]; source: string; };

export type FleetEnvironmentOutputOptions = { port?: number; mode?: "env" | "list"; };

export type FleetEnvironmentOutputResult = { stdout: string; stderr: string; };

export type HostsOutOfCaptureSetResult = { name: string; url: string; parked?: Parked; };

export type InventoryPathsForOptions = { argv?: readonly string[]; baseDir?: string; };

export type InventoryPathsForResult = { inventoryPath: string; groupVarsPath: string; };

export type ExistingPathOptions = { flag: string; supplied: string | undefined; fallback: string; };

export type { WithInventoryPathGroupVariablesPath as WithInventoryPathGroupVarsPath };
export type { FleetEnvironmentOutputOptions as FleetEnvOutputOptions, FleetEnvironmentOutputResult as FleetEnvOutputResult };

/** The two host vars' declarations, by owner. */
export type Declarations = { declared: Map<string, Declared>; parked: Map<string, Parked & WithLine>; };

/** What one pass over the inventory has collected, and the group it reads. */
export type InventoryReading = Declarations & { hosts: Host[]; stack: Frame[]; group: string; };

export type ReadNameLineOptions = { hosts: Host[]; stack: Frame[]; group: string; };

export type ReadInventoryLineOptions = { line: string; index: number; };

export type RefuseUngroupedHostOptions = { match: RegExpMatchArray; index: number; group: string; };
